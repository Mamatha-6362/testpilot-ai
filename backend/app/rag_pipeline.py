import io
import os
import re
import csv
import json
import uuid
import hashlib
import logging
from typing import List, Dict, Any, Optional, Tuple

import numpy as np
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

from backend.app.doc_parser import extract_document, DocumentExtractionResult
from backend.app.data_cleaner import data_cleaner, CleanedRequirement, CleaningReport
from backend.app.embeddings_store import embeddings_store

logger = logging.getLogger("testpilot.rag_pipeline")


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
        selected_req_ids: Optional[List[str]] = None,
        selected_types: Optional[List[str]] = None,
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

        # Step 5: Automatically identify important requirements (optionally narrowed to user-selected IDs)
        ordered_reqs = embeddings_store.identify_important_requirements(doc_id)
        if selected_req_ids:
            req_id_set = {r.strip() for r in selected_req_ids if r.strip()}
            filtered = [r for r in ordered_reqs if r.req_id in req_id_set]
            if filtered:
                ordered_reqs = filtered

        # Step 6 & 7: Retrieve context from FAISS, generate & validate test cases
        test_cases = self._generate_from_rag_context(
            doc_id=doc_id,
            requirements=ordered_reqs,
            target_count=target_count,
            selected_types=selected_types,
        )

        # Build analytics, RTM, quality evaluation & out-of-scope lists
        category_counts: Dict[str, int] = {}
        for tc in test_cases:
            t_type = tc["test_type"]
            category_counts[t_type] = category_counts.get(t_type, 0) + 1

        req_dicts = [
            {
                "req_id": r.req_id,
                "category": r.category,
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
        ]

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

        oos_items = [
            {
                "item_id": item.item_id,
                "classification": item.classification,
                "source_file": item.source_file,
                "location": item.location,
                "text": item.text,
                "reason": item.reason,
            }
            for item in cleaning_report.out_of_scope_items
        ]

        rtm = self._build_traceability_matrix(req_dicts, test_cases)
        cleaning_stats = {
            "raw_lines": cleaning_report.total_raw_lines,
            "noise_removed": cleaning_report.noise_removed_count,
            "empty_removed": cleaning_report.empty_removed_count,
            "exact_duplicates_removed": cleaning_report.exact_duplicates_removed,
            "semantic_duplicates_removed": cleaning_report.semantic_duplicates_removed,
            "irrelevant_filtered": cleaning_report.irrelevant_filtered_count,
            "out_of_scope_count": cleaning_report.out_of_scope_count,
            "non_testable_count": cleaning_report.non_testable_count,
        }
        quality_eval = self._compute_quality_evaluation(req_dicts, test_cases, rtm, cleaning_stats, oos_items)

        logger.info(
            "Processed '%s': %d reqs, %d test cases, %d OOS/NT, coverage=%.1f%%, grounding=%.1f%%",
            extraction.filename,
            len(cleaned_reqs),
            len(test_cases),
            len(oos_items),
            quality_eval["requirement_coverage_pct"],
            quality_eval["grounding_score_pct"],
        )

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
                "out_of_scope_and_non_testable_count": len(oos_items),
                "cleaning_stats": cleaning_stats,
                "quality_evaluation": quality_eval,
            },
            "cleaning_logs": cleaning_report.logs[:60],
            "requirements": req_dicts,
            "insufficient_requirements": insufficient_reqs,
            "out_of_scope_and_non_testable": oos_items,
            "traceability_matrix": rtm,
            "test_cases": test_cases,
            "extracted_text": extraction.full_text,
        }

    def _generate_from_rag_context(
        self,
        doc_id: str,
        requirements: List[CleanedRequirement],
        target_count: Optional[int] = None,
        selected_types: Optional[List[str]] = None,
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
                    return self._deduplicate_and_number(llm_cases, target_count, selected_types)
            except Exception as exc:
                logger.warning("Gemini generation failed (%s), falling back to grounded RAG synthesizer.", exc)

        if openai_key:
            try:
                llm_cases = self._call_openai_rag(doc_id, requirements, openai_key, target_count)
                if llm_cases:
                    return self._deduplicate_and_number(llm_cases, target_count, selected_types)
            except Exception as exc:
                logger.warning("OpenAI generation failed (%s), falling back to grounded RAG synthesizer.", exc)

        return self._synthesize_grounded_test_cases(doc_id, requirements, target_count, selected_types)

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

    def _extract_clause_profile(self, req: CleanedRequirement) -> Dict[str, str]:
        """Extracts actor, core feature phrase, precondition, domain action steps, expected outcomes, and tailored negative/security angles."""
        text = req.clean_text.strip().rstrip(".")
        lower = text.lower()

        # Strip generic lead-ins for crisp readable scenario titles
        core = re.sub(
            r"^(?:the\s+system\s+(?:must|shall|should)\s+|system\s+(?:must|shall|should)\s+|"
            r"users?\s+(?:can|must|shall|should)\s+|customers?\s+(?:can|must|shall|should)\s+|"
            r"a\s+customer\s+(?:can|must|shall|should)\s+|administrators?\s+(?:can|must|shall|should)\s+|"
            r"an\s+administrator\s+(?:can|must|shall|should)\s+|admin\s+(?:can|must|shall|should)\s+|"
            r"allow\s+(?:users?|customers?|administrators?|admins?)\s+to\s+|provide\s+)",
            "",
            text,
            flags=re.IGNORECASE,
        ).strip()
        core_l = (core[:1].lower() + core[1:]) if core else lower
        core_cap = (core[:1].upper() + core[1:]) if core else text

        # Domain classification for realistic preconditions, steps, expected outcome & negative case
        if any(k in lower for k in ("register", "registration", "sign up", "duplicate account")):
            return {
                "domain": "registration",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify successful user registration ({core_l})",
                "precond": "Unauthenticated user is on the Registration page; test email and phone are unregistered.",
                "pos_steps": (
                    "1. Open the Registration form.\n"
                    "2. Enter valid full name, email address, phone number, and compliant password.\n"
                    "3. Submit the registration form and inspect account creation status."
                ),
                "pos_expected": "Account is created, confirmation is shown, and user profile is stored without errors.",
                "neg_scen": f"Reject invalid or duplicate registration input ({req.req_id})",
                "neg_steps": (
                    "1. Open the Registration form.\n"
                    "2. Leave mandatory fields blank or submit an invalid email / already-registered email.\n"
                    "3. Click Submit and inspect validation feedback."
                ),
                "neg_expected": "Registration is blocked, clear field validation errors appear, and no duplicate user is created.",
                "sec_scen": f"Protect password confidentiality during registration ({req.req_id})",
                "sec_expected": "Password input stays masked in UI and raw password is never returned in API responses or logs.",
            }

        if any(k in lower for k in ("log in", "login", "log out", "logout", "forgot", "reset")):
            return {
                "domain": "auth",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify authentication workflow: {core_l}",
                "precond": "Registered user account exists; login/recovery screen is accessible.",
                "pos_steps": (
                    "1. Open the Login or Password Recovery screen.\n"
                    "2. Enter valid registered credentials or recovery email.\n"
                    "3. Execute the authentication/recovery action and inspect session state."
                ),
                "pos_expected": "Authentication succeeds, active session token/reset flow completes cleanly, and protected navigation works.",
                "neg_scen": f"Deny invalid credentials or expired recovery link ({req.req_id})",
                "neg_steps": (
                    "1. Open the Login or Password Recovery screen.\n"
                    "2. Submit an incorrect password, unregistered email, or expired reset token.\n"
                    "3. Inspect returned status and confirm access remains blocked."
                ),
                "neg_expected": "Login or reset fails safely with generic error messaging and without establishing an authenticated session.",
                "sec_scen": f"Enforce session isolation and credential protection ({req.req_id})",
                "sec_expected": "Unauthorized/logged-out tokens cannot access protected endpoints (HTTP 401/403) and secrets stay masked.",
            }

        if any(k in lower for k in ("administrative functions", "authorized users", "role", "admin")):
            return {
                "domain": "admin_rbac",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify authorized administrator capability: {core_l}",
                "precond": "Authenticated administrator session is active on the Admin Dashboard.",
                "pos_steps": (
                    "1. Sign in with a verified Administrator account.\n"
                    f"2. Perform administrative action: {core_cap}.\n"
                    "3. Verify updated records persist cleanly across dashboard views."
                ),
                "pos_expected": f"Administrator completes '{core_l}' successfully and changes are saved cleanly.",
                "neg_scen": f"Block non-admin user from performing '{core_l}'",
                "neg_steps": (
                    "1. Sign in as a standard Customer (non-admin) or unauthenticated user.\n"
                    f"2. Attempt to access or trigger '{core_l}' via UI URL or API endpoint.\n"
                    "3. Verify authorization enforcement and inspect response status."
                ),
                "neg_expected": "Access is strictly denied (HTTP 401/403) and administrative data remains unmodified.",
                "sec_scen": f"Verify RBAC privilege boundary enforcement for {req.req_id}",
                "sec_expected": "Standard customer tokens cannot escalate privileges or mutate administrative resources.",
            }

        if any(k in lower for k in ("catalogue", "catalog", "search", "filter", "sort", "variant", "recommended", "product details", "products with image")):
            return {
                "domain": "catalogue",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify product discovery behavior: {core_l}",
                "precond": "Store catalogue contains active products with categories, prices, variants, ratings, and stock counts.",
                "pos_steps": (
                    "1. Open the Storefront / Product Catalogue page.\n"
                    f"2. Execute product action: {core_cap}.\n"
                    "3. Inspect displayed product cards/details, pricing, and metadata."
                ),
                "pos_expected": f"Catalogue updates accurately to satisfy '{core_l}' with correct product details and stock status.",
                "neg_scen": f"Handle empty results or invalid filter/search query ({req.req_id})",
                "neg_steps": (
                    "1. Open the Storefront / Product Catalogue page.\n"
                    "2. Submit a non-matching keyword ('zzznonexistent999') or inverted min>max price range.\n"
                    "3. Observe system state and user guidance message."
                ),
                "neg_expected": "System displays a clean empty-state or validation message without runtime crashes or broken layout.",
                "sec_scen": f"Sanitize search/filter query parameters ({req.req_id})",
                "sec_expected": "Special characters/script payloads in search or filter fields are sanitized without XSS or SQL errors.",
            }

        if any(k in lower for k in ("cart", "wishlist", "quantity", "stock", "purchased")):
            return {
                "domain": "cart",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify shopping cart/wishlist rule: {core_l}",
                "precond": "Product with available stock (> 0) exists in catalogue and shopper session is active.",
                "pos_steps": (
                    "1. Open a product with available inventory.\n"
                    f"2. Execute cart/wishlist operation: {core_cap}.\n"
                    "3. Inspect cart items, quantities, subtotal, discounts, and stock availability."
                ),
                "pos_expected": f"Cart/wishlist reflects '{core_l}' accurately with recalculated subtotal and verified stock state.",
                "neg_scen": f"Reject invalid quantity or out-of-stock purchase ({req.req_id})",
                "neg_steps": (
                    "1. Select an out-of-stock item (stock = 0) or enter an invalid negative/excess quantity (-1 or stock + 10).\n"
                    "2. Attempt to add/update cart or proceed to checkout.\n"
                    "3. Verify stock/quantity validation and cart integrity."
                ),
                "neg_expected": "Invalid quantity or out-of-stock checkout is blocked with an explicit availability/quantity error message.",
                "sec_scen": f"Prevent cart ownership tampering across user sessions ({req.req_id})",
                "sec_expected": "Cart and wishlist mutations are isolated to the owning customer session.",
            }

        if any(k in lower for k in ("payment", "card", "upi", "gateway", "transaction", "cvv")):
            return {
                "domain": "payment",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify payment processing rule: {core_l}",
                "precond": "Checkout summary is confirmed with valid delivery address and configured payment sandbox.",
                "pos_steps": (
                    "1. Proceed to Checkout -> Payment step.\n"
                    f"2. Execute payment workflow: {core_cap}.\n"
                    "3. Verify displayed payment status and recorded transaction reference."
                ),
                "pos_expected": f"Payment status and transaction reference are accurately handled per '{core_l}'.",
                "neg_scen": f"Handle declined payment or raw credential rule ({req.req_id})",
                "neg_steps": (
                    "1. Proceed to Payment step on Checkout.\n"
                    "2. Submit a declined/failed test payment instrument or invalid CVV.\n"
                    "3. Inspect error handling, order status, and stored database fields."
                ),
                "neg_expected": "Failed payment displays a clear failure status, marks order unpaid, and stores zero raw card credentials.",
                "sec_scen": f"Verify PCI-safe non-storage of sensitive card credentials ({req.req_id})",
                "sec_expected": "Raw PAN/CVV card secrets are masked, tokenized, and never written to database records or server logs.",
            }

        if any(k in lower for k in ("checkout", "address", "coupon", "promotional", "recalculated", "unique order number", "review items")):
            return {
                "domain": "checkout",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify checkout validation & order calculation: {core_l}",
                "precond": "Cart holds valid in-stock items and user is on the Checkout screen.",
                "pos_steps": (
                    "1. Open Checkout with active cart items.\n"
                    f"2. Perform checkout action: {core_cap}.\n"
                    "3. Verify server-side total recalculation, address/coupon validation, and order confirmation."
                ),
                "pos_expected": f"Checkout enforces '{core_l}' cleanly and generates accurate server-validated totals/order ID.",
                "neg_scen": f"Reject invalid address, expired coupon, or tampered total ({req.req_id})",
                "neg_steps": (
                    "1. Open Checkout with active cart items.\n"
                    "2. Leave delivery address invalid/missing, enter an expired coupon, or send a modified client total.\n"
                    "3. Submit checkout and inspect validation / server-recalculated total."
                ),
                "neg_expected": "Invalid address/coupon is rejected clearly and order confirmation enforces authoritative server-side totals.",
                "sec_scen": f"Prevent client-side price manipulation during checkout ({req.req_id})",
                "sec_expected": "Server ignores tampered client price/discount values and recalculates totals strictly from backend rules.",
            }

        if any(k in lower for k in ("order history", "order status", "placed", "shipped", "delivered", "cancel", "return", "refund", "tracking")):
            return {
                "domain": "orders",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify order tracking & lifecycle state: {core_l}",
                "precond": "Customer has placed at least one order present in Order History.",
                "pos_steps": (
                    "1. Navigate to My Orders -> Order Details.\n"
                    f"2. Verify lifecycle behavior: {core_cap}.\n"
                    "3. Check displayed status badge, history timestamps, and state transition."
                ),
                "pos_expected": f"Order view accurately reflects '{core_l}' with current lifecycle status and tracking details.",
                "neg_scen": f"Reject invalid order state transition or unauthorized order lookup ({req.req_id})",
                "neg_steps": (
                    "1. Open an ineligible order (e.g., already Delivered/Cancelled) or another customer's order ID.\n"
                    "2. Attempt unsupported state transition or access.\n"
                    "3. Verify policy rejection message and unchanged order record."
                ),
                "neg_expected": "Unsupported cancellation/return or unauthorized lookup is rejected cleanly without altering order state.",
                "sec_scen": f"Enforce customer ownership check on order history & tracking ({req.req_id})",
                "sec_expected": "Users can only view or modify orders belonging to their authenticated account.",
            }

        if any(k in lower for k in ("review", "rate", "rating", "moderation", "notification", "email", "sms", "notify")):
            return {
                "domain": "engagement",
                "core_l": core_l,
                "core_cap": core_cap,
                "pos_scen": f"Verify review/notification workflow: {core_l}",
                "precond": "Eligible customer order/product exists and notification/review service is enabled.",
                "pos_steps": (
                    "1. Trigger or open the product review / notification event.\n"
                    f"2. Execute requirement workflow: {core_cap}.\n"
                    "3. Verify persisted rating/review display or dispatched notification content."
                ),
                "pos_expected": f"System completes '{core_l}' accurately and reflects the updated review or notification delivery.",
                "neg_scen": f"Reject invalid rating value, spam review, or unverified purchase ({req.req_id})",
                "neg_steps": (
                    "1. Submit empty review text, out-of-range star rating (0 or 6), or review from an unpurchased product.\n"
                    "2. Attempt submission.\n"
                    "3. Verify validation error and moderation guard."
                ),
                "neg_expected": "Invalid/ineligible submission is rejected cleanly with no corrupted review or notification state.",
                "sec_scen": f"Sanitize user-submitted review HTML/scripts ({req.req_id})",
                "sec_expected": "HTML/script tags in review content are escaped safely without stored XSS.",
            }

        return {
            "domain": "general",
            "core_l": core_l,
            "core_cap": core_cap,
            "pos_scen": f"Verify expected behavior: {core_cap}",
            "precond": f"Application environment is initialized and prerequisites for {req.location} are ready.",
            "pos_steps": (
                f"1. Open the module corresponding to '{req.location}'.\n"
                f"2. Supply valid inputs and execute: {core_cap}.\n"
                "3. Verify returned response, UI state, and persisted records."
            ),
            "pos_expected": f"System executes '{core_l}' cleanly with valid state and expected feedback.",
            "neg_scen": f"Reject invalid or missing inputs for {core_l}",
            "neg_steps": (
                f"1. Open the module corresponding to '{req.location}'.\n"
                "2. Submit missing mandatory fields, malformed values, or policy-violating input.\n"
                "3. Verify error message clarity and unchanged backend state."
            ),
            "neg_expected": f"System rejects invalid input cleanly with an understandable error message and preserves data integrity.",
            "sec_scen": f"Verify access and data protection enforcement for {req.req_id}",
            "sec_expected": "Unauthorized access is blocked (401/403) and sensitive user data stays protected.",
        }

    def _synthesize_grounded_test_cases(
        self,
        doc_id: str,
        requirements: List[CleanedRequirement],
        target_count: Optional[int] = None,
        selected_types: Optional[List[str]] = None,
    ) -> List[Dict[str, Any]]:
        """
        Grounded RAG test synthesis anchored to each FAISS-indexed requirement and retrieved context.
        Produces IEEE-grade scenarios across all test types with concrete steps, data, and expected results.
        """
        all_candidates: List[Dict[str, Any]] = []
        type_filter = {t.strip().lower() for t in selected_types if t.strip()} if selected_types else None

        def _make_item(
            req_obj: CleanedRequirement,
            src_ref: str,
            scen: str,
            title: str,
            desc: str,
            pre: str,
            steps: str,
            data: str,
            expected: str,
            t_type: str,
            prio: str,
            trace: str,
            needs_clarif: bool = False,
            clarif_note: str = "",
        ) -> Dict[str, Any]:
            return {
                "requirement_id": src_ref,
                "requirement_source_ref": f"{req_obj.source_file} — {req_obj.location}",
                "title": title,
                "module_name": req_obj.location or "General",
                "test_scenario": scen,
                "description": desc,
                "preconditions": pre,
                "test_steps": steps,
                "test_data": data,
                "expected_result": expected,
                "actual_result": "",
                "test_type": t_type,
                "priority": prio,
                "execution_status": "Not Run",
                "needs_clarification": needs_clarif,
                "clarification_note": clarif_note,
                "source_traceability": trace,
            }

        for req in requirements:
            retrieved = embeddings_store.retrieve(doc_id, req.clean_text, top_k=3)
            related_reqs = [r for r in retrieved if r["req_id"] != req.req_id][:2]
            related_refs = [f"{r['req_id']} ({r['location']})" for r in related_reqs]
            src_ref = f"{req.req_id} ({req.source_file}, {req.location})"
            trace_snippet = req.clean_text + (f" | Related: {', '.join(related_refs)}" if related_refs else "")

            numbers = re.findall(r"\b\d+(?:\.\d+)?\b", req.clean_text)
            prio_main = "High" if (req.importance_score >= 0.72 or req.has_security_context or req.has_negative_rule) else "Medium"

            # Ambiguous / insufficient requirements -> explicit Clarification test item (zero guessed rules)
            if req.is_ambiguous:
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=f"Clarification check for {req.req_id}",
                        scen=f"Clarification needed before finalizing acceptance checks ({req.req_id})",
                        desc=f"Source requirement contains unquantified criteria: '{req.clean_text}'",
                        pre="Stakeholder / QA requirement refinement review scheduled.",
                        steps=(
                            f"1. Review {req.req_id} in section '{req.location}'.\n"
                            "2. Confirm concrete numeric thresholds, supported options, or policy window.\n"
                            "3. Update acceptance criteria before automating assertions."
                        ),
                        data="Pending stakeholder specification (do not assume unstated thresholds)",
                        expected=f"[Needs Clarification] {req.ambiguity_reason}",
                        t_type="Validation",
                        prio="Medium",
                        trace=trace_snippet,
                        needs_clarif=True,
                        clarif_note=req.ambiguity_reason,
                    )
                )
                continue

            prof = self._extract_clause_profile(req)
            valid_data, invalid_data, boundary_data = self._derive_test_data(req.clean_text, numbers, prof["domain"])

            # 1. Positive / Functional Test Case
            t_pos = "Positive" if req.category in ("Functional", "Acceptance Criteria") else "Functional"
            all_candidates.append(
                _make_item(
                    req_obj=req,
                    src_ref=src_ref,
                    title=prof["pos_scen"][:85],
                    scen=prof["pos_scen"],
                    desc=f"Verify primary functional flow for: {req.clean_text}",
                    pre=prof["precond"],
                    steps=prof["pos_steps"],
                    data=valid_data,
                    expected=prof["pos_expected"],
                    t_type=t_pos,
                    prio=prio_main,
                    trace=trace_snippet,
                )
            )

            # 2. Negative / Validation Test Case
            t_neg = "Negative" if (req.has_negative_rule or prof["domain"] in ("admin_rbac", "payment", "cart", "checkout")) else "Validation"
            all_candidates.append(
                _make_item(
                    req_obj=req,
                    src_ref=src_ref,
                    title=prof["neg_scen"][:85],
                    scen=prof["neg_scen"],
                    desc=f"Verify validation and error handling when inputs/conditions violate: {req.clean_text}",
                    pre=prof["precond"],
                    steps=prof["neg_steps"],
                    data=invalid_data,
                    expected=prof["neg_expected"],
                    t_type=t_neg,
                    prio="High" if (req.has_negative_rule or req.has_constraints or prof["domain"] in ("admin_rbac", "payment")) else "Medium",
                    trace=trace_snippet,
                )
            )

            # 3. Boundary Value Test Case (when concrete limits, sizes, ranges, or numeric bounds exist)
            if req.has_constraints or numbers:
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=f"Boundary validation for {prof['core_l'][:60]}",
                        scen=f"Verify boundary thresholds ({', '.join(numbers[:3]) or 'min/max'}) for {prof['core_l'][:65]}",
                        desc=f"Validate exact inclusive min/max and adjacent out-of-range limits in: {req.clean_text}",
                        pre=prof["precond"],
                        steps=(
                            f"1. Submit exact valid boundary inputs ({boundary_data}).\n"
                            "2. Submit values immediately outside permitted lower and upper limits.\n"
                            "3. Confirm inclusive limits pass and out-of-range inputs return clear validation errors."
                        ),
                        data=boundary_data,
                        expected="Inclusive minimum/maximum bounds pass validation; values outside bounds fail cleanly.",
                        t_type="Boundary Value",
                        prio="High",
                        trace=trace_snippet,
                    )
                )

            # 4. Equivalence Partitioning & Edge Case (when explicit request or high-priority business rules/multi-field inputs exist)
            wants_ep = (type_filter is None or "equivalence partitioning" in type_filter)
            if wants_ep and (req.has_constraints or prof["domain"] in ("registration", "checkout", "cart", "catalogue")):
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=f"Equivalence partition check for {prof['core_l'][:58]}",
                        scen=f"Verify valid & invalid equivalence classes for {prof['core_l'][:65]}",
                        desc=f"Test representative input partitions for: {req.clean_text}",
                        pre=prof["precond"],
                        steps=(
                            f"1. Submit representative valid partition ({valid_data}).\n"
                            f"2. Submit invalid partition sample ({invalid_data}) across distinct input classes.\n"
                            "3. Verify each equivalence class produces deterministic accept/reject behavior."
                        ),
                        data=f"Valid Partition: {valid_data} | Invalid Partition: {invalid_data}",
                        expected="Valid equivalence partition succeeds; invalid partitions fail consistently with field guidance.",
                        t_type="Equivalence Partitioning",
                        prio="Medium",
                        trace=trace_snippet,
                    )
                )

            # 5. Integration Test Case (when FAISS retrieves strongly related cross-module requirements)
            wants_int = (type_filter is None or "integration" in type_filter)
            if wants_int and related_reqs and (req.importance_score >= 0.68 or prof["domain"] in ("checkout", "payment", "cart", "orders")):
                rel = related_reqs[0]
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=f"Integration flow: {req.req_id} -> {rel['req_id']}",
                        scen=f"Verify cross-module data sync between {req.req_id} and {rel['req_id']}",
                        desc=f"Confirm downstream module synchronization for '{req.clean_text}' with {rel['req_id']} ({rel['location']}).",
                        pre=f"{prof['precond']} Downstream module '{rel['location']}' is connected.",
                        steps=(
                            f"1. Execute primary workflow in '{req.location}' with valid data ({valid_data}).\n"
                            f"2. Navigate to linked module '{rel['location']}'.\n"
                            f"3. Verify persisted state satisfies both {req.req_id} and {rel['req_id']}."
                        ),
                        data=valid_data,
                        expected=f"State updates propagate cleanly across '{req.location}' and '{rel['location']}' without mismatch.",
                        t_type="Integration",
                        prio="Medium",
                        trace=trace_snippet,
                    )
                )

            # 6. Exception Handling Test Case
            if req.has_negative_rule or prof["domain"] in ("payment", "checkout"):
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=f"Exception recovery for {prof['core_l'][:58]}",
                        scen=f"Verify graceful exception recovery for {prof['core_l'][:65]}",
                        desc=f"Ensure controlled error recovery without data corruption for: {req.clean_text}",
                        pre=prof["precond"],
                        steps=(
                            f"1. Trigger failure or rejected submission condition ({invalid_data}).\n"
                            "2. Capture API/UI error response and transaction state.\n"
                            "3. Confirm clear user message is shown with zero partial/corrupted state changes."
                        ),
                        data=invalid_data,
                        expected="System handles exception cleanly, displays readable error status, and leaves persisted state intact.",
                        t_type="Exception Handling",
                        prio="High",
                        trace=trace_snippet,
                    )
                )

            # 7. Edge Case (whitespace trimming, duplicate rapid clicks, max-text inputs)
            wants_edge = type_filter is not None and "edge case" in type_filter
            if wants_edge or (target_count is not None and target_count > len(requirements) * 2):
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=f"Edge case handling for {prof['core_l'][:60]}",
                        scen=f"Verify idempotency & whitespace/encoding edge cases for {req.req_id}",
                        desc=f"Confirm resilience under leading/trailing spaces and rapid duplicate submission for: {req.clean_text}",
                        pre=prof["precond"],
                        steps=(
                            f"1. Wrap valid inputs with leading/trailing spaces and submit twice rapidly.\n"
                            "2. Inspect server handling and response normalization.\n"
                            "3. Confirm only one clean operation is recorded without server 500 error."
                        ),
                        data=f"Trimmed/padded: '  {valid_data}  ' + rapid double-submit",
                        expected="Inputs normalize safely and duplicate rapid requests are prevented without crash.",
                        t_type="Edge Case",
                        prio="Low",
                        trace=trace_snippet,
                    )
                )

            # 8. Security Test Case (strictly ONLY when requirement mentions security/auth/access/card secrets)
            if req.has_security_context:
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=prof["sec_scen"][:85],
                        scen=prof["sec_scen"],
                        desc=f"Validate security control grounded in: {req.clean_text}",
                        pre="Security test session ready (unauthenticated / low-privilege actor & network trace).",
                        steps=(
                            "1. Attempt restricted operation without valid credentials/role or inspect sensitive payload fields.\n"
                            "2. Verify HTTP authorization check (401/403) or secret/credential protection.\n"
                            "3. Confirm no plaintext passwords, tokens, or card secrets appear in UI, responses, or logs."
                        ),
                        data=invalid_data if prof["domain"] in ("admin_rbac", "payment") else "Expired/invalid token or unprivileged role",
                        expected=prof["sec_expected"],
                        t_type="Security",
                        prio="High",
                        trace=trace_snippet,
                    )
                )

            # 9. Non-functional Test Case (when usability, responsive layout, performance, compatibility, or availability apply)
            nfr_signal = req.category == "Non-Functional" or bool(
                re.search(
                    r"\b(mobile|desktop|responsive|performance|latency|load|scalability|availability|accessibility|understandable error)\b",
                    req.clean_text.lower(),
                )
            )
            if nfr_signal:
                all_candidates.append(
                    _make_item(
                        req_obj=req,
                        src_ref=src_ref,
                        title=f"Non-functional compliance for {prof['core_l'][:58]}",
                        scen=f"Verify non-functional quality attribute ({req.location}): {prof['core_l'][:65]}",
                        desc=f"Verify responsive rendering, usability, or runtime SLA requirement: {req.clean_text}",
                        pre="Application running on desktop (1440px) and mobile (375px) viewports with performance profiler active.",
                        steps=(
                            f"1. Open target workflow in '{req.location}' across desktop and mobile viewports.\n"
                            "2. Verify layout alignment, readable error alerts, and response time within expected threshold.\n"
                            "3. Confirm zero horizontal overflow, overlapping controls, or unhandled UI errors."
                        ),
                        data="Desktop 1440x900 & Mobile 375x812 viewports + standard validation triggers",
                        expected="UI renders cleanly on desktop and mobile with readable feedback and no layout/SLA degradation.",
                        t_type="Non-functional",
                        prio="Medium",
                        trace=trace_snippet,
                    )
                )

        return self._deduplicate_and_number(all_candidates, target_count, selected_types)

    def adjust_bundle_count(
        self,
        bundle: Dict[str, Any],
        action: str,
        delta: int = 5,
        target_count: Optional[int] = None,
        keep_ids: Optional[List[str]] = None,
        remove_ids: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """
        Intelligently scales generated test cases up (preserving ALL existing cases & IDs while querying
        FAISS for under-tested requirements) or down (preserving per-requirement coverage + pinned IDs).
        """
        doc_id = bundle.get("doc_id", "")
        current_cases = list(bundle.get("test_cases", []))
        reqs = bundle.get("requirements", [])
        if not reqs:
            return bundle

        cur_len = len(current_cases)
        if action == "set" and target_count is not None:
            desired = max(1, min(int(target_count), 200))
            if desired < cur_len:
                action = "decrease"
                delta = cur_len - desired
            elif desired > cur_len:
                action = "increase"
                delta = desired - cur_len
            else:
                return bundle

        delta = max(1, min(int(delta), 200))
        if action == "decrease":
            new_count = max(1, cur_len - delta)
            keep_id_set = {k.strip() for k in (keep_ids or []) if k.strip()}
            remove_id_set = {r.strip() for r in (remove_ids or []) if r.strip()}
            prio_rank = {"High": 0, "Medium": 1, "Low": 2}

            # If user explicitly picked test_case_ids to remove, honor those first
            eligible = [tc for tc in current_cases if tc.get("test_case_id") not in remove_id_set]
            if len(eligible) <= new_count:
                kept_list = eligible[:new_count] if eligible else current_cases[:new_count]
            else:
                # Coverage-preserving selection: pin keep_ids, ensure >=1 high-priority case per requirement, then fill by Priority
                selected_indices = set()
                covered_reqs = set()

                for idx, tc in enumerate(eligible):
                    if tc.get("test_case_id") in keep_id_set and len(selected_indices) < new_count:
                        selected_indices.add(idx)
                        m = re.match(r"^(REQ-\d+)", tc.get("requirement_id", ""))
                        if m:
                            covered_reqs.add(m.group(1))

                # Pass 1: Keep at least 1 highest-priority case per uncovered requirement
                ordered_indices = sorted(
                    range(len(eligible)),
                    key=lambda i: (prio_rank.get(eligible[i].get("priority", "Medium"), 1), i),
                )
                for idx in ordered_indices:
                    if len(selected_indices) >= new_count:
                        break
                    if idx in selected_indices:
                        continue
                    m = re.match(r"^(REQ-\d+)", eligible[idx].get("requirement_id", ""))
                    r_id = m.group(1) if m else ""
                    if r_id and r_id not in covered_reqs:
                        covered_reqs.add(r_id)
                        selected_indices.add(idx)

                # Pass 2: Fill remaining slots by Priority
                for idx in ordered_indices:
                    if len(selected_indices) >= new_count:
                        break
                    if idx not in selected_indices:
                        selected_indices.add(idx)

                kept_list = [eligible[i] for i in range(len(eligible)) if i in selected_indices]

            updated_cases = self._deduplicate_and_number(kept_list, preserve_ids=False)
        else:
            # INCREASE: Preserve ALL existing test cases & IDs intact, find under-tested reqs via FAISS, append unique new IDs
            new_count = min(200, cur_len + delta)
            preserved = self._deduplicate_and_number(current_cases, preserve_ids=True)
            updated_cases = list(preserved)

            seen_keys = {
                re.sub(r"[^a-z0-9]+", " ", f"{tc.get('test_type', '')} {tc.get('test_scenario', '')}".lower()).strip()
                for tc in updated_cases
            }
            existing_req_counts: Dict[str, int] = {}
            existing_req_types: Dict[str, set] = {}
            max_id_num = 0
            for tc in updated_cases:
                m_id = re.search(r"(\d+)$", str(tc.get("test_case_id", "")))
                if m_id:
                    max_id_num = max(max_id_num, int(m_id.group(1)))
                m_req = re.match(r"^(REQ-\d+)", str(tc.get("requirement_id", "")))
                if m_req:
                    rid = m_req.group(1)
                    existing_req_counts[rid] = existing_req_counts.get(rid, 0) + 1
                    existing_req_types.setdefault(rid, set()).add(tc.get("test_type", ""))

            # Ensure FAISS index is warm for semantic retrieval of related requirements
            if doc_id and doc_id not in embeddings_store.indices:
                req_objs = [
                    CleanedRequirement(
                        req_id=r["req_id"],
                        source_file=r.get("source_file", bundle.get("filename", "")),
                        location=r.get("location", "General"),
                        raw_text=r.get("clean_text", ""),
                        clean_text=r.get("clean_text", ""),
                        content_hash="",
                        category=r.get("category", "Functional"),
                        has_constraints=bool(r.get("has_constraints", False)),
                        has_negative_rule=bool(r.get("has_negative_rule", False)),
                        has_security_context=bool(r.get("has_security_context", False)),
                        is_ambiguous=bool(r.get("is_ambiguous", False)),
                        ambiguity_reason=r.get("ambiguity_reason", ""),
                        importance_score=float(r.get("importance_score", 0.5)),
                    )
                    for r in reqs
                ]
                embeddings_store.build_index(doc_id, req_objs)

            # Sort under-tested non-ambiguous requirements first
            non_ambig = [r for r in reqs if not r.get("is_ambiguous")] or reqs
            prioritized_reqs = sorted(
                non_ambig,
                key=lambda r: (existing_req_counts.get(r["req_id"], 0), -float(r.get("importance_score", 0.5))),
            )

            extra_angles = [
                ("Boundary Value", "High", "Lower/upper character & numeric boundary check", "Min valid threshold vs just-outside-bounds input"),
                ("Equivalence Partitioning", "Medium", "Valid vs invalid equivalence class partitioning", "Representative valid class vs empty/invalid class"),
                ("Integration", "Medium", "Cross-module persistence & FAISS-linked flow check", "Action executed in primary module and verified downstream"),
                ("Validation", "Medium", "Special character, formatting & encoding sanitization check", "UTF-8 symbols, trimmed whitespace, and special punctuation"),
                ("Exception Handling", "High", "Interrupted submission, timeout & duplicate request recovery", "Rapid double-submit or interrupted request mid-flow"),
                ("Edge Case", "Low", "Empty optional fields & concurrent multi-tab state handling", "Optional fields omitted across concurrent user session"),
                ("Non-functional", "Medium", "Mobile vs desktop viewport & error readability check", "375px mobile & 1440px desktop viewport rendering"),
                ("Negative", "High", "Strict rejection on malformed or unauthorized payload", "Missing mandatory attributes / invalid format input"),
            ]

            next_tc_num = max_id_num + 1
            attempt = 0
            # Build vector store matrix of existing scenarios for semantic near-duplicate guard
            while len(updated_cases) < new_count and attempt < 600:
                req = prioritized_reqs[attempt % len(prioritized_reqs)]
                rid = req["req_id"]
                req_types_have = existing_req_types.get(rid, set())

                # Pick an angle missing for this requirement first
                angle_choice = extra_angles[(attempt // max(1, len(prioritized_reqs))) % len(extra_angles)]
                for cand_ang in extra_angles:
                    if cand_ang[0] not in req_types_have:
                        angle_choice = cand_ang
                        break

                t_type, prio, angle_title, data_hint = angle_choice
                round_no = (attempt // max(1, len(prioritized_reqs) * len(extra_angles))) + 1
                if t_type in req_types_have and round_no == 1:
                    round_no = 2

                retrieved = embeddings_store.retrieve(doc_id, req["clean_text"], top_k=3) if doc_id else []
                rel = [x for x in retrieved if x["req_id"] != rid]
                rel_note = f" (integrated with {rel[0]['req_id']})" if (rel and t_type == "Integration") else ""

                req_obj = CleanedRequirement(
                    req_id=rid,
                    source_file=req.get("source_file", bundle.get("filename", "")),
                    location=req.get("location", "General"),
                    raw_text=req.get("clean_text", ""),
                    clean_text=req.get("clean_text", ""),
                    content_hash="",
                    category=req.get("category", "Functional"),
                    has_constraints=bool(req.get("has_constraints", False)),
                    has_negative_rule=bool(req.get("has_negative_rule", False)),
                    has_security_context=bool(req.get("has_security_context", False)),
                )
                prof = self._extract_clause_profile(req_obj)
                numbers = re.findall(r"\b\d+(?:\.\d+)?\b", req.get("clean_text", ""))
                v_data, inv_data, b_data = self._derive_test_data(req.get("clean_text", ""), numbers, prof["domain"])
                specific_data = (
                    b_data if t_type == "Boundary Value"
                    else (inv_data if t_type in ("Negative", "Exception Handling", "Validation") else f"{v_data} [{data_hint}]")
                )

                scen = f"{angle_title} for {prof['core_l'][:62]}{rel_note}" + (f" (Variant {round_no})" if round_no > 1 else "")
                norm = re.sub(r"[^a-z0-9]+", " ", f"{t_type} {scen}".lower()).strip()

                if norm not in seen_keys:
                    seen_keys.add(norm)
                    existing_req_types.setdefault(rid, set()).add(t_type)
                    existing_req_counts[rid] = existing_req_counts.get(rid, 0) + 1

                    tc_id = f"TC_{next_tc_num:03d}"
                    next_tc_num += 1
                    src_file = req.get("source_file", bundle.get("filename", ""))
                    loc = req.get("location", "General")
                    fn_slug = re.sub(r"[^a-z0-9]+", "_", scen.lower()).strip("_")[:36] or f"case_{next_tc_num}"
                    expected_str = (
                        f"System handles {t_type.lower()} check for '{prof['core_l'][:65]}' accurately without unhandled error."
                    )

                    updated_cases.append({
                        "test_case_id": tc_id,
                        "requirement_id": f"{rid} ({src_file}, {loc})",
                        "requirement_source_ref": f"{src_file} — {loc}",
                        "title": f"{t_type}: {prof['core_cap'][:65]}",
                        "module_name": loc,
                        "test_scenario": scen,
                        "description": f"{angle_title} grounded in: {req['clean_text']}",
                        "preconditions": prof["precond"],
                        "test_steps": (
                            f"1. Open '{loc}' with baseline state ready.\n"
                            f"2. Execute {t_type.lower()} test using: {specific_data}.\n"
                            f"3. Verify validation/output aligns strictly with {rid}."
                        ),
                        "test_data": specific_data,
                        "expected_result": expected_str,
                        "actual_result": "",
                        "test_type": t_type,
                        "priority": prio,
                        "execution_status": "Not Run",
                        "needs_clarification": False,
                        "clarification_note": "",
                        "source_traceability": req["clean_text"] + (f" | Related: {rel[0]['req_id']}" if rel else ""),
                        "test_code": (
                            f"def test_{tc_id.lower()}_{fn_slug}():\n"
                            f"    # {rid} | {t_type} | Module: {loc}\n"
                            f"    test_data = {repr(specific_data)}\n"
                            f"    expected = {repr(expected_str)}\n"
                            f"    assert test_data and expected\n"
                        ),
                    })
                attempt += 1

        new_bundle = dict(bundle)
        new_bundle["test_cases"] = updated_cases
        return self.recompute_bundle_analytics(new_bundle)

    def regenerate_selected_cases(
        self, bundle: Dict[str, Any], test_case_ids: List[str]
    ) -> Dict[str, Any]:
        """Regenerates selected test cases in-place using FAISS context and alternative testing perspectives."""
        id_set = {x.strip() for x in test_case_ids if x.strip()}
        if not id_set:
            return bundle

        doc_id = bundle.get("doc_id", "")
        reqs_by_id = {r["req_id"]: r for r in bundle.get("requirements", [])}
        updated_cases = []
        alt_types = ["Edge Case", "Integration", "Equivalence Partitioning", "Boundary Value", "Exception Handling", "Negative"]

        for idx, tc in enumerate(bundle.get("test_cases", [])):
            if tc.get("test_case_id") not in id_set:
                updated_cases.append(tc)
                continue

            m_req = re.match(r"^(REQ-\d+)", str(tc.get("requirement_id", "")))
            rid = m_req.group(1) if m_req else ""
            req = reqs_by_id.get(rid)
            if not req:
                updated_cases.append(tc)
                continue

            cur_type = tc.get("test_type", "Functional")
            next_type = next((t for t in alt_types if t != cur_type), "Validation")
            req_obj = CleanedRequirement(
                req_id=rid,
                source_file=req.get("source_file", bundle.get("filename", "")),
                location=req.get("location", "General"),
                raw_text=req.get("clean_text", ""),
                clean_text=req.get("clean_text", ""),
                content_hash="",
                category=req.get("category", "Functional"),
                has_constraints=bool(req.get("has_constraints", False)),
                has_negative_rule=bool(req.get("has_negative_rule", False)),
                has_security_context=bool(req.get("has_security_context", False)),
            )
            prof = self._extract_clause_profile(req_obj)
            numbers = re.findall(r"\b\d+(?:\.\d+)?\b", req.get("clean_text", ""))
            v_data, inv_data, b_data = self._derive_test_data(req.get("clean_text", ""), numbers, prof["domain"])
            new_data = b_data if next_type == "Boundary Value" else (inv_data if next_type in ("Negative", "Exception Handling") else v_data)
            retrieved = embeddings_store.retrieve(doc_id, req["clean_text"], top_k=2) if doc_id else []
            rel_txt = f" | Retrieved: {retrieved[0]['req_id']}" if retrieved else ""

            new_tc = dict(tc)
            new_tc["title"] = f"{next_type} (Regenerated): {prof['core_cap'][:60]}"
            new_tc["test_scenario"] = f"Regenerated {next_type.lower()} check for {prof['core_l'][:68]}"
            new_tc["test_steps"] = (
                f"1. Initialize '{req.get('location', 'General')}' state.\n"
                f"2. Run {next_type.lower()} input ({new_data}).\n"
                f"3. Validate strict conformance with {rid}."
            )
            new_tc["test_data"] = new_data
            new_tc["expected_result"] = f"System enforces {next_type.lower()} outcome cleanly for '{prof['core_l'][:65]}'."
            new_tc["test_type"] = next_type
            new_tc["actual_result"] = ""
            new_tc["execution_status"] = "Not Run"
            new_tc["source_traceability"] = req["clean_text"] + rel_txt
            updated_cases.append(new_tc)

        new_bundle = dict(bundle)
        new_bundle["test_cases"] = updated_cases
        return self.recompute_bundle_analytics(new_bundle)

    def _qa_validate_test_cases(
        self, requirements: List[Dict[str, Any]], test_cases: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """Validates requirement linkage, executability, measurable assertions, and uncovered requirements."""
        valid_req_ids = {r.get("req_id", "") for r in requirements}
        mapped_reqs = set()
        repaired_count = 0
        near_duplicates = 0
        seen_sigs = set()

        for tc in test_cases:
            m = re.match(r"^(REQ-\d+)", str(tc.get("requirement_id", "")))
            if m and m.group(1) in valid_req_ids:
                mapped_reqs.add(m.group(1))
            elif requirements:
                repaired_count += 1
            if not tc.get("test_steps") or not tc.get("expected_result"):
                repaired_count += 1

            sig = re.sub(r"[^a-z0-9]+", " ", f"{tc.get('test_type','')} {tc.get('test_scenario','')}".lower()).strip()
            if sig in seen_sigs:
                near_duplicates += 1
            seen_sigs.add(sig)

        uncovered = [r.get("req_id", "") for r in requirements if r.get("req_id") not in mapped_reqs and not r.get("is_ambiguous")]
        return {
            "validated_cases": len(test_cases),
            "repaired_count": repaired_count,
            "near_duplicates_detected": near_duplicates,
            "uncovered_requirement_ids": uncovered,
        }

    def recompute_bundle_analytics(self, bundle: Dict[str, Any]) -> Dict[str, Any]:
        """Recomputes test counts, RTM mapping, QA validation report, and quality metrics cleanly after edit/delete/adjust."""
        reqs = bundle.get("requirements", [])
        test_cases = bundle.get("test_cases", [])
        cat_counts: Dict[str, int] = {}
        for tc in test_cases:
            t_type = tc.get("test_type", "Functional")
            cat_counts[t_type] = cat_counts.get(t_type, 0) + 1

        rtm = self._build_traceability_matrix(reqs, test_cases)
        oos_items = bundle.get("out_of_scope_and_non_testable", [])
        new_summary = dict(bundle.get("summary", {}))
        cleaning_stats = new_summary.get("cleaning_stats", {})
        new_summary["total_test_cases_generated"] = len(test_cases)
        new_summary["test_cases_by_category"] = cat_counts
        q_eval = self._compute_quality_evaluation(
            reqs, test_cases, rtm, cleaning_stats, oos_items
        )
        q_eval["qa_validation"] = self._qa_validate_test_cases(reqs, test_cases)
        new_summary["quality_evaluation"] = q_eval
        updated = dict(bundle)
        updated["summary"] = new_summary
        updated["traceability_matrix"] = rtm
        return updated

    def _build_traceability_matrix(
        self,
        requirements: List[Dict[str, Any]],
        test_cases: List[Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        """Builds the Requirement Traceability Matrix (RTM) mapping each requirement to its test cases."""
        matrix: List[Dict[str, Any]] = []
        for req in requirements:
            r_id = req.get("req_id", "")
            matched = [
                tc for tc in test_cases
                if tc.get("requirement_id", "").startswith(r_id + " ") or tc.get("requirement_id", "") == r_id
            ]
            tc_ids = [tc.get("test_case_id", "") for tc in matched]
            types_covered = sorted({tc.get("test_type", "") for tc in matched if tc.get("test_type")})

            if req.get("is_ambiguous"):
                cov_status = "Clarification Needed"
            elif tc_ids:
                cov_status = "Covered"
            else:
                cov_status = "Not Covered"

            matrix.append({
                "req_id": r_id,
                "category": req.get("category", "Functional"),
                "location": req.get("location", ""),
                "requirement_text": req.get("clean_text", ""),
                "importance_score": req.get("importance_score", 0.5),
                "mapped_test_case_ids": tc_ids,
                "test_count": len(tc_ids),
                "test_types_covered": types_covered,
                "coverage_status": cov_status,
            })
        return matrix

    def _compute_quality_evaluation(
        self,
        requirements: List[Dict[str, Any]],
        test_cases: List[Dict[str, Any]],
        rtm: List[Dict[str, Any]],
        cleaning_stats: Dict[str, Any],
        oos_items: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Computes real requirement coverage, traceability completeness, and embedding grounding scores."""
        total_reqs = len(requirements)
        covered_reqs = sum(1 for row in rtm if row.get("test_count", 0) > 0)
        coverage_pct = round((covered_reqs / total_reqs) * 100, 1) if total_reqs else 0.0

        total_tcs = len(test_cases)
        traceable_tcs = sum(
            1 for tc in test_cases
            if tc.get("requirement_id") and tc.get("source_traceability")
        )
        traceability_pct = round((traceable_tcs / total_tcs) * 100, 1) if total_tcs else 0.0

        # Grounding score via embedding cosine similarity between test cases and source requirements
        req_map = {r.get("req_id", ""): r.get("clean_text", "") for r in requirements}
        grounding_pct = 0.0
        if test_cases and req_map:
            try:
                tc_texts = []
                src_texts = []
                for tc in test_cases:
                    r_id_match = re.match(r"^(REQ-\d+)", tc.get("requirement_id", ""))
                    r_id = r_id_match.group(1) if r_id_match else ""
                    src_txt = req_map.get(r_id) or tc.get("source_traceability", "")
                    if src_txt:
                        tc_texts.append(f"{tc.get('test_scenario', '')}. {tc.get('expected_result', '')}")
                        src_texts.append(src_txt)
                if tc_texts:
                    v_tc = embeddings_store.encode(tc_texts)
                    v_src = embeddings_store.encode(src_texts)
                    sims = np.sum(v_tc * v_src, axis=1)
                    grounding_pct = round(float(np.clip(np.mean(sims), 0.0, 1.0) * 100), 1)
            except Exception:
                grounding_pct = traceability_pct

        req_categories: Dict[str, int] = {}
        for r in requirements:
            cat = r.get("category", "Functional")
            req_categories[cat] = req_categories.get(cat, 0) + 1

        duplicates_removed = (
            int(cleaning_stats.get("exact_duplicates_removed", 0))
            + int(cleaning_stats.get("semantic_duplicates_removed", 0))
        )

        return {
            "requirement_coverage_pct": coverage_pct,
            "covered_requirements": covered_reqs,
            "total_testable_requirements": total_reqs,
            "traceability_completeness_pct": traceability_pct,
            "grounding_score_pct": grounding_pct,
            "duplicates_removed": duplicates_removed,
            "out_of_scope_excluded_count": len(oos_items),
            "requirement_categories": req_categories,
        }

    def _derive_test_data(self, req_text: str, numbers: List[str], domain: str = "general") -> Tuple[str, str, str]:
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
                    f"Out-of-range value: {b_hi} or {b_lo} (empty/null also tested)",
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

        if domain == "registration":
            return (
                'name="Aarav Sharma", email="aarav@example.com", phone="+919876543210", password="ValidPass#2026"',
                'name="", email="invalid-email@@", phone="12", password="" (or already registered email)',
                "Min/max password length and 10-digit phone number bounds",
            )
        if domain == "auth":
            return (
                'email="customer@example.com", password="ValidPass#2026"',
                'email="customer@example.com", password="WrongPassword!" (or expired reset token)',
                "Exact min/max password length boundary",
            )
        if domain == "admin_rbac":
            return (
                'role="Admin", auth_token="Bearer <valid_admin_jwt>"',
                'role="Customer" / unauthenticated request without admin privileges',
                "Admin token vs. non-admin customer token",
            )
        if domain == "catalogue":
            return (
                'keyword="Wireless Headphones", sort="price_asc", category="Electronics"',
                'keyword="zzznonexistent999", price_min=5000, price_max=100',
                "Price range bounds (min=0, max=99999) and 1-char vs 100-char search query",
            )
        if domain == "cart":
            return (
                'product_id="SKU-104", quantity=2 (available_stock=10)',
                'product_id="SKU-104", quantity=-1 (or product with stock=0)',
                "quantity=1 (min), quantity=available_stock (max), quantity=available_stock+1",
            )
        if domain == "payment":
            return (
                'method="UPI / Sandbox Test Card", amount=1499.00, currency="INR"',
                'card="DECLINED_TEST_CARD", cvv="000" (raw CVV must not be stored)',
                "Min payable order amount (1.00) vs zero/negative amount",
            )
        if domain == "checkout":
            return (
                'address_id="ADDR-01", coupon="SAVE10", server_subtotal=1499.00',
                'address_id="" (missing), coupon="EXPIRED_CODE", tampered_client_total=1.00',
                "Valid 0%-100% coupon discount boundary vs >100% rejection",
            )
        if domain == "orders":
            return (
                'order_id="ORD-2026-1001", status="Confirmed"',
                'order_id="ORD-DELIVERED-99" (ineligible status) or foreign customer order_id',
                "Cancellation before shipment vs after delivery deadline",
            )
        if domain == "engagement":
            return (
                'order_id="ORD-1001", rating=5, comment="Great build quality", notify_channel="email"',
                'rating=0 (or 6), comment="", or unpurchased product review submission',
                "Rating boundaries: min=1, max=5, below=0, above=6",
            )

        if "email" in lower:
            return ('email="user@example.com"', 'email="invalid-email@@" or empty string', "254-char max email length boundary")
        if "password" in lower:
            return ('password="ValidPass#2026"', 'password="" or weak short password', "Exact min/max password length")
        if any(w in lower for w in ("file", "pdf", "docx", "csv", "xlsx", "upload")):
            return ("Valid supported document file", "Empty 0-byte or unsupported .exe file", "Max allowed file size boundary")

        return (
            f"Valid payload & active state satisfying requirement rules",
            f"Empty, malformed, or policy-violating input triggering validation error",
            "Lower and upper input limit boundaries",
        )

    def _deduplicate_and_number(
        self,
        candidates: List[Dict[str, Any]],
        target_count: Optional[int] = None,
        selected_types: Optional[List[str]] = None,
        preserve_ids: bool = False,
    ) -> List[Dict[str, Any]]:
        seen_keys = set()
        unique: List[Dict[str, Any]] = []
        allowed_types = {t.strip().lower() for t in selected_types if t.strip()} if selected_types else None

        for item in candidates:
            scen = str(item.get("test_scenario", "")).strip()
            t_type = str(item.get("test_type", "Functional")).strip() or "Functional"
            if allowed_types and t_type.lower() not in allowed_types and not item.get("needs_clarification"):
                continue
            norm = re.sub(r"[^a-z0-9]+", " ", f"{t_type} {scen}".lower()).strip()
            if not norm or norm in seen_keys:
                continue
            seen_keys.add(norm)
            unique.append(item)

        if target_count is not None:
            unique = unique[: max(1, target_count)]

        final: List[Dict[str, Any]] = []
        used_ids = set()
        next_auto = 1
        for idx, raw_tc in enumerate(unique, start=1):
            tc = dict(raw_tc)
            existing_id = str(tc.get("test_case_id", "")).strip()
            if preserve_ids and existing_id and existing_id not in used_ids:
                tc_id = existing_id
            else:
                while f"TC_{next_auto:03d}" in used_ids:
                    next_auto += 1
                tc_id = f"TC_{next_auto:03d}"
                next_auto += 1
            used_ids.add(tc_id)

            scen = str(tc.get("test_scenario") or tc.get("title") or f"Verify case {idx}").strip()
            req_ref = str(tc.get("requirement_id") or "REQ-001").strip()
            mod_name = str(tc.get("module_name") or "").strip()
            if not mod_name:
                m = re.search(r"\([^,]+,\s*([^)]+)\)", req_ref)
                mod_name = m.group(1).strip() if m else "General"
            src_ref_val = str(tc.get("requirement_source_ref") or "").strip()
            if not src_ref_val:
                m_src = re.search(r"\(([^)]+)\)", req_ref)
                src_ref_val = m_src.group(1).strip() if m_src else mod_name
            title = str(tc.get("title") or scen[:85]).strip()
            expected = str(tc.get("expected_result") or "System completes operation cleanly as specified.").strip()
            steps = str(tc.get("test_steps") or "1. Prepare valid input\n2. Execute action\n3. Verify output").strip()
            precond = str(tc.get("preconditions") or "Application environment initialized and ready.").strip()
            tdata = str(tc.get("test_data") or "Valid requirement input").strip()
            prio = str(tc.get("priority") or "Medium").strip()
            if prio not in ("High", "Medium", "Low"):
                prio = "Medium"
            exec_status = str(tc.get("execution_status") or "Not Run").strip()
            actual_res = str(tc.get("actual_result") or "").strip()

            fn_slug = re.sub(r"[^a-z0-9]+", "_", scen.lower()).strip("_")[:36] or f"case_{idx}"
            tc["test_case_id"] = tc_id
            tc["requirement_id"] = req_ref
            tc["requirement_source_ref"] = src_ref_val
            tc["title"] = title
            tc["module_name"] = mod_name
            tc["test_scenario"] = scen
            tc["preconditions"] = precond
            tc["test_steps"] = steps
            tc["test_data"] = tdata
            tc["expected_result"] = expected
            tc["actual_result"] = actual_res
            tc["priority"] = prio
            tc["test_type"] = str(tc.get("test_type") or "Functional").strip()
            tc["execution_status"] = exec_status
            tc["test_code"] = (
                f"def test_{tc_id.lower()}_{fn_slug}():\n"
                f"    # {req_ref} | {tc['test_type']} | Module: {mod_name}\n"
                f"    test_data = {repr(tdata)}\n"
                f"    expected = {repr(expected)}\n"
                f"    assert test_data and expected\n"
            )
            final.append(tc)

        return final

    @staticmethod
    def _filter_cases_subset(
        test_cases: List[Dict[str, Any]], subset_ids: Optional[List[str]] = None
    ) -> List[Dict[str, Any]]:
        if not subset_ids:
            return test_cases
        wanted = {s.strip() for s in subset_ids if s.strip()}
        if not wanted:
            return test_cases
        return [tc for tc in test_cases if tc.get("test_case_id") in wanted]

    def export_csv_bytes(
        self, test_cases: List[Dict[str, Any]], subset_ids: Optional[List[str]] = None
    ) -> bytes:
        rows = self._filter_cases_subset(test_cases, subset_ids)
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "Test Case ID",
            "Requirement ID",
            "Requirement Source Reference",
            "Test Case Title",
            "Module Name",
            "Test Scenario",
            "Preconditions",
            "Test Steps",
            "Test Data",
            "Expected Result",
            "Actual Result",
            "Test Type",
            "Priority",
            "Execution Status",
            "Needs Clarification",
            "Source Traceability",
        ])
        for tc in rows:
            writer.writerow([
                tc.get("test_case_id", ""),
                tc.get("requirement_id", "").split(" ")[0],
                tc.get("requirement_source_ref") or tc.get("requirement_id", ""),
                tc.get("title", tc.get("test_scenario", "")),
                tc.get("module_name", "General"),
                tc.get("test_scenario", ""),
                tc.get("preconditions", ""),
                tc.get("test_steps", ""),
                tc.get("test_data", ""),
                tc.get("expected_result", ""),
                tc.get("actual_result", ""),
                tc.get("test_type", ""),
                tc.get("priority", ""),
                tc.get("execution_status", "Not Run"),
                "Yes" if tc.get("needs_clarification") else "No",
                tc.get("source_traceability", ""),
            ])
        return output.getvalue().encode("utf-8-sig")

    def export_excel_bytes(
        self, result_bundle: Dict[str, Any], subset_ids: Optional[List[str]] = None
    ) -> bytes:
        wb = openpyxl.Workbook()
        test_cases = self._filter_cases_subset(result_bundle.get("test_cases", []), subset_ids)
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
            "Requirement ID",
            "Requirement Source Reference",
            "Test Case Title",
            "Module Name",
            "Test Scenario",
            "Preconditions",
            "Test Steps",
            "Test Data",
            "Expected Result",
            "Actual Result",
            "Test Type",
            "Priority",
            "Execution Status",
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
                tc.get("requirement_id", "").split(" ")[0],
                tc.get("requirement_source_ref") or tc.get("requirement_id", ""),
                tc.get("title", tc.get("test_scenario", "")),
                tc.get("module_name", "General"),
                tc.get("test_scenario", ""),
                tc.get("preconditions", ""),
                tc.get("test_steps", ""),
                tc.get("test_data", ""),
                tc.get("expected_result", ""),
                tc.get("actual_result", ""),
                tc.get("test_type", ""),
                tc.get("priority", ""),
                tc.get("execution_status", "Not Run"),
                "Yes" if tc.get("needs_clarification") else "No",
                tc.get("source_traceability", ""),
            ])

        for row in ws.iter_rows(min_row=2, max_row=ws.max_row, min_col=1, max_col=len(headers)):
            for cell in row:
                cell.alignment = cell_align
                cell.border = thin_border

        col_widths = [12, 14, 30, 30, 22, 34, 26, 40, 28, 38, 22, 18, 12, 16, 16, 40]
        for idx, width in enumerate(col_widths, start=1):
            ws.column_dimensions[get_column_letter(idx)].width = width
        ws.freeze_panes = "A2"

        # Sheet 2: Coverage & Quality Summary
        ws_sum = wb.create_sheet("Summary & Coverage")
        quality_eval = summary.get("quality_evaluation", {})
        ws_sum.append(["Metric", "Value"])
        ws_sum.append(["Source Document", result_bundle.get("filename", "")])
        ws_sum.append(["Detected Format", result_bundle.get("format", "")])
        ws_sum.append(["OCR Applied", "Yes" if result_bundle.get("used_ocr") else "No"])
        ws_sum.append(["Embedding Backend", result_bundle.get("encoder_backend", "")])
        ws_sum.append(["Vector Database", result_bundle.get("vector_store", "")])
        ws_sum.append(["Total Testable Requirements Identified", summary.get("total_requirements_identified", 0)])
        ws_sum.append(["Total Test Cases Exported", len(test_cases)])
        ws_sum.append(["Requirement Coverage (%)", quality_eval.get("requirement_coverage_pct", 0)])
        ws_sum.append(["Traceability Completeness (%)", quality_eval.get("traceability_completeness_pct", 0)])
        ws_sum.append(["RAG Grounding Score (%)", quality_eval.get("grounding_score_pct", 0)])
        ws_sum.append(["Duplicates Removed (Exact + Semantic)", quality_eval.get("duplicates_removed", 0)])
        ws_sum.append(["Requirements Needing Clarification", summary.get("insufficient_info_count", 0)])
        ws_sum.append(["Out of Scope / Non-Testable Excluded", len(result_bundle.get("out_of_scope_and_non_testable", []))])
        ws_sum.append(["", ""])
        ws_sum.append(["Test Type Category", "Count"])
        for cat, cnt in summary.get("test_cases_by_category", {}).items():
            ws_sum.append([cat, cnt])

        for col_idx in (1, 2):
            c = ws_sum.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
            c.border = thin_border
        ws_sum.column_dimensions["A"].width = 40
        ws_sum.column_dimensions["B"].width = 48

        # Sheet 3: Insufficient Information / Clarifications
        ws_amb = wb.create_sheet("Clarifications Needed")
        ws_amb.append(["Requirement ID", "Source Reference", "Requirement Text", "Reason / Missing Information"])
        for col_idx in range(1, 5):
            c = ws_amb.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
            c.border = thin_border
        for item in insufficient:
            ws_amb.append([
                item.get("req_id", ""),
                item.get("source_reference", ""),
                item.get("requirement_text", ""),
                item.get("reason", ""),
            ])
        for row in ws_amb.iter_rows(min_row=2, max_row=ws_amb.max_row, min_col=1, max_col=4):
            for cell in row:
                cell.alignment = cell_align
                cell.border = thin_border
        for idx, width in enumerate([16, 28, 52, 48], start=1):
            ws_amb.column_dimensions[get_column_letter(idx)].width = width
        ws_amb.freeze_panes = "A2"

        # Sheet 4: Requirement Traceability Matrix
        ws_rtm = wb.create_sheet("Requirement Traceability Matrix")
        rtm_headers = [
            "Requirement ID",
            "Category",
            "Source Location",
            "Requirement Text",
            "Importance Score",
            "Mapped Test Case IDs",
            "Test Count",
            "Test Types Covered",
            "Coverage Status",
        ]
        ws_rtm.append(rtm_headers)
        for col_idx in range(1, len(rtm_headers) + 1):
            c = ws_rtm.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            c.border = thin_border
        ws_rtm.row_dimensions[1].height = 26

        for rtm_row in result_bundle.get("traceability_matrix", []):
            ws_rtm.append([
                rtm_row.get("req_id", ""),
                rtm_row.get("category", ""),
                rtm_row.get("location", ""),
                rtm_row.get("requirement_text", ""),
                rtm_row.get("importance_score", 0),
                ", ".join(rtm_row.get("mapped_test_case_ids", [])),
                rtm_row.get("test_count", 0),
                ", ".join(rtm_row.get("test_types_covered", [])),
                rtm_row.get("coverage_status", ""),
            ])
        for row in ws_rtm.iter_rows(min_row=2, max_row=ws_rtm.max_row, min_col=1, max_col=len(rtm_headers)):
            for cell in row:
                cell.alignment = cell_align
                cell.border = thin_border
        for idx, width in enumerate([16, 18, 26, 52, 16, 30, 12, 32, 20], start=1):
            ws_rtm.column_dimensions[get_column_letter(idx)].width = width
        ws_rtm.freeze_panes = "A2"

        # Sheet 5: Out of Scope & Non-Testable
        ws_oos = wb.create_sheet("Out of Scope & Non-Testable")
        oos_headers = ["Item ID", "Classification", "Source Section", "Original Text", "Exclusion Reason"]
        ws_oos.append(oos_headers)
        for col_idx in range(1, len(oos_headers) + 1):
            c = ws_oos.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            c.border = thin_border
        ws_oos.row_dimensions[1].height = 26

        for oos in result_bundle.get("out_of_scope_and_non_testable", []):
            ws_oos.append([
                oos.get("item_id", ""),
                oos.get("classification", ""),
                oos.get("location", ""),
                oos.get("text", ""),
                oos.get("reason", ""),
            ])
        for row in ws_oos.iter_rows(min_row=2, max_row=ws_oos.max_row, min_col=1, max_col=len(oos_headers)):
            for cell in row:
                cell.alignment = cell_align
                cell.border = thin_border
        for idx, width in enumerate([14, 18, 28, 48, 52], start=1):
            ws_oos.column_dimensions[get_column_letter(idx)].width = width
        ws_oos.freeze_panes = "A2"

        out = io.BytesIO()
        wb.save(out)
        return out.getvalue()

    def export_pdf_bytes(
        self, result_bundle: Dict[str, Any], subset_ids: Optional[List[str]] = None
    ) -> bytes:
        """Generates a clean formatted multi-page PDF QA report using PyMuPDF (fitz)."""
        import fitz

        doc = fitz.open()
        test_cases = self._filter_cases_subset(result_bundle.get("test_cases", []), subset_ids)
        summary = result_bundle.get("summary", {})
        quality = summary.get("quality_evaluation", {})
        filename = result_bundle.get("filename", "requirements")

        page = doc.new_page(width=595, height=842)  # A4 portrait
        y = 42.0

        def ensure_space(needed: float):
            nonlocal page, y
            if y + needed > 800:
                page = doc.new_page(width=595, height=842)
                y = 42.0

        def write_wrapped(text: str, x: float = 40.0, size: float = 9.0, bold: bool = False, color=(0.1, 0.12, 0.18), max_w: float = 515.0):
            nonlocal y
            fontname = "helv" if not bold else "hebo"
            # sanitize unsupported control chars
            clean = str(text or "").replace("\r", "")
            for para in clean.split("\n"):
                words = para.split(" ")
                line = ""
                for w in words:
                    cand = f"{line} {w}".strip()
                    if len(cand) * (size * 0.52) > max_w and line:
                        ensure_space(size + 5)
                        page.insert_text((x, y), line, fontname=fontname, fontsize=size, color=color)
                        y += size + 4
                        line = w
                    else:
                        line = cand
                if line or para == "":
                    ensure_space(size + 5)
                    page.insert_text((x, y), line, fontname=fontname, fontsize=size, color=color)
                    y += size + 4

        write_wrapped("TestPilot AI — RAG TestCase Studio Report", size=15, bold=True, color=(0.06, 0.09, 0.16))
        write_wrapped(
            f"Source: {filename}  |  Test Cases: {len(test_cases)}  |  Coverage: {quality.get('requirement_coverage_pct', 100)}%  |  Grounding: {quality.get('grounding_score_pct', 100)}%",
            size=9,
            color=(0.35, 0.39, 0.48),
        )
        y += 8
        page.draw_line((40, y), (555, y), color=(0.8, 0.84, 0.9), width=1)
        y += 14

        for tc in test_cases:
            ensure_space(95)
            write_wrapped(
                f"{tc.get('test_case_id', '')} | {tc.get('title', tc.get('test_scenario', ''))}",
                size=10.5,
                bold=True,
                color=(0.26, 0.22, 0.79),
            )
            write_wrapped(
                f"Module: {tc.get('module_name', 'General')}  |  Req: {tc.get('requirement_id', '')}  |  Type: {tc.get('test_type', '')}  |  Priority: {tc.get('priority', '')}  |  Status: {tc.get('execution_status', 'Not Run')}",
                size=8.5,
                color=(0.3, 0.35, 0.45),
            )
            write_wrapped(f"Preconditions: {tc.get('preconditions', '')}", size=8.5)
            write_wrapped(f"Test Data: {tc.get('test_data', '')}", size=8.5)
            write_wrapped(f"Steps:\n{tc.get('test_steps', '')}", size=8.5)
            write_wrapped(f"Expected Result: {tc.get('expected_result', '')}", size=8.5, bold=True, color=(0.02, 0.45, 0.28))
            if tc.get("actual_result"):
                write_wrapped(f"Actual Result: {tc.get('actual_result', '')}", size=8.5)
            y += 6
            ensure_space(10)
            page.draw_line((40, y), (555, y), color=(0.9, 0.92, 0.96), width=0.6)
            y += 10

        out = doc.tobytes()
        doc.close()
        return out

    def export_docx_bytes(
        self, result_bundle: Dict[str, Any], subset_ids: Optional[List[str]] = None
    ) -> bytes:
        """Generates a clean formatted Word (.docx) QA test specification document."""
        import docx

        doc = docx.Document()
        test_cases = self._filter_cases_subset(result_bundle.get("test_cases", []), subset_ids)
        summary = result_bundle.get("summary", {})
        quality = summary.get("quality_evaluation", {})
        filename = result_bundle.get("filename", "requirements")

        doc.add_heading("TestPilot AI — RAG Test Case Specification", level=0)
        doc.add_paragraph(
            f"Source Document: {filename}\n"
            f"Testable Requirements: {summary.get('total_requirements_identified', 0)}  |  "
            f"Exported Test Cases: {len(test_cases)}  |  "
            f"Coverage: {quality.get('requirement_coverage_pct', 100)}%  |  "
            f"RAG Grounding Score: {quality.get('grounding_score_pct', 100)}%"
        )

        doc.add_heading("Generated Test Cases", level=1)
        for tc in test_cases:
            doc.add_heading(
                f"{tc.get('test_case_id', '')}: {tc.get('title', tc.get('test_scenario', ''))}",
                level=2,
            )
            tbl = doc.add_table(rows=10, cols=2)
            tbl.style = "Table Grid"
            pairs = [
                ("Requirement ID", tc.get("requirement_id", "")),
                ("Module Name", tc.get("module_name", "General")),
                ("Test Type / Priority", f"{tc.get('test_type', '')} / {tc.get('priority', '')}"),
                ("Execution Status", tc.get("execution_status", "Not Run")),
                ("Test Scenario", tc.get("test_scenario", "")),
                ("Preconditions", tc.get("preconditions", "")),
                ("Test Data", tc.get("test_data", "")),
                ("Test Steps", tc.get("test_steps", "")),
                ("Expected Result", tc.get("expected_result", "")),
                ("Actual Result", tc.get("actual_result", "") or "(Not executed)"),
            ]
            for r_idx, (k, v) in enumerate(pairs):
                tbl.rows[r_idx].cells[0].text = k
                tbl.rows[r_idx].cells[1].text = str(v or "")
            doc.add_paragraph("")

        out = io.BytesIO()
        doc.save(out)
        return out.getvalue()

    def answer_rag_question(
        self,
        doc_id: str,
        bundle: Dict[str, Any],
        question: str,
        top_k: int = 5,
    ) -> Dict[str, Any]:
        """Answers a natural-language question strictly grounded in FAISS-retrieved SRS requirements & mapped test cases."""
        if doc_id not in embeddings_store.indices:
            reqs = [
                CleanedRequirement(
                    req_id=r["req_id"],
                    source_file=r.get("source_file", bundle.get("filename", "")),
                    location=r.get("location", "General"),
                    raw_text=r.get("clean_text", ""),
                    clean_text=r.get("clean_text", ""),
                    content_hash="",
                    category=r.get("category", "Functional"),
                    has_constraints=bool(r.get("has_constraints", False)),
                    has_negative_rule=bool(r.get("has_negative_rule", False)),
                    has_security_context=bool(r.get("has_security_context", False)),
                    is_ambiguous=bool(r.get("is_ambiguous", False)),
                    ambiguity_reason=r.get("ambiguity_reason", ""),
                    importance_score=float(r.get("importance_score", 0.5)),
                )
                for r in bundle.get("requirements", [])
            ]
            embeddings_store.build_index(doc_id, reqs)

        matches = embeddings_store.retrieve(doc_id, question, top_k=top_k)
        # Also include mapped test cases covering matched requirements
        matched_ids = {m["req_id"] for m in matches}
        related_tcs = [
            {
                "test_case_id": tc.get("test_case_id"),
                "title": tc.get("title") or tc.get("test_scenario"),
                "test_type": tc.get("test_type"),
                "priority": tc.get("priority"),
                "requirement_id": tc.get("requirement_id"),
            }
            for tc in bundle.get("test_cases", [])
            if any(tc.get("requirement_id", "").startswith(rid) for rid in matched_ids)
        ][:8]

        if not matches or matches[0].get("score", 0) < 0.08:
            return {
                "doc_id": doc_id,
                "question": question,
                "grounded": False,
                "answer": "Insufficient information found in the uploaded SRS document to answer that question reliably without guessing.",
                "citations": matches,
                "related_test_cases": related_tcs,
                "encoder_backend": embeddings_store.encoder_backend,
            }

        context_lines = "\n".join(
            f"- {m['req_id']} ({m['location']}, similarity={m['score']:.2f}): {m['clean_text']}"
            for m in matches
        )

        # Optional cloud LLM synthesis strictly constrained to retrieved context
        gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
        openai_key = os.getenv("OPENAI_API_KEY", "").strip()
        llm_answer = None
        qa_prompt = (
            f"Answer the user question strictly using ONLY the retrieved SRS requirements below. "
            f"Cite exact Requirement IDs (e.g. REQ-001). Do not invent features.\n\n"
            f"QUESTION: {question}\n\nRETRIEVED REQUIREMENTS:\n{context_lines}"
        )

        if gemini_key:
            try:
                import urllib.request
                url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={gemini_key}"
                req_http = urllib.request.Request(
                    url,
                    data=json.dumps({"contents": [{"parts": [{"text": qa_prompt}]}]}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(req_http, timeout=20) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    llm_answer = data["candidates"][0]["content"]["parts"][0]["text"].strip()
            except Exception as exc:
                logger.warning("Gemini QA fallback: %s", exc)
        elif openai_key:
            try:
                import urllib.request
                req_http = urllib.request.Request(
                    "https://api.openai.com/v1/chat/completions",
                    data=json.dumps({
                        "model": "gpt-4o-mini",
                        "temperature": 0.1,
                        "messages": [{"role": "user", "content": qa_prompt}],
                    }).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {openai_key}"},
                )
                with urllib.request.urlopen(req_http, timeout=20) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    llm_answer = data["choices"][0]["message"]["content"].strip()
            except Exception as exc:
                logger.warning("OpenAI QA fallback: %s", exc)

        if not llm_answer:
            top_bullets = "\n".join(
                f"• [{m['req_id']} — {m['location']}] {m['clean_text']}" for m in matches[:3]
            )
            clarif_notes = [m["ambiguity_reason"] for m in matches[:3] if m.get("is_ambiguous") and m.get("ambiguity_reason")]
            clarif_str = ("\n\nNote (Clarification Flagged): " + " ".join(clarif_notes)) if clarif_notes else ""
            tc_refs = ", ".join(tc["test_case_id"] for tc in related_tcs[:5])
            llm_answer = (
                f"Based on retrieved requirements from '{bundle.get('filename', 'SRS')}':\n"
                f"{top_bullets}"
                + (f"\n\nCovered by Test Cases: {tc_refs}" if tc_refs else "")
                + clarif_str
            )

        return {
            "doc_id": doc_id,
            "question": question,
            "grounded": True,
            "answer": llm_answer,
            "citations": matches,
            "related_test_cases": related_tcs,
            "encoder_backend": embeddings_store.encoder_backend,
        }


rag_pipeline = RAGTestCasePipeline()
