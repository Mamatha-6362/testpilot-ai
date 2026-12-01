import hashlib
import re
import unicodedata
from dataclasses import dataclass, field
from typing import List, Tuple, Optional, Callable
import numpy as np

from backend.app.doc_parser import ExtractedSegment


# Normative / constraint / validation / negative signals that MUST NEVER be deleted as noise
CRITICAL_SIGNAL_PATTERN = re.compile(
    r"\b("
    r"must|shall|should|required|require|requires|needs to|need to|"
    r"must not|shall not|cannot|can not|never|prohibit|forbid|disallow|"
    r"invalid|error|exception|reject|fail|fails|block|deny|validate|validation|"
    r"at least|at most|minimum|maximum|min|max|between|limit|exceed|range|"
    r"password|encrypt|token|auth|login|permission|role|timeout|retry|status"
    r")\b",
    re.IGNORECASE,
)

# Clear document boilerplate / non-requirement noise
NOISE_LINE_PATTERNS = [
    re.compile(r"^(?:page\s+\d+(?:\s+of\s+\d+)?|\d+\s*/\s*\d+)$", re.IGNORECASE),
    re.compile(r"^table\s+of\s+contents$", re.IGNORECASE),
    re.compile(r"^.{3,}\.{5,}\s*\d+$"),  # TOC leader dots e.g. "1. Introduction ........ 4"
    re.compile(r"^(?:confidential|proprietary|all\s+rights\s+reserved|draft\s+version|copyright\s*©?.*)$", re.IGNORECASE),
    re.compile(r"^(?:prepared\s+by|reviewed\s+by|approved\s+by|document\s+id|revision\s+history)\s*:?.*$", re.IGNORECASE),
    re.compile(r"^[-=_*~#|•\s]{3,}$"),
]

# Vague / insufficient-information indicators
AMBIGUOUS_TERMS_PATTERN = re.compile(
    r"\b(tbd|to be decided|to be determined|etc\.?|and so on|appropriate|adequate|"
    r"user[- ]friendly|fast|quick|quickly|smooth|seamless|good|nice|easy|flexible|"
    r"as needed|if possible|somehow|various|several|many|properly|correctly)\b",
    re.IGNORECASE,
)


@dataclass
class CleanedRequirement:
    req_id: str
    source_file: str
    location: str
    raw_text: str
    clean_text: str
    content_hash: str
    has_constraints: bool = False
    has_negative_rule: bool = False
    has_security_context: bool = False
    is_ambiguous: bool = False
    ambiguity_reason: str = ""
    importance_score: float = 0.5


@dataclass
class CleaningReport:
    total_raw_lines: int = 0
    total_cleaned_requirements: int = 0
    noise_removed_count: int = 0
    empty_removed_count: int = 0
    exact_duplicates_removed: int = 0
    semantic_duplicates_removed: int = 0
    irrelevant_filtered_count: int = 0
    ambiguous_count: int = 0
    logs: List[str] = field(default_factory=list)


class DataCleaner:
    """
    Dedicated requirement cleaning & segmentation module.
    Cleans noise, normalizes text, preserves technical/negative rules,
    detects exact and semantic duplicates, and flags ambiguous requirements.
    """

    def normalize_text(self, text: str) -> str:
        # Unicode normalization + strip zero-width / non-printable control chars
        norm = unicodedata.normalize("NFKC", text)
        norm = re.sub(r"[\u200b-\u200f\ufeff]", "", norm)
        # Normalize smart quotes & dashes
        norm = norm.replace("\u2018", "'").replace("\u2019", "'")
        norm = norm.replace("\u201c", '"').replace("\u201d", '"')
        norm = norm.replace("\u2013", "-").replace("\u2014", "-")
        # Collapse excessive whitespace
        norm = re.sub(r"[ \t]+", " ", norm)
        return norm.strip()

    def _is_noise_or_irrelevant(self, line: str) -> Tuple[bool, str]:
        stripped = line.strip()
        if not stripped:
            return True, "empty"

        # Always preserve lines containing technical constraints, validation rules, or negative statements
        if CRITICAL_SIGNAL_PATTERN.search(stripped):
            return False, ""

        for pat in NOISE_LINE_PATTERNS:
            if pat.match(stripped):
                return True, "noise"

        # Very short standalone fragments without verbs/digits/meaning
        words = re.findall(r"[A-Za-z0-9]+", stripped)
        if len(words) <= 2 and not any(ch.isdigit() for ch in stripped):
            return True, "irrelevant_fragment"

        return False, ""

    def _segment_segment_text(self, text: str) -> List[str]:
        """Splits a document segment into individual candidate requirement statements."""
        normalized_lines = [self.normalize_text(ln) for ln in text.replace("\r\n", "\n").split("\n")]
        candidates: List[str] = []
        current = ""

        item_start_pat = re.compile(
            r"^(?:[-*•▪◦]+|\d+(?:\.\d+)*[\.\):]|REQ[-_]?\d+[:\.]?|FR[-_]?\d+[:\.]?|NFR[-_]?\d+[:\.]?|US[-_]?\d+[:\.]?)\s+",
            re.IGNORECASE,
        )

        for ln in normalized_lines:
            if not ln:
                if current:
                    candidates.append(current)
                    current = ""
                continue

            if item_start_pat.match(ln):
                if current:
                    candidates.append(current)
                current = item_start_pat.sub("", ln).strip()
            elif current and not current.endswith((".", "!", "?", ";")) and len(ln) > 0 and ln[0].islower():
                # Continuation of previous wrapped line in PDF/DOCX
                current = f"{current} {ln}"
            else:
                if current:
                    candidates.append(current)
                current = ln

        if current:
            candidates.append(current)

        # Further split multi-sentence paragraphs into atomic requirements when long
        atomic: List[str] = []
        for cand in candidates:
            if len(cand) > 180:
                sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", cand) if s.strip()]
                atomic.extend(sentences)
            else:
                atomic.append(cand)

        return atomic

    def _analyze_requirement(self, text: str) -> Tuple[bool, bool, bool, bool, str, float]:
        lower = text.lower()
        has_constraints = bool(
            re.search(r"\b(\d+|at least|at most|between|min|max|minimum|maximum|limit|exceed|within|length|format|regex)\b", lower)
        )
        has_negative = bool(
            re.search(r"\b(must not|shall not|cannot|can not|never|not allow|reject|invalid|error|exception|fail|deny|block|without)\b", lower)
        )
        has_security = bool(
            re.search(r"\b(password|auth|login|logout|token|jwt|session|encrypt|hash|role|permission|rbac|access control|unauthorized|xss|sql injection|csrf|otp|2fa|mfa)\b", lower)
        )

        # Ambiguity / insufficient information detection
        ambiguous_matches = AMBIGUOUS_TERMS_PATTERN.findall(text)
        is_ambiguous = False
        ambiguity_reason = ""

        if ambiguous_matches and not has_constraints:
            is_ambiguous = True
            unique_terms = ", ".join(sorted(set(m.lower() for m in ambiguous_matches)))
            ambiguity_reason = (
                f"Contains unquantified/vague term(s) ({unique_terms}) without concrete acceptance thresholds or measurable criteria."
            )
        elif len(text.split()) < 5 and not has_constraints:
            is_ambiguous = True
            ambiguity_reason = "Requirement statement is too brief and lacks clear actor, action, or expected outcome."
        elif re.search(r"\b(should handle|must support|system should process)\b", lower) and not (has_constraints or has_negative or len(text.split()) >= 9):
            is_ambiguous = True
            ambiguity_reason = "Action is stated broadly without specifying valid/invalid inputs or expected output behavior."

        # Automatic importance scoring (no user prompt needed)
        score = 0.45
        if CRITICAL_SIGNAL_PATTERN.search(text):
            score += 0.20
        if has_constraints:
            score += 0.15
        if has_negative:
            score += 0.12
        if has_security:
            score += 0.08
        if is_ambiguous:
            score -= 0.05

        return has_constraints, has_negative, has_security, is_ambiguous, ambiguity_reason, round(min(1.0, max(0.1, score)), 2)

    def clean_segments(
        self,
        segments: List[ExtractedSegment],
        embed_fn: Optional[Callable[[List[str]], np.ndarray]] = None,
        semantic_threshold: float = 0.91,
    ) -> Tuple[List[CleanedRequirement], CleaningReport]:
        """
        Full cleaning pipeline:
        1. Normalize text & remove noise/empty/irrelevant lines (preserving constraints/negatives).
        2. Segment into requirement statements.
        3. Remove exact duplicates.
        4. Remove semantic duplicates via embedding cosine similarity.
        5. Score importance and flag ambiguous requirements.
        """
        report = CleaningReport()
        seen_hashes = set()
        deduped_candidates: List[Tuple[str, str, str, str, str]] = []  # (source_file, location, raw, clean, hash)

        for seg in segments:
            raw_lines = seg.text.replace("\r\n", "\n").split("\n")
            report.total_raw_lines += len(raw_lines)

            atomic_items = self._segment_segment_text(seg.text)
            for item in atomic_items:
                cleaned = re.sub(r"^[#>*\-\s]+", "", item).strip()
                if not cleaned:
                    report.empty_removed_count += 1
                    continue

                is_noise, reason = self._is_noise_or_irrelevant(cleaned)
                if is_noise:
                    if reason == "empty":
                        report.empty_removed_count += 1
                    elif reason == "noise":
                        report.noise_removed_count += 1
                        report.logs.append(f"Removed noise ({seg.location}): {cleaned[:70]}")
                    else:
                        report.irrelevant_filtered_count += 1
                        report.logs.append(f"Filtered irrelevant fragment ({seg.location}): {cleaned[:70]}")
                    continue

                # Exact duplicate check (case/punctuation-insensitive normalized key)
                norm_key = re.sub(r"[^a-z0-9]+", " ", cleaned.lower()).strip()
                c_hash = hashlib.md5(norm_key.encode("utf-8")).hexdigest()
                if c_hash in seen_hashes:
                    report.exact_duplicates_removed += 1
                    report.logs.append(f"Removed exact duplicate ({seg.location}): {cleaned[:70]}")
                    continue

                seen_hashes.add(c_hash)
                deduped_candidates.append((seg.source_file, seg.location, item, cleaned, c_hash))

        # Semantic duplicate detection using embeddings when >= 2 requirements exist
        final_candidates = deduped_candidates
        if embed_fn is not None and len(deduped_candidates) >= 2:
            try:
                texts = [c[3] for c in deduped_candidates]
                vecs = embed_fn(texts)
                # L2 normalize for cosine similarity
                norms = np.linalg.norm(vecs, axis=1, keepdims=True)
                norms[norms == 0] = 1.0
                normed = vecs / norms

                kept_indices: List[int] = []
                for idx in range(len(deduped_candidates)):
                    is_sem_dup = False
                    for prev_idx in kept_indices:
                        sim = float(np.dot(normed[idx], normed[prev_idx]))
                        if sim >= semantic_threshold:
                            is_sem_dup = True
                            report.semantic_duplicates_removed += 1
                            report.logs.append(
                                f"Removed semantic duplicate (sim={sim:.2f}): '{deduped_candidates[idx][3][:60]}' ~ '{deduped_candidates[prev_idx][3][:60]}'"
                            )
                            break
                    if not is_sem_dup:
                        kept_indices.append(idx)

                final_candidates = [deduped_candidates[i] for i in kept_indices]
            except Exception as exc:
                report.logs.append(f"Semantic deduplication skipped ({exc})")

        cleaned_reqs: List[CleanedRequirement] = []
        for idx, (src_file, loc, raw, clean, c_hash) in enumerate(final_candidates, start=1):
            has_const, has_neg, has_sec, is_ambig, ambig_reason, imp_score = self._analyze_requirement(clean)
            if is_ambig:
                report.ambiguous_count += 1
            cleaned_reqs.append(
                CleanedRequirement(
                    req_id=f"REQ-{idx:03d}",
                    source_file=src_file,
                    location=loc,
                    raw_text=raw,
                    clean_text=clean,
                    content_hash=c_hash,
                    has_constraints=has_const,
                    has_negative_rule=has_neg,
                    has_security_context=has_sec,
                    is_ambiguous=is_ambig,
                    ambiguity_reason=ambig_reason,
                    importance_score=imp_score,
                )
            )

        report.total_cleaned_requirements = len(cleaned_reqs)
        return cleaned_reqs, report


data_cleaner = DataCleaner()
