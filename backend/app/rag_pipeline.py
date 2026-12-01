import io
import os
import re
import csv
import json
import uuid
import hashlib
from typing import List, Dict, Any, Optional, Tuple

import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

from backend.app.doc_parser import extract_document, DocumentExtractionResult
from backend.app.data_cleaner import data_cleaner, CleanedRequirement, CleaningReport
from backend.app.embeddings_store import embeddings_store


class RAGTestCasePipeline:
    """
    End-to-end Retrieval-Augmented Generation pipeline for automated test case generation:
    Extract -> Clean & Deduplicate -> Embed (SentenceTransformers) -> Store (FAISS)
    -> Identify Important Requirements -> Retrieve Context -> Generate Grounded Test Cases -> Export.
    """

    def process_and_generate(
        self,
        filename: str,
        raw_bytes: bytes,
        doc_id: Optional[str] = None,
        target_count: Optional[int] = None,
    ) -> Dict[str, Any]:
        doc_id = doc_id or str(uuid.uuid4())[:8]

        # Step 1: Extract document (supports PDF + Scanned OCR, DOCX, TXT, CSV, XLSX)
        extraction: DocumentExtractionResult = extract_document(filename, raw_bytes)

        # Step 2: Clean & segment requirements (noise removal, normalization, exact & semantic deduplication)
        cleaned_reqs, cleaning_report = data_cleaner.clean_segments(
            extraction.segments,
            embed_fn=embeddings_store.encode,
            semantic_threshold=0.91,
        )

        if not cleaned_reqs:
            raise ValueError(
                f"No actionable software requirements could be extracted from '{filename}' after noise filtering."
            )

        # Step 3 & 4: Generate embeddings & store in FAISS vector database
        indexed_count = embeddings_store.build_index(doc_id, cleaned_reqs)

        # Step 5: Automatically identify important requirements (no user keywords/prompts required)
        ordered_reqs = embeddings_store.identify_important_requirements(doc_id)

        # Step 6 & 7: Retrieve context from FAISS & generate test cases
        test_cases = self._generate_from_rag_context(
            doc_id=doc_id,
            requirements=ordered_reqs,
            target_count=target_count,
        )

        # Build analytics & traceability summary
        category_counts: Dict[str, int] = {}
        for tc in test_cases:
            t_type = tc["test_type"]
            category_counts[t_type] = category_counts.get(t_type, 0) + 1

        insufficient_reqs = [
            {
                "req_id": r.req_id,
                "source_reference": f"{r.source_file} ({r.location})",
                "requirement_text": r.clean_text,
                "reason": r.ambiguity_reason,
            }
            for r in cleaned_reqs
            if r.is_ambiguous
        ]

        return {
            "doc_id": doc_id,
            "filename": extraction.filename,
            "format": extraction.format_label,
            "used_ocr": extraction.used_ocr,
            "warnings": extraction.warnings,
            "encoder_backend": embeddings_store.encoder_backend,
            "vector_store": f"FAISS IndexFlatIP ({indexed_count} vectors)",
            "summary": {
                "total_requirements_identified": len(cleaned_reqs),
                "total_test_cases_generated": len(test_cases),
                "test_cases_by_category": category_counts,
                "insufficient_info_count": len(insufficient_reqs),
                "cleaning_stats": {
                    "raw_lines": cleaning_report.total_raw_lines,
                    "noise_removed": cleaning_report.noise_removed_count,
                    "empty_removed": cleaning_report.empty_removed_count,
                    "exact_duplicates_removed": cleaning_report.exact_duplicates_removed,
                    "semantic_duplicates_removed": cleaning_report.semantic_duplicates_removed,
                    "irrelevant_filtered": cleaning_report.irrelevant_filtered_count,
                },
            },
            "cleaning_logs": cleaning_report.logs[:40],
            "requirements": [
                {
                    "req_id": r.req_id,
                    "source_file": r.source_file,
                    "location": r.location,
                    "clean_text": r.clean_text,
                    "importance_score": r.importance_score,
                    "has_constraints": r.has_constraints,
                    "has_negative_rule": r.has_negative_rule,
                    "has_security_context": r.has_security_context,
                    "is_ambiguous": r.is_ambiguous,
                    "ambiguity_reason": r.ambiguity_reason,
                }
                for r in cleaned_reqs
            ],
            "insufficient_requirements": insufficient_reqs,
            "test_cases": test_cases,
            "extracted_text": extraction.full_text,
        }

    def _generate_from_rag_context(
        self,
        doc_id: str,
        requirements: List[CleanedRequirement],
        target_count: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        """
        Generates comprehensive, traceable, non-duplicate test cases using retrieved FAISS context.
        Uses LLM if API key is configured, otherwise deterministic grounded synthesis.
        """
        gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
        openai_key = os.getenv("OPENAI_API_KEY", "").strip()

        if gemini_key:
            try:
                llm_cases = self._call_gemini_rag(doc_id, requirements, gemini_key, target_count)
                if llm_cases:
                    return self._deduplicate_and_number(llm_cases, target_count)
            except Exception as exc:
                print(f"[RAGPipeline] Gemini generation failed ({exc}), falling back to grounded RAG synthesizer.")

        if openai_key:
            try:
                llm_cases = self._call_openai_rag(doc_id, requirements, openai_key, target_count)
                if llm_cases:
                    return self._deduplicate_and_number(llm_cases, target_count)
            except Exception as exc:
                print(f"[RAGPipeline] OpenAI generation failed ({exc}), falling back to grounded RAG synthesizer.")

        return self._synthesize_grounded_test_cases(doc_id, requirements, target_count)

    def _build_llm_prompt(
        self,
        doc_id: str,
        requirements: List[CleanedRequirement],
        target_count: Optional[int],
    ) -> str:
        context_blocks = []
        for req in requirements[:20]:
            related = embeddings_store.retrieve(doc_id, req.clean_text, top_k=3)
            related_str = " | ".join(
                f"{c['req_id']}: {c['clean_text']}" for c in related if c["req_id"] != req.req_id
            )
            ambig_tag = f" [AMBIGUOUS: {req.ambiguity_reason}]" if req.is_ambiguous else ""
            sec_tag = " [SECURITY-RELEVANT]" if req.has_security_context else ""
            context_blocks.append(
                f"- {req.req_id} ({req.source_file}, {req.location}, importance={req.importance_score}){sec_tag}{ambig_tag}: "
                f"{req.clean_text}"
                + (f"\n  Related FAISS context: {related_str}" if related_str else "")
            )

        count_instruction = (
            f"Generate EXACTLY {target_count} unique test cases."
            if target_count
            else "Generate comprehensive test cases covering every requirement across Positive, Negative, Boundary Value, Functional, Validation, Exception Handling, and Security (ONLY where supported by requirements)."
        )

        return f"""You are a Senior QA Architect. Generate traceable software test cases ONLY from the retrieved requirements context below.
RULES:
1. Do NOT invent unsupported features, business rules, or expected values.
2. If a requirement is marked [AMBIGUOUS], set expected_result to start with "[Needs Clarification]" and state what is missing rather than guessing.
3. Generate Security test cases ONLY for requirements explicitly involving authentication, passwords, tokens, authorization, encryption, or access control.
4. Avoid duplicate test cases.
5. {count_instruction}

RETRIEVED REQUIREMENTS CONTEXT:
{chr(10).join(context_blocks)}

Return ONLY a valid JSON array where each object has these exact keys:
[
  {{
    "requirement_id": "REQ-001 (file.pdf, Page 1)",
    "test_scenario": "Concise scenario summary",
    "description": "Detailed description grounded in requirement",
    "preconditions": "System preconditions",
    "test_steps": "1. Step one\\n2. Step two\\n3. Step three",
    "test_data": "Concrete valid/invalid/boundary test inputs",
    "expected_result": "Exact expected system outcome or [Needs Clarification] note",
    "test_type": "Positive | Negative | Boundary Value | Functional | Validation | Exception Handling | Security",
    "priority": "High | Medium | Low",
    "needs_clarification": false,
    "clarification_note": "",
    "source_traceability": "Quoted requirement text"
  }}
]
"""

    def _call_gemini_rag(
        self,
        doc_id: str,
        requirements: List[CleanedRequirement],
        api_key: str,
        target_count: Optional[int],
    ) -> List[Dict[str, Any]]:
        import urllib.request
        url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
        prompt = self._build_llm_prompt(doc_id, requirements, target_count)
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.15, "responseMimeType": "application/json"},
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            text = data["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(text)
            return parsed if isinstance(parsed, list) else []

    def _call_openai_rag(
        self,
        doc_id: str,
        requirements: List[CleanedRequirement],
        api_key: str,
        target_count: Optional[int],
    ) -> List[Dict[str, Any]]:
        import urllib.request
        url = "https://api.openai.com/v1/chat/completions"
        prompt = self._build_llm_prompt(doc_id, requirements, target_count)
        payload = {
            "model": "gpt-4o-mini",
            "temperature": 0.15,
            "messages": [
                {"role": "system", "content": "Return ONLY a valid JSON array of test case objects."},
                {"role": "user", "content": prompt},
            ],
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            text = data["choices"][0]["message"]["content"].strip()
            text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
            parsed = json.loads(text)
            return parsed if isinstance(parsed, list) else []

    def _synthesize_grounded_test_cases(
        self,
        doc_id: str,
        requirements: List[CleanedRequirement],
        target_count: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        """
        Grounded RAG test synthesis directly anchored to each FAISS-indexed requirement and retrieved context.
        Generates Positive, Negative, Boundary Value, Functional, Validation, Exception Handling,
        and Security (only where supported by requirements) without inventing unsupported rules.
        """
        all_candidates: List[Dict[str, Any]] = []

        for req in requirements:
            retrieved = embeddings_store.retrieve(doc_id, req.clean_text, top_k=3)
            related_refs = [f"{r['req_id']} ({r['location']})" for r in retrieved if r["req_id"] != req.req_id][:2]
            src_ref = f"{req.req_id} ({req.source_file}, {req.location})"
            trace_snippet = req.clean_text + (f" | Related: {', '.join(related_refs)}" if related_refs else "")

            numbers = re.findall(r"\b\d+(?:\.\d+)?\b", req.clean_text)
            short_req = req.clean_text[:90] + ("..." if len(req.clean_text) > 90 else "")
            prio_main = "High" if req.importance_score >= 0.75 else ("Medium" if req.importance_score >= 0.5 else "Low")

            # If ambiguous / insufficient info -> flag explicitly instead of inventing behavior
            if req.is_ambiguous:
                all_candidates.append({
                    "requirement_id": src_ref,
                    "test_scenario": f"Clarification required before finalizing acceptance criteria for {req.req_id}",
                    "description": f"Requirement statement lacks concrete testable thresholds: '{short_req}'",
                    "preconditions": "Requirement review session with product/stakeholder team",
                    "test_steps": (
                        f"1. Inspect source requirement {req.req_id} ({req.location})\n"
                        f"2. Identify missing quantitative thresholds or expected outcomes\n"
                        f"3. Confirm exact pass/fail criteria before automating assertion"
                    ),
                    "test_data": "N/A - Pending requirement clarification",
                    "expected_result": f"[Needs Clarification] {req.ambiguity_reason}",
                    "test_type": "Validation",
                    "priority": "Medium",
                    "needs_clarification": True,
                    "clarification_note": req.ambiguity_reason,
                    "source_traceability": trace_snippet,
                })
                continue

            # Extract concrete test data hints ONLY from actual numbers/entities in the requirement
            valid_data, invalid_data, boundary_data = self._derive_test_data(req.clean_text, numbers)

            # 1. Functional / Positive test case
            all_candidates.append({
                "requirement_id": src_ref,
                "test_scenario": f"Verify functional flow: {short_req}",
                "description": f"Validate that the system fulfills the primary requirement: {req.clean_text}",
                "preconditions": f"System initialized; prerequisites for {req.req_id} are satisfied.",
                "test_steps": (
                    f"1. Prepare valid inputs matching {req.req_id}\n"
                    f"2. Execute the workflow specified by: '{short_req}'\n"
                    f"3. Inspect system response and persisted state"
                ),
                "test_data": valid_data,
                "expected_result": f"System completes operation successfully matching requirement: {short_req}",
                "test_type": "Positive",
                "priority": prio_main,
                "needs_clarification": False,
                "clarification_note": "",
                "source_traceability": trace_snippet,
            })

            # 2. Functional end-to-end verification (for high-importance or multi-clause requirements)
            if req.importance_score >= 0.65 or len(req.clean_text.split()) >= 9:
                all_candidates.append({
                    "requirement_id": src_ref,
                    "test_scenario": f"Verify functional state & integration behavior for {req.req_id}",
                    "description": f"Confirm end-to-end functional outcome and state persistence for: {req.clean_text}",
                    "preconditions": "Clean test environment with valid user/system state.",
                    "test_steps": (
                        f"1. Set up baseline state for {req.req_id}\n"
                        f"2. Trigger primary action with valid data\n"
                        f"3. Verify output state aligns with {req.req_id}" + (f" and related {related_refs[0]}" if related_refs else "")
                    ),
                    "test_data": valid_data,
                    "expected_result": f"Functional output and downstream state match {req.req_id} without side effects.",
                    "test_type": "Functional",
                    "priority": prio_main,
                    "needs_clarification": False,
                    "clarification_note": "",
                    "source_traceability": trace_snippet,
                })

            # 3. Validation / Negative test case
            all_candidates.append({
                "requirement_id": src_ref,
                "test_scenario": f"Reject invalid input violating {req.req_id}",
                "description": f"Verify validation rejects malformed, empty, or policy-violating input for: {req.clean_text}",
                "preconditions": f"Target input/endpoint for {req.req_id} is accessible.",
                "test_steps": (
                    f"1. Supply invalid/non-conforming data ({invalid_data})\n"
                    f"2. Submit request or trigger validation\n"
                    f"3. Verify operation is blocked and state remains unchanged"
                ),
                "test_data": invalid_data,
                "expected_result": "Validation rejects the input with a clear error message and prevents invalid state change.",
                "test_type": "Negative" if req.has_negative_rule else "Validation",
                "priority": "High" if (req.has_negative_rule or req.has_constraints) else "Medium",
                "needs_clarification": False,
                "clarification_note": "",
                "source_traceability": trace_snippet,
            })

            # 4. Boundary Value test case (especially when numeric bounds/limits/lengths are mentioned)
            if req.has_constraints or numbers:
                all_candidates.append({
                    "requirement_id": src_ref,
                    "test_scenario": f"Verify boundary thresholds ({', '.join(numbers[:3]) or 'min/max'}) for {req.req_id}",
                    "description": f"Test exact lower, upper, and out-of-range boundary values defined in: {req.clean_text}",
                    "preconditions": "System ready to evaluate boundary conditions.",
                    "test_steps": (
                        f"1. Submit exact boundary values ({boundary_data})\n"
                        f"2. Submit out-of-bounds value just outside stated limit\n"
                        f"3. Confirm in-range limits pass and out-of-bounds values are rejected"
                    ),
                    "test_data": boundary_data,
                    "expected_result": "Exact permitted boundary values succeed; out-of-range boundary values fail validation.",
                    "test_type": "Boundary Value",
                    "priority": "High",
                    "needs_clarification": False,
                    "clarification_note": "",
                    "source_traceability": trace_snippet,
                })

            # 5. Exception Handling test case (when negative/error/failure/limit rules exist)
            if req.has_negative_rule or req.has_constraints:
                all_candidates.append({
                    "requirement_id": src_ref,
                    "test_scenario": f"Verify exception handling when constraint fails in {req.req_id}",
                    "description": f"Ensure controlled error/exception handling is triggered without crash for: {req.clean_text}",
                    "preconditions": "System configured to capture exceptions and error logs.",
                    "test_steps": (
                        f"1. Trigger failure/error condition stated in {req.req_id}\n"
                        f"2. Observe exception or error status returned\n"
                        f"3. Verify graceful recovery and no partial writes"
                    ),
                    "test_data": invalid_data,
                    "expected_result": "System raises/returns the specified error cleanly with no unhandled crash or data corruption.",
                    "test_type": "Exception Handling",
                    "priority": "High",
                    "needs_clarification": False,
                    "clarification_note": "",
                    "source_traceability": trace_snippet,
                })

            # 6. Security test case ONLY where explicitly supported by requirement
            if req.has_security_context:
                all_candidates.append({
                    "requirement_id": src_ref,
                    "test_scenario": f"Verify security & access enforcement for {req.req_id}",
                    "description": f"Validate authentication/authorization/data-protection rule stated in: {req.clean_text}",
                    "preconditions": "Unauthenticated or unauthorized test actor prepared.",
                    "test_steps": (
                        f"1. Attempt operation without valid credentials/token or with insufficient role\n"
                        f"2. Verify access is denied (401/403 or auth failure)\n"
                        f"3. Verify sensitive fields/secrets are not exposed in response"
                    ),
                    "test_data": "Expired/invalid token or unauthorized user role",
                    "expected_result": "Access is strictly denied; sensitive data remains protected per security requirement.",
                    "test_type": "Security",
                    "priority": "High",
                    "needs_clarification": False,
                    "clarification_note": "",
                    "source_traceability": trace_snippet,
                })

        return self._deduplicate_and_number(all_candidates, target_count)

    def adjust_bundle_count(self, bundle: Dict[str, Any], action: str, delta: int = 3) -> Dict[str, Any]:
        """Increases or decreases generated test cases in an existing RAG bundle without losing traceability."""
        current_cases = list(bundle.get("test_cases", []))
        reqs = bundle.get("requirements", [])
        if not reqs:
            return bundle

        delta = max(1, min(int(delta), 20))
        if action == "decrease":
            new_count = max(1, len(current_cases) - delta)
            prio_rank = {"High": 0, "Medium": 1, "Low": 2}
            keep_indices = sorted(
                range(len(current_cases)),
                key=lambda i: (prio_rank.get(current_cases[i].get("priority", "Medium"), 1), i),
            )[:new_count]
            keep_set = set(keep_indices)
            updated_cases = [current_cases[i] for i in range(len(current_cases)) if i in keep_set]
        else:
            new_count = min(60, len(current_cases) + delta)
            updated_cases = list(current_cases)
            seen_keys = {
                re.sub(r"[^a-z0-9]+", " ", f"{tc.get('test_type', '')} {tc.get('test_scenario', '')}".lower()).strip()
                for tc in updated_cases
            }

            non_ambig = [r for r in reqs if not r.get("is_ambiguous")] or reqs
            extra_angles = [
                ("Boundary Value", "Medium", "Verify exact whitespace/padding and upper-limit edge handling", "Leading/trailing spaces or maximum length input"),
                ("Validation", "Medium", "Verify special character and encoding handling", "Unicode/UTF-8 and punctuation characters"),
                ("Exception Handling", "High", "Verify graceful recovery on interrupted or duplicate submission", "Rapid duplicate submission / interrupted request"),
                ("Functional", "Medium", "Verify state persistence and read-after-write consistency", "Standard valid input followed by reload check"),
                ("Negative", "High", "Verify rejection of missing mandatory fields", "Null / omitted required fields"),
            ]
            angle_idx = 0
            while len(updated_cases) < new_count and angle_idx < 100:
                req = non_ambig[angle_idx % len(non_ambig)]
                t_type, prio, desc_prefix, data_hint = extra_angles[angle_idx % len(extra_angles)]
                round_no = (angle_idx // len(non_ambig)) + 1
                scen = f"{desc_prefix} for {req['req_id']} (Case #{round_no})"
                norm = re.sub(r"[^a-z0-9]+", " ", f"{t_type} {scen}".lower()).strip()
                if norm not in seen_keys:
                    seen_keys.add(norm)
                    updated_cases.append({
                        "requirement_id": f"{req['req_id']} ({req['source_file']}, {req['location']})",
                        "test_scenario": scen,
                        "description": f"{desc_prefix} grounded in: {req['clean_text']}",
                        "preconditions": f"System initialized; {req['req_id']} context active.",
                        "test_steps": f"1. Prepare test data ({data_hint})\n2. Execute workflow for {req['req_id']}\n3. Assert expected validation/state outcome",
                        "test_data": data_hint,
                        "expected_result": f"System handles scenario safely in accordance with {req['req_id']}.",
                        "test_type": t_type,
                        "priority": prio,
                        "needs_clarification": False,
                        "clarification_note": "",
                        "source_traceability": req["clean_text"],
                    })
                angle_idx += 1

        numbered = self._deduplicate_and_number(updated_cases)
        cat_counts: Dict[str, int] = {}
        for tc in numbered:
            cat_counts[tc["test_type"]] = cat_counts.get(tc["test_type"], 0) + 1

        new_bundle = dict(bundle)
        new_bundle["test_cases"] = numbered
        new_summary = dict(bundle.get("summary", {}))
        new_summary["total_test_cases_generated"] = len(numbered)
        new_summary["test_cases_by_category"] = cat_counts
        new_bundle["summary"] = new_summary
        return new_bundle

    def _derive_test_data(self, req_text: str, numbers: List[str]) -> Tuple[str, str, str]:
        lower = req_text.lower()
        if len(numbers) >= 2:
            n1, n2 = numbers[0], numbers[1]
            try:
                lo, hi = sorted([float(n1), float(n2)])
                lo_s = str(int(lo)) if lo.is_integer() else str(lo)
                hi_s = str(int(hi)) if hi.is_integer() else str(hi)
                mid = (lo + hi) / 2
                mid_s = str(int(mid)) if mid.is_integer() else f"{mid:.2f}"
                below = lo - 1
                above = hi + 1
                b_lo = str(int(below)) if below.is_integer() else str(below)
                b_hi = str(int(above)) if above.is_integer() else str(above)
                return (
                    f"Valid value within [{lo_s}, {hi_s}], e.g. {mid_s}",
                    f"Out-of-range value: {b_hi} or empty/null input",
                    f"Min={lo_s}, Max={hi_s}, BelowMin={b_lo}, AboveMax={b_hi}",
                )
            except Exception:
                pass
        elif len(numbers) == 1:
            n = numbers[0]
            try:
                val = float(n)
                v_s = str(int(val)) if val.is_integer() else str(val)
                above = val + 1
                below = val - 1
                a_s = str(int(above)) if above.is_integer() else str(above)
                b_s = str(int(below)) if below.is_integer() else str(below)
                return (
                    f"Valid input conforming to threshold {v_s}",
                    f"Threshold-violating value ({a_s} or {b_s}) / null input",
                    f"Exact={v_s}, AdjacentBelow={b_s}, AdjacentAbove={a_s}",
                )
            except Exception:
                pass

        if "email" in lower:
            return ("user@example.com", "invalid-email@@, '' (empty)", "Max length email boundary (254 chars)")
        if "password" in lower:
            return ("ValidPass#2026", "short / blank password", "Exact min/max password length")
        if any(w in lower for w in ("file", "pdf", "docx", "csv", "xlsx", "upload")):
            return ("Valid supported document file", "Empty 0-byte or unsupported .exe file", "Max allowed file size boundary")

        return (
            "Valid input matching requirement conditions",
            "Empty, null, or malformed input",
            "Lower and upper limit test values",
        )

    def _deduplicate_and_number(
        self,
        candidates: List[Dict[str, Any]],
        target_count: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        seen_keys = set()
        unique: List[Dict[str, Any]] = []

        for item in candidates:
            scen = str(item.get("test_scenario", "")).strip()
            t_type = str(item.get("test_type", "Functional")).strip()
            norm = re.sub(r"[^a-z0-9]+", " ", f"{t_type} {scen}".lower()).strip()
            if not norm or norm in seen_keys:
                continue
            seen_keys.add(norm)
            unique.append(item)

        if target_count is not None:
            unique = unique[: max(1, target_count)]

        final: List[Dict[str, Any]] = []
        for idx, tc in enumerate(unique, start=1):
            tc_id = f"TC_{idx:03d}"
            fn_slug = re.sub(r"[^a-z0-9]+", "_", tc.get("test_scenario", "").lower()).strip("_")[:36] or f"case_{idx}"
            tc["test_case_id"] = tc_id
            tc["test_code"] = (
                f"def test_{tc_id.lower()}_{fn_slug}():\n"
                f"    # {tc.get('requirement_id', '')} | {tc.get('test_type', '')}\n"
                f"    expected = {repr(tc.get('expected_result', ''))}\n"
                f"    assert len(expected) > 0\n"
            )
            final.append(tc)

        return final

    def export_csv_bytes(self, test_cases: List[Dict[str, Any]]) -> bytes:
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "Test Case ID",
            "Requirement ID / Source Reference",
            "Test Scenario",
            "Test Case Description",
            "Preconditions",
            "Test Steps",
            "Test Data",
            "Expected Result",
            "Test Type",
            "Priority",
            "Needs Clarification",
            "Source Traceability",
        ])
        for tc in test_cases:
            writer.writerow([
                tc.get("test_case_id", ""),
                tc.get("requirement_id", ""),
                tc.get("test_scenario", ""),
                tc.get("description", ""),
                tc.get("preconditions", ""),
                tc.get("test_steps", ""),
                tc.get("test_data", ""),
                tc.get("expected_result", ""),
                tc.get("test_type", ""),
                tc.get("priority", ""),
                "Yes" if tc.get("needs_clarification") else "No",
                tc.get("source_traceability", ""),
            ])
        return output.getvalue().encode("utf-8-sig")

    def export_excel_bytes(self, result_bundle: Dict[str, Any]) -> bytes:
        wb = openpyxl.Workbook()
        test_cases = result_bundle.get("test_cases", [])
        summary = result_bundle.get("summary", {})
        insufficient = result_bundle.get("insufficient_requirements", [])

        header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
        header_font = Font(name="Calibri", size=11, bold=True, color="38BDF8")
        cell_align = Alignment(vertical="top", wrap_text=True)
        thin_border = Border(
            left=Side(style="thin", color="CBD5E1"),
            right=Side(style="thin", color="CBD5E1"),
            top=Side(style="thin", color="CBD5E1"),
            bottom=Side(style="thin", color="CBD5E1"),
        )

        # Sheet 1: Test Cases
        ws = wb.active
        ws.title = "Generated Test Cases"
        headers = [
            "Test Case ID",
            "Requirement ID / Source Reference",
            "Test Scenario",
            "Test Case Description",
            "Preconditions",
            "Test Steps",
            "Test Data",
            "Expected Result",
            "Test Type",
            "Priority",
            "Needs Clarification",
            "Source Traceability",
        ]
        ws.append(headers)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            cell.border = thin_border
        ws.row_dimensions[1].height = 28

        for tc in test_cases:
            ws.append([
                tc.get("test_case_id", ""),
                tc.get("requirement_id", ""),
                tc.get("test_scenario", ""),
                tc.get("description", ""),
                tc.get("preconditions", ""),
                tc.get("test_steps", ""),
                tc.get("test_data", ""),
                tc.get("expected_result", ""),
                tc.get("test_type", ""),
                tc.get("priority", ""),
                "Yes" if tc.get("needs_clarification") else "No",
                tc.get("source_traceability", ""),
            ])

        for row in ws.iter_rows(min_row=2, max_row=ws.max_row, min_col=1, max_col=len(headers)):
            for cell in row:
                cell.alignment = cell_align
                cell.border = thin_border

        col_widths = [14, 28, 34, 42, 26, 40, 28, 38, 18, 12, 18, 42]
        for idx, width in enumerate(col_widths, start=1):
            ws.column_dimensions[get_column_letter(idx)].width = width
        ws.freeze_panes = "A2"

        # Sheet 2: Coverage & RAG Summary
        ws_sum = wb.create_sheet("Summary & Coverage")
        ws_sum.append(["Metric", "Value"])
        ws_sum.append(["Source Document", result_bundle.get("filename", "")])
        ws_sum.append(["Detected Format", result_bundle.get("format", "")])
        ws_sum.append(["OCR Applied", "Yes" if result_bundle.get("used_ocr") else "No"])
        ws_sum.append(["Embedding Backend", result_bundle.get("encoder_backend", "")])
        ws_sum.append(["Vector Database", result_bundle.get("vector_store", "")])
        ws_sum.append(["Total Requirements Identified", summary.get("total_requirements_identified", 0)])
        ws_sum.append(["Total Test Cases Generated", summary.get("total_test_cases_generated", 0)])
        ws_sum.append(["Requirements Needing Clarification", summary.get("insufficient_info_count", 0)])
        ws_sum.append(["", ""])
        ws_sum.append(["Category", "Count"])
        for cat, cnt in summary.get("test_cases_by_category", {}).items():
            ws_sum.append([cat, cnt])

        for col_idx in (1, 2):
            c = ws_sum.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
        ws_sum.column_dimensions["A"].width = 36
        ws_sum.column_dimensions["B"].width = 48

        # Sheet 3: Insufficient Information / Clarifications
        ws_amb = wb.create_sheet("Clarifications Needed")
        ws_amb.append(["Requirement ID", "Source Reference", "Requirement Text", "Reason / Missing Information"])
        for col_idx in range(1, 5):
            c = ws_amb.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
        for item in insufficient:
            ws_amb.append([
                item.get("req_id", ""),
                item.get("source_reference", ""),
                item.get("requirement_text", ""),
                item.get("reason", ""),
            ])
        for idx, width in enumerate([16, 28, 52, 48], start=1):
            ws_amb.column_dimensions[get_column_letter(idx)].width = width

        out = io.BytesIO()
        wb.save(out)
        return out.getvalue()


rag_pipeline = RAGTestCasePipeline()
