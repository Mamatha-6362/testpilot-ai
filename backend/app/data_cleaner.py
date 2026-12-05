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
    r"password|encrypt|token|auth|login|permission|role|timeout|retry|status|"
    r"allow|display|show|support|confirm|cancel|return|calculate|apply|record|send|notify"
    r")\b",
    re.IGNORECASE,
)

# Clear document boilerplate / non-requirement noise
NOISE_LINE_PATTERNS = [
    re.compile(r"^(?:page\s+\d+(?:\s+of\s+\d+)?|\d+\s*/\s*\d+)$", re.IGNORECASE),
    re.compile(r"^table\s+of\s+contents$", re.IGNORECASE),
    re.compile(r"^.{3,}\.{5,}\s*\d+$"),
    re.compile(r"^(?:confidential|proprietary|all\s+rights\s+reserved|draft\s+version|copyright\s*©?.*)$", re.IGNORECASE),
    re.compile(r"^(?:prepared\s+by|reviewed\s+by|approved\s+by|document\s+id|revision\s+history)\s*:?.*$", re.IGNORECASE),
    re.compile(r"^software\s+requirements\s+specification(?:\s*\(srs\))?$", re.IGNORECASE),
    re.compile(r"^[-=_*~#|•\s]{3,}$"),
]

# Vague / insufficient-information indicators
AMBIGUOUS_TERMS_PATTERN = re.compile(
    r"\b(tbd|to be decided|to be determined|etc\.?|and so on|appropriate|adequate|"
    r"user[- ]friendly|fast|quick|quickly|smooth|seamless|good|nice|easy|flexible|"
    r"as needed|if possible|somehow|various|several|many|properly|correctly|promptly|normal traffic)\b",
    re.IGNORECASE,
)

OUT_OF_SCOPE_SECTION_PATTERN = re.compile(
    r"\b(out\s+of\s+scope|future\s+scope|future\s+enhancements?|excluded|not\s+in\s+scope)\b",
    re.IGNORECASE,
)

NON_TESTABLE_SECTION_PATTERN = re.compile(
    r"\b(main\s+pages|screens|suggested\s+data\s+entities|data\s+entities|glossary|acronyms|references|appendix)\b",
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
    category: str = "Functional"  # Functional, Business Rule, Security, Non-Functional, Acceptance Criteria
    has_constraints: bool = False
    has_negative_rule: bool = False
    has_security_context: bool = False
    is_ambiguous: bool = False
    ambiguity_reason: str = ""
    importance_score: float = 0.5


@dataclass
class OutOfScopeItem:
    item_id: str
    classification: str  # "Out of Scope" | "Non-Testable"
    source_file: str
    location: str
    text: str
    reason: str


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
    out_of_scope_count: int = 0
    non_testable_count: int = 0
    out_of_scope_items: List[OutOfScopeItem] = field(default_factory=list)
    logs: List[str] = field(default_factory=list)


class DataCleaner:
    """
    Dedicated requirement cleaning, classification & segmentation module.
    Cleans noise, normalizes text, preserves technical/negative rules,
    detects exact and semantic duplicates, separates Out-of-Scope & Non-Testable items,
    classifies testable requirements, and flags ambiguous requirements.
    """

    def normalize_text(self, text: str) -> str:
        norm = unicodedata.normalize("NFKC", text)
        norm = re.sub(r"[\u200b-\u200f\ufeff]", "", norm)
        norm = norm.replace("\u2018", "'").replace("\u2019", "'")
        norm = norm.replace("\u201c", '"').replace("\u201d", '"')
        norm = norm.replace("\u2013", "-").replace("\u2014", "-")
        norm = re.sub(r"[ \t]+", " ", norm)
        return norm.strip()

    def _is_noise_or_irrelevant(self, line: str) -> Tuple[bool, str]:
        stripped = line.strip()
        if not stripped:
            return True, "empty"

        for pat in NOISE_LINE_PATTERNS:
            if pat.match(stripped):
                return True, "noise"

        if CRITICAL_SIGNAL_PATTERN.search(stripped):
            return False, ""

        words = re.findall(r"[A-Za-z0-9]+", stripped)
        if len(words) <= 2 and not any(ch.isdigit() for ch in stripped):
            return True, "irrelevant_fragment"

        return False, ""

    def _classify_non_testable_or_oos(self, location: str, text: str) -> Optional[Tuple[str, str]]:
        """
        Determines whether a line/statement belongs to 'Out of Scope' or 'Non-Testable'
        rather than testable functional/NFR test generation.
        """
        loc_lower = (location or "").lower()
        txt_lower = text.lower()

        if OUT_OF_SCOPE_SECTION_PATTERN.search(loc_lower) or re.search(
            r"\b(out\s+of\s+scope|not\s+included\s+in\s+initial|future\s+phase)\b", txt_lower
        ):
            return (
                "Out of Scope",
                f"Listed under '{location}' as explicitly excluded from the current release scope.",
            )

        if NON_TESTABLE_SECTION_PATTERN.search(loc_lower):
            return (
                "Non-Testable",
                f"Structural reference list under '{location}' (screen inventory or data entity catalog, not a behavioral requirement).",
            )

        # Pure comma-separated entity catalog e.g. "User, Address, Product, Category, ..."
        if text.count(",") >= 4 and not CRITICAL_SIGNAL_PATTERN.search(text):
            return (
                "Non-Testable",
                "Comma-separated entity/attribute inventory without testable behavior or acceptance criteria.",
            )

        # Pure developer/process guideline rather than runtime software behavior
        if re.search(r"\bmaintainability\s*:\s*use\s+modular\s+code\b", txt_lower):
            return (
                "Non-Testable",
                "Internal code-quality/documentation guideline not verifiable via black-box runtime test cases.",
            )

        return None

    def _classify_requirement_category(self, location: str, text: str, has_security: bool) -> str:
        loc_lower = (location or "").lower()
        txt_lower = text.lower()

        if has_security or "security" in loc_lower:
            return "Security"
        if "business rule" in loc_lower:
            return "Business Rule"
        if "acceptance criteria" in loc_lower:
            return "Acceptance Criteria"
        if "non-functional" in loc_lower or re.match(
            r"^(usability|responsive design|performance|reliability|scalability|accessibility)\s*:", txt_lower
        ):
            return "Non-Functional"
        return "Functional"

    def _segment_segment_text(self, text: str) -> List[str]:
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
                current = f"{current} {ln}"
            else:
                if current:
                    candidates.append(current)
                current = ln

        if current:
            candidates.append(current)

        atomic: List[str] = []
        for cand in candidates:
            if len(cand) > 180:
                sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", cand) if s.strip()]
                atomic.extend(sentences)
            else:
                atomic.append(cand)

        return atomic

    def _analyze_requirement(self, location: str, text: str) -> Tuple[str, bool, bool, bool, bool, str, float]:
        lower = text.lower()
        has_constraints = bool(
            re.search(r"\b(\d+|at least|at most|between|min|max|minimum|maximum|limit|exceed|within|length|format|regex)\b", lower)
        )
        has_negative = bool(
            re.search(r"\b(must not|shall not|cannot|can not|never|not allow|reject|invalid|error|exception|fail|deny|block|without|do not store)\b", lower)
        )
        has_security = bool(
            re.search(r"\b(password|auth|login|logout|token|jwt|session|encrypt|hash|role|permission|rbac|access control|unauthorized|xss|sql injection|csrf|otp|2fa|mfa|https|credentials|restricted to authorized)\b", lower)
        )

        category = self._classify_requirement_category(location, text, has_security)

        ambiguous_matches = AMBIGUOUS_TERMS_PATTERN.findall(text)
        is_ambiguous = False
        ambiguity_reason = ""

        if ambiguous_matches and not has_constraints:
            is_ambiguous = True
            unique_terms = ", ".join(sorted(set(m.lower() for m in ambiguous_matches)))
            hints = []
            if any(t in lower for t in ("fast", "quick", "quickly", "responsive")):
                hints.append("define measurable latency SLA (e.g., page load <= 2.0s)")
            if any(t in lower for t in ("user-friendly", "user friendly", "simple", "easy", "nice", "good")):
                hints.append("define objective UX/accessibility acceptance criteria")
            if any(t in lower for t in ("as applicable", "when available", "where applicable")):
                hints.append("enumerate exact eligibility conditions and fallback UI state")
            if "store policy" in lower:
                hints.append("specify exact cancellation/return window days and refund rules")
            guidance = "; ".join(hints) if hints else "specify concrete acceptance thresholds or numeric criteria"
            ambiguity_reason = f"Contains vague term(s) ({unique_terms}); {guidance}."
        elif len(text.split()) < 4 and not has_constraints and not CRITICAL_SIGNAL_PATTERN.search(text):
            is_ambiguous = True
            ambiguity_reason = "Requirement fragment is too brief and lacks a clear actor, action, or expected outcome."
        elif re.search(r"\b(as applicable|when available|according to store policy)\b", lower):
            is_ambiguous = True
            ambiguity_reason = "References unspecified policy/condition ('as applicable', 'when available', or 'store policy'); clarify exact rules."

        score = 0.45
        if CRITICAL_SIGNAL_PATTERN.search(text):
            score += 0.20
        if has_constraints:
            score += 0.15
        if has_negative:
            score += 0.12
        if has_security:
            score += 0.08
        if category in ("Business Rule", "Security"):
            score += 0.05
        if is_ambiguous:
            score -= 0.05

        return category, has_constraints, has_negative, has_security, is_ambiguous, ambiguity_reason, round(min(1.0, max(0.1, score)), 2)

    def clean_segments(
        self,
        segments: List[ExtractedSegment],
        embed_fn: Optional[Callable[[List[str]], np.ndarray]] = None,
        semantic_threshold: float = 0.91,
    ) -> Tuple[List[CleanedRequirement], CleaningReport]:
        """
        Full cleaning & classification pipeline:
        1. Normalize text & remove noise/empty/irrelevant lines (preserving constraints/negatives).
        2. Separate Out-of-Scope and Non-Testable items into report.out_of_scope_items.
        3. Segment testable statements & remove exact duplicates.
        4. Remove semantic duplicates via embedding cosine similarity.
        5. Classify requirements, score importance, and flag ambiguous requirements.
        """
        report = CleaningReport()
        seen_hashes = set()
        deduped_candidates: List[Tuple[str, str, str, str, str]] = []
        oos_counter = 1

        for seg in segments:
            raw_lines = seg.text.replace("\r\n", "\n").split("\n")
            report.total_raw_lines += len(raw_lines)

            # Check section-level Out-of-Scope or Non-Testable classification BEFORE short-fragment filtering
            section_oos = self._classify_non_testable_or_oos(seg.location, seg.text)
            if section_oos is not None:
                cls_label, cls_reason = section_oos
                for item in self._segment_segment_text(seg.text):
                    cleaned = re.sub(r"^[#>*\-\s]+", "", item).strip()
                    if not cleaned:
                        continue
                    item_id = f"OOS-{oos_counter:03d}" if cls_label == "Out of Scope" else f"NT-{oos_counter:03d}"
                    oos_counter += 1
                    report.out_of_scope_items.append(
                        OutOfScopeItem(
                            item_id=item_id,
                            classification=cls_label,
                            source_file=seg.source_file,
                            location=seg.location,
                            text=cleaned,
                            reason=cls_reason,
                        )
                    )
                    if cls_label == "Out of Scope":
                        report.out_of_scope_count += 1
                    else:
                        report.non_testable_count += 1
                    report.logs.append(f"Classified {cls_label} ({seg.location}): {cleaned[:70]}")
                continue

            atomic_items = self._segment_segment_text(seg.text)
            for item in atomic_items:
                cleaned = re.sub(r"^[#>*\-\s]+", "", item).strip()
                if not cleaned:
                    report.empty_removed_count += 1
                    continue

                item_oos = self._classify_non_testable_or_oos(seg.location, cleaned)
                if item_oos is not None:
                    cls_label, cls_reason = item_oos
                    item_id = f"OOS-{oos_counter:03d}" if cls_label == "Out of Scope" else f"NT-{oos_counter:03d}"
                    oos_counter += 1
                    report.out_of_scope_items.append(
                        OutOfScopeItem(
                            item_id=item_id,
                            classification=cls_label,
                            source_file=seg.source_file,
                            location=seg.location,
                            text=cleaned,
                            reason=cls_reason,
                        )
                    )
                    if cls_label == "Out of Scope":
                        report.out_of_scope_count += 1
                    else:
                        report.non_testable_count += 1
                    report.logs.append(f"Classified {cls_label} ({seg.location}): {cleaned[:70]}")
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

                norm_key = re.sub(r"[^a-z0-9]+", " ", cleaned.lower()).strip()
                c_hash = hashlib.md5(norm_key.encode("utf-8")).hexdigest()
                if c_hash in seen_hashes:
                    report.exact_duplicates_removed += 1
                    report.logs.append(f"Removed exact duplicate ({seg.location}): {cleaned[:70]}")
                    continue

                seen_hashes.add(c_hash)
                deduped_candidates.append((seg.source_file, seg.location, item, cleaned, c_hash))

        # Semantic duplicate detection using embeddings
        final_candidates = deduped_candidates
        if embed_fn is not None and len(deduped_candidates) >= 2:
            try:
                texts = [c[3] for c in deduped_candidates]
                vecs = embed_fn(texts)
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
            category, has_const, has_neg, has_sec, is_ambig, ambig_reason, imp_score = self._analyze_requirement(loc, clean)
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
                    category=category,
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
