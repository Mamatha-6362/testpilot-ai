import os
import shutil
import tempfile
import zipfile
import io
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from backend.app.config import settings, PROJECTS_DIR
from backend.app.rag_engine import rag_engine, RAGChunk
from backend.app.patch_service import patch_service
from backend.app.test_runner import test_runner
from backend.app.main import app
from backend.app.sample_project import create_sample_project, DEMO_PROJECT_ID

client = TestClient(app)

def test_rag_chunk_metadata_and_cleaning():
    with tempfile.TemporaryDirectory() as tmp_dir:
        root = Path(tmp_dir)
        code_file = root / "calculator.py"
        code_file.write_text(
            "def add(a, b):\n    return a + b\n\ndef subtract(a, b):\n    return a - b\n",
            encoding="utf-8"
        )
        
        # Test scanning
        files = rag_engine.scan_files(root)
        assert len(files) == 1
        assert files[0].name == "calculator.py"
        
        # Test clean & index
        chunks, logs = rag_engine.clean_and_index("test_proj_1", root)
        assert len(chunks) >= 2
        for c in chunks:
            assert c.file_path == "calculator.py"
            assert c.start_line > 0
            assert c.end_line >= c.start_line
            assert len(c.content.strip()) > 0
            assert not c.is_filtered

        # Test duplicate filtering
        duplicate_chunk = RAGChunk("calculator.py", 1, 2, "def add(a, b):\n    return a + b")
        # Same hash
        retrieved = rag_engine.retrieve("test_proj_1", "add numbers", top_k=2)
        assert len(retrieved) > 0
        assert "add" in retrieved[0]["content"]

def test_zip_path_safety_and_file_validation():
    # 1. Path safety check
    with tempfile.TemporaryDirectory() as tmp_dir:
        root = Path(tmp_dir)
        safe_path = root / "store" / "cart.py"
        unsafe_path = root / ".." / "escaped.py"
        
        assert rag_engine.is_safe_path(root, safe_path) is True
        assert rag_engine.is_safe_path(root, unsafe_path) is False

    # 2. File extension validation
    assert ".py" in settings.supported_extensions
    assert ".exe" not in settings.supported_extensions
    assert ".dll" not in settings.supported_extensions

def test_patch_path_safety_and_unified_diff():
    with tempfile.TemporaryDirectory() as tmp_dir:
        root = Path(tmp_dir)
        test_file = root / "module.py"
        test_file.write_text("x = 10\n", encoding="utf-8")

        # Test traversal rejection
        is_valid, msg, _ = patch_service.validate_target_path(root, "../outside.py")
        assert is_valid is False
        assert "forbidden" in msg or "outside" in msg

        # Test absolute path rejection
        is_valid, msg, _ = patch_service.validate_target_path(root, "/etc/passwd")
        assert is_valid is False

        # Test valid path
        is_valid, msg, target = patch_service.validate_target_path(root, "module.py")
        assert is_valid is True
        assert target == test_file

        # Test unified diff generation
        diff = patch_service.generate_unified_diff("module.py", "x = 10\n", "x = 20\n")
        assert "-x = 10" in diff
        assert "+x = 20" in diff

def test_pytest_output_parser():
    mock_stdout = """
============================= test session starts =============================
tests/test_sample.py::test_passed_case PASSED                            [ 50%]
tests/test_sample.py::test_discount_for_invalid_percentage FAILED        [100%]

=================================== FAILURES ===================================
___________________ test_discount_for_invalid_percentage ___________________
tests/test_sample.py:18: in test_discount_for_invalid_percentage
    with pytest.raises(ValueError):
E   Failed: DID NOT RAISE <class 'ValueError'>
=========================== short test summary info ============================
FAILED tests/test_sample.py::test_discount_for_invalid_percentage
========================= 1 failed, 1 passed in 0.05s ==========================
"""
    results = test_runner._parse_pytest_output(mock_stdout, "")
    assert len(results) == 2
    
    passed_r = next(r for r in results if r.test_name == "test_passed_case")
    assert passed_r.status == "passed"

    failed_r = next(r for r in results if r.test_name == "test_discount_for_invalid_percentage")
    assert failed_r.status == "failed"
    assert "DID NOT RAISE" in failed_r.explanation
    assert failed_r.source_file == "tests/test_sample.py"
    assert failed_r.source_line == 18

def test_api_health_endpoint():
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert "provider" in data

def test_full_demo_workflow_end_to_end():
    """
    Validates the full loop from spec:
    Load demo -> Index -> Generate Tests -> Run (fails) -> Propose Patch -> Apply -> Rerun (passes)
    """
    # 1. Load demo project
    res = client.post("/api/projects/demo/load")
    assert res.status_code == 200
    proj_data = res.json()
    assert proj_data["id"] == DEMO_PROJECT_ID

    # 2. Re-index
    res_index = client.post(f"/api/projects/{DEMO_PROJECT_ID}/index")
    assert res_index.status_code == 200
    index_data = res_index.json()
    assert index_data["indexed_chunks"] > 0

    # 3. Generate test cases
    res_gen = client.post(
        f"/api/projects/{DEMO_PROJECT_ID}/generate-tests",
        json={"types": ["positive", "boundary", "exception", "negative", "regression"]}
    )
    assert res_gen.status_code == 200
    cases = res_gen.json()
    assert len(cases) >= 4

    # 4. Run tests BEFORE fix - must fail on invalid percentage test
    res_run1 = client.post(f"/api/projects/{DEMO_PROJECT_ID}/runs")
    assert res_run1.status_code == 200
    run1 = res_run1.json()
    assert run1["total_count"] > 0
    # Must have failed tests because cart has the intentional bug!
    assert run1["failed_count"] >= 1
    assert run1["status"] == "failed"

    # 5. Generate patch
    res_patch = client.post(
        f"/api/projects/{DEMO_PROJECT_ID}/generate-patch",
        json={"failed_test_name": "test_discount_for_invalid_percentage"}
    )
    assert res_patch.status_code == 200
    patch = res_patch.json()
    assert "store/cart.py" in patch["target_file"]
    assert "diff_content" in patch
    assert patch["status"] == "pending"

    # 6. Apply patch
    res_apply = client.post(f"/api/projects/{DEMO_PROJECT_ID}/apply-patch?patch_id={patch['id']}")
    assert res_apply.status_code == 200
    apply_data = res_apply.json()
    assert apply_data["status"] == "applied"

    # 7. Rerun tests AFTER fix - must now pass 100%!
    res_run2 = client.post(f"/api/projects/{DEMO_PROJECT_ID}/runs?run_type=verification")
    assert res_run2.status_code == 200
    run2 = res_run2.json()
    assert run2["failed_count"] == 0
    assert run2["passed_count"] > 0
    assert run2["status"] == "passed"


def test_document_parser_formats():
    from backend.app.doc_parser import extract_text_from_upload
    from docx import Document

    # 1. DOCX format
    doc = Document()
    doc.add_paragraph("1. User must authenticate with email and password.")
    doc.add_paragraph("2. Password length must be between 8 and 32 characters.")
    buf = io.BytesIO()
    doc.save(buf)
    txt, fmt = extract_text_from_upload("hospital_reqs.docx", buf.getvalue())
    assert fmt == "docx"
    assert "User must authenticate" in txt
    assert "between 8 and 32" in txt

    # 2. CSV format
    csv_bytes = b"ID,Requirement\nREQ-1,Allow doctor appointment booking\nREQ-2,Send SMS confirmation\n"
    txt_csv, fmt_csv = extract_text_from_upload("reqs.csv", csv_bytes)
    assert fmt_csv == "csv"
    assert "Allow doctor appointment booking" in txt_csv

    # 3. JSON format
    json_bytes = b'{"auth": "Users must verify OTP within 5 minutes", "limit": "Max 3 retries"}'
    txt_json, fmt_json = extract_text_from_upload("spec.json", json_bytes)
    assert fmt_json == "json"
    assert "OTP within 5 minutes" in txt_json

    # 4. HTML / RTF / DOC fallback
    rtf_bytes = br"{\rtf1\ansi System shall export invoice as PDF.\par}"
    txt_rtf, fmt_rtf = extract_text_from_upload("legacy.doc", rtf_bytes)
    assert fmt_rtf == "doc"
    assert "export invoice as PDF" in txt_rtf


def test_upload_any_format_and_increase_decrease_testcases():
    from docx import Document

    # Create a fresh custom project
    res_proj = client.post("/api/projects", json={"name": "Banking Portal", "language": "Python"})
    assert res_proj.status_code == 200
    proj_id = res_proj.json()["id"]

    try:
        # Build a DOCX requirements file
        doc = Document()
        doc.add_paragraph("1. User can transfer funds between accounts up to 10000 per day.")
        doc.add_paragraph("2. Transfer must fail with InsufficientFundsError if balance is lower than amount.")
        doc.add_paragraph("3. OTP verification is required for transfers above 1000.")
        buf = io.BytesIO()
        doc.save(buf)

        # Upload DOCX and auto-generate 5 test cases
        res_up = client.post(
            f"/api/projects/{proj_id}/upload-requirements",
            files={"file": ("banking_reqs.docx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
            data={"target_count": "5", "auto_generate": "true", "replace_existing": "true"}
        )
        assert res_up.status_code == 200
        up_data = res_up.json()
        assert up_data["format"] == "docx"
        assert len(up_data["test_cases"]) == 5
        assert any("transfer" in tc["title"].lower() or "otp" in tc["title"].lower() or "balance" in tc["title"].lower() for tc in up_data["test_cases"])

        # Ask to INCREASE test cases using natural language
        res_inc = client.post(
            f"/api/projects/{proj_id}/adjust-tests",
            json={"command": "increase the testcases"}
        )
        assert res_inc.status_code == 200
        inc_data = res_inc.json()
        assert inc_data["previous_count"] == 5
        assert inc_data["new_count"] == 8
        assert inc_data["action_taken"] == "increase"
        assert len(inc_data["test_cases"]) == 8

        # Ask to INCREASE by explicit number
        res_inc2 = client.post(
            f"/api/projects/{proj_id}/adjust-tests",
            json={"command": "add 2 more test cases"}
        )
        assert res_inc2.status_code == 200
        assert res_inc2.json()["new_count"] == 10

        # Ask to DECREASE test cases using natural language
        res_dec = client.post(
            f"/api/projects/{proj_id}/adjust-tests",
            json={"command": "decrease the testcases"}
        )
        assert res_dec.status_code == 200
        dec_data = res_dec.json()
        assert dec_data["previous_count"] == 10
        assert dec_data["new_count"] == 7
        assert dec_data["action_taken"] == "decrease"
        assert len(dec_data["test_cases"]) == 7

        # Ask to DECREASE to explicit number
        res_dec2 = client.post(
            f"/api/projects/{proj_id}/adjust-tests",
            json={"command": "reduce to 3 testcases"}
        )
        assert res_dec2.status_code == 200
        assert res_dec2.json()["new_count"] == 3
    finally:
        client.delete(f"/api/projects/{proj_id}")


def test_pymupdf_xlsx_scanned_ocr_and_error_handling():
    import pymupdf
    import openpyxl
    from PIL import Image, ImageDraw
    from backend.app.doc_parser import extract_document, DocumentParseError

    # 1. Real PDF via PyMuPDF
    pdf_doc = pymupdf.open()
    page = pdf_doc.new_page()
    page.insert_text((72, 72), "1. Users must enter a password between 8 and 20 characters.\n2. Invalid logins must return HTTP 401.")
    pdf_bytes = pdf_doc.tobytes()
    pdf_doc.close()

    res_pdf = extract_document("auth_spec.pdf", pdf_bytes)
    assert res_pdf.format_label == "pdf"
    assert "between 8 and 20" in res_pdf.full_text

    # 2. Scanned PDF (image-only PDF) -> OCR extraction
    img = Image.new("RGB", (900, 220), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.text((30, 60), "SYSTEM MUST REJECT NEGATIVE ORDER AMOUNTS", fill=(0, 0, 0))
    img_buf = io.BytesIO()
    img.save(img_buf, format="PNG")

    scanned_pdf = pymupdf.open()
    spage = scanned_pdf.new_page(width=900, height=220)
    spage.insert_image(spage.rect, stream=img_buf.getvalue())
    scanned_bytes = scanned_pdf.tobytes()
    scanned_pdf.close()

    res_scan = extract_document("scanned_reqs.pdf", scanned_bytes)
    assert res_scan.used_ocr is True
    assert "NEGATIVE" in res_scan.full_text.upper() or "ORDER" in res_scan.full_text.upper()

    # 3. XLSX format via OpenPyXL
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Requirements"
    ws.append(["Req ID", "Requirement"])
    ws.append(["REQ-1", "System must allow exporting monthly reports as CSV and Excel."])
    ws.append(["REQ-2", "File size must not exceed 10 MB."])
    xlsx_buf = io.BytesIO()
    wb.save(xlsx_buf)

    res_xlsx = extract_document("reqs.xlsx", xlsx_buf.getvalue())
    assert res_xlsx.format_label == "xlsx"
    assert "exporting monthly reports" in res_xlsx.full_text

    # 4. Empty, corrupted, and unsupported file handling
    with pytest.raises(DocumentParseError):
        extract_document("empty.txt", b"   ")
    with pytest.raises(DocumentParseError):
        extract_document("malware.exe", b"MZ\x90\x00")
    with pytest.raises(DocumentParseError):
        extract_document("broken.pdf", b"%PDF-1.4-corrupted-bytes")


def test_data_cleaner_and_faiss_rag_pipeline_with_exports():
    import openpyxl
    from backend.app.data_cleaner import data_cleaner
    from backend.app.doc_parser import ExtractedSegment

    # Test cleaning preserves constraints & negatives while removing noise/duplicates/ambiguity
    segments = [
        ExtractedSegment(
            source_file="spec.txt",
            location="Page 1",
            text=(
                "Table of Contents\n"
                "Page 1 of 3\n"
                "1. Introduction ........ 1\n"
                "1. User must verify OTP within 5 minutes.\n"
                "2. User must verify OTP within 5 minutes.\n"
                "3. System must not allow transfers exceeding 50000.\n"
                "4. Application should be fast and user-friendly.\n"
            ),
        )
    ]
    cleaned, report = data_cleaner.clean_segments(segments)
    assert report.noise_removed_count >= 2
    assert report.exact_duplicates_removed >= 1
    assert any("must not allow transfers exceeding 50000" in r.clean_text for r in cleaned)
    assert any(r.is_ambiguous for r in cleaned)

    # Test full API zero-prompt RAG pipeline + Excel/CSV export
    req_txt = (
        "1. Customers must authenticate with email and password before checkout.\n"
        "2. Discount percentage must be between 0 and 100.\n"
        "3. System must reject negative item quantities with a validation error.\n"
        "4. Checkout page should load fast and look nice.\n"
    ).encode("utf-8")

    res = client.post(
        "/api/rag/generate",
        files={"file": ("ecommerce_reqs.txt", req_txt, "text/plain")},
    )
    assert res.status_code == 200
    bundle = res.json()
    assert bundle["summary"]["total_requirements_identified"] == 4
    assert bundle["summary"]["total_test_cases_generated"] >= 6
    assert bundle["summary"]["insufficient_info_count"] >= 1
    assert "FAISS" in bundle["vector_store"]

    # Every test case must contain all 10 required fields
    required_keys = {
        "test_case_id", "requirement_id", "test_scenario", "description",
        "preconditions", "test_steps", "test_data", "expected_result",
        "test_type", "priority",
    }
    for tc in bundle["test_cases"]:
        assert required_keys.issubset(tc.keys())

    # Test Excel (.xlsx) download — verify ALL 5 required sheets
    doc_id = bundle["doc_id"]
    res_xlsx = client.get(f"/api/rag/export/{doc_id}/xlsx")
    assert res_xlsx.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(res_xlsx.content))
    assert "Generated Test Cases" in wb.sheetnames
    assert "Summary & Coverage" in wb.sheetnames
    assert "Clarifications Needed" in wb.sheetnames
    assert "Requirement Traceability Matrix" in wb.sheetnames
    assert "Out of Scope & Non-Testable" in wb.sheetnames

    # Verify SQLite persistence list endpoint
    res_runs = client.get("/api/rag/runs")
    assert res_runs.status_code == 200
    assert any(r["doc_id"] == doc_id for r in res_runs.json())

    # Test CSV download
    res_csv = client.get(f"/api/rag/export/{doc_id}/csv")
    assert res_csv.status_code == 200
    assert "Test Case ID" in res_csv.text

    # Test RAG bundle Increase / Decrease adjustment
    initial_len = len(bundle["test_cases"])
    res_rag_inc = client.post(f"/api/rag/adjust/{doc_id}?action=increase&delta=3")
    assert res_rag_inc.status_code == 200
    assert len(res_rag_inc.json()["test_cases"]) == initial_len + 3

    res_rag_dec = client.post(f"/api/rag/adjust/{doc_id}?action=decrease&delta=3")
    assert res_rag_dec.status_code == 200
    assert len(res_rag_dec.json()["test_cases"]) == initial_len

    # Natural-language command adjustment on RAG endpoint
    res_rag_cmd = client.post(
        f"/api/rag/adjust/{doc_id}",
        json={"command": "increase by 2"}
    )
    assert res_rag_cmd.status_code == 200
    assert len(res_rag_cmd.json()["test_cases"]) == initial_len + 2


def test_shopping_website_srs_end_to_end():
    import openpyxl

    srs_path = Path(r"C:\Users\ediga\OneDrive\Desktop\Shopping_Website_Requirements_Document.docx")
    if not srs_path.exists():
        pytest.skip("Shopping_Website_Requirements_Document.docx not found on Desktop")

    raw_bytes = srs_path.read_bytes()
    res = client.post(
        "/api/rag/generate",
        files={
            "file": (
                "Shopping_Website_Requirements_Document.docx",
                raw_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert res.status_code == 200
    bundle = res.json()

    # Verify requirements & test cases grounded in Shopping Website SRS
    assert bundle["summary"]["total_requirements_identified"] >= 20
    assert bundle["summary"]["total_test_cases_generated"] >= 30
    assert len(bundle["traceability_matrix"]) == bundle["summary"]["total_requirements_identified"]

    # Out of Scope items from Section 10 must be excluded from test generation and placed in OOS list
    oos = bundle["out_of_scope_and_non_testable"]
    oos_texts = " ".join(item["text"].lower() for item in oos)
    assert "multi-vendor" in oos_texts
    assert "loyalty points" in oos_texts

    tc_scenarios = " ".join(tc["test_scenario"].lower() for tc in bundle["test_cases"])
    assert "multi-vendor" not in tc_scenarios
    assert "cart" in tc_scenarios or "wishlist" in tc_scenarios or "payment" in tc_scenarios

    # Quality evaluation metrics must be populated
    q_eval = bundle["summary"]["quality_evaluation"]
    assert q_eval["requirement_coverage_pct"] >= 90.0
    assert q_eval["traceability_completeness_pct"] == 100.0
    assert q_eval["grounding_score_pct"] > 0.0

    # Verify 5-sheet Excel export
    doc_id = bundle["doc_id"]
    res_xlsx = client.get(f"/api/rag/export/{doc_id}/xlsx")
    assert res_xlsx.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(res_xlsx.content))
    assert wb.sheetnames == [
        "Generated Test Cases",
        "Summary & Coverage",
        "Clarifications Needed",
        "Requirement Traceability Matrix",
        "Out of Scope & Non-Testable",
    ]
    assert wb["Generated Test Cases"].max_row > 30
    assert wb["Requirement Traceability Matrix"].max_row > 20
    assert wb["Out of Scope & Non-Testable"].max_row > 5

    # Verify live semantic RAG search over uploaded SRS requirements
    res_search = client.post(f"/api/rag/search/{doc_id}", params={"query": "payment security", "top_k": 5})
    assert res_search.status_code == 200
    search_data = res_search.json()
    assert search_data["doc_id"] == doc_id
    assert len(search_data["matches"]) > 0
    combined_matches = " ".join(m["clean_text"].lower() for m in search_data["matches"])
    assert "payment" in combined_matches or "security" in combined_matches or "ssl" in combined_matches or "checkout" in combined_matches

    # Test invalid file rejected with clean HTTP 400
    res_bad = client.post(
        "/api/rag/generate",
        files={"file": ("bad.exe", b"binary", "application/octet-stream")},
    )
    assert res_bad.status_code == 400
    assert "Unsupported file format" in res_bad.json()["detail"]


def test_paste_text_quantity_crud_pdf_docx_and_selected_exports():
    import fitz
    import docx
    import openpyxl

    pasted = (
        "1. Users must authenticate with a valid email and password (8-24 chars).\n"
        "2. Shopping cart must validate stock availability before checkout.\n"
        "3. Coupon discount percentages must stay strictly between 0 and 100.\n"
        "4. Administrative controls must be restricted to authorized admin accounts.\n"
    )
    res_paste = client.post(
        "/api/rag/generate-text",
        json={"title": "pasted_shop.txt", "requirements_text": pasted, "target_count": 10},
    )
    assert res_paste.status_code == 200
    bundle = res_paste.json()
    doc_id = bundle["doc_id"]
    assert len(bundle["test_cases"]) <= 10 and len(bundle["test_cases"]) >= 4

    # Check all 13 required fields
    required_keys = {
        "test_case_id",
        "requirement_id",
        "title",
        "module_name",
        "test_scenario",
        "preconditions",
        "test_data",
        "test_steps",
        "expected_result",
        "actual_result",
        "priority",
        "test_type",
        "execution_status",
    }
    for tc in bundle["test_cases"]:
        assert required_keys.issubset(tc.keys())

    # Increase dynamically to 55, then to 100 (preserving ALL original cases & IDs cleanly)
    res_55 = client.post(f"/api/rag/adjust/{doc_id}", json={"action": "set", "target_count": 55})
    assert res_55.status_code == 200
    b55 = res_55.json()
    assert len(b55["test_cases"]) == 55
    original_55_ids = [c["test_case_id"] for c in b55["test_cases"]]
    original_55_scens = [c["test_scenario"] for c in b55["test_cases"]]

    res_100 = client.post(f"/api/rag/adjust/{doc_id}", json={"action": "set", "target_count": 100})
    assert res_100.status_code == 200
    b100 = res_100.json()
    assert len(b100["test_cases"]) == 100
    assert [c["test_case_id"] for c in b100["test_cases"][:55]] == original_55_ids
    assert [c["test_scenario"] for c in b100["test_cases"][:55]] == original_55_scens
    all_100_ids = [c["test_case_id"] for c in b100["test_cases"]]
    assert len(set(all_100_ids)) == 100

    # Decrease to 30 and confirm multi-requirement coverage + pinned case kept
    res_30 = client.post(
        f"/api/rag/adjust/{doc_id}",
        json={"action": "set", "target_count": 30, "keep_ids": ["TC_010"]},
    )
    assert res_30.status_code == 200
    b30 = res_30.json()
    assert len(b30["test_cases"]) == 30
    assert b30["summary"]["quality_evaluation"]["requirement_coverage_pct"] == 100.0

    # Regenerate selected test cases
    res_regen_sel = client.post(
        f"/api/rag/runs/{doc_id}/testcases/regenerate-selected",
        json={"test_case_ids": ["TC_002", "TC_004"]},
    )
    assert res_regen_sel.status_code == 200
    assert len(res_regen_sel.json()["test_cases"]) == 30
    assert "Regenerated" in res_regen_sel.json()["test_cases"][1]["title"]

    # Decrease to 5 while retaining pinned TC_003
    b20 = b55
    pinned_scen = b20["test_cases"][2]["test_scenario"]
    res_5 = client.post(
        f"/api/rag/adjust/{doc_id}",
        json={"action": "set", "target_count": 5, "keep_ids": ["TC_003"]},
    )
    assert res_5.status_code == 200
    b5 = res_5.json()
    assert len(b5["test_cases"]) == 5
    assert any(c["test_scenario"] == pinned_scen for c in b5["test_cases"])

    # Edit single test case fields (13-field CRUD)
    res_patch = client.patch(
        f"/api/rag/runs/{doc_id}/testcases/TC_001",
        json={"title": "Updated Login Auth Verification", "actual_result": "Passed with JWT", "execution_status": "Passed"},
    )
    assert res_patch.status_code == 200
    tc1 = next(c for c in res_patch.json()["test_cases"] if c["test_case_id"] == "TC_001")
    assert tc1["title"] == "Updated Login Auth Verification"
    assert tc1["execution_status"] == "Passed"
    assert tc1["actual_result"] == "Passed with JWT"

    # Regenerate
    res_regen = client.post(f"/api/rag/runs/{doc_id}/regenerate", json={"target_count": 8})
    assert res_regen.status_code == 200
    assert len(res_regen.json()["test_cases"]) == 8

    # Exports: PDF, DOCX, CSV, Selected Excel
    res_pdf = client.get(f"/api/rag/export/{doc_id}/pdf")
    assert res_pdf.status_code == 200
    assert res_pdf.content.startswith(b"%PDF")
    pdf_doc = fitz.open(stream=res_pdf.content, filetype="pdf")
    assert pdf_doc.page_count >= 1
    assert "TC_001" in "".join(p.get_text() for p in pdf_doc)
    pdf_doc.close()

    res_docx = client.get(f"/api/rag/export/{doc_id}/docx")
    assert res_docx.status_code == 200
    word_doc = docx.Document(io.BytesIO(res_docx.content))
    assert any("TC_001" in p.text for p in word_doc.paragraphs)

    res_sel_xlsx = client.get(f"/api/rag/export/{doc_id}/xlsx", params={"selected_ids": "TC_001,TC_002"})
    assert res_sel_xlsx.status_code == 200
    wb_sel = openpyxl.load_workbook(io.BytesIO(res_sel_xlsx.content))
    assert wb_sel["Generated Test Cases"].max_row == 3  # header + 2 selected cases

    # Delete single + bulk delete + delete run cleanup
    res_del = client.delete(f"/api/rag/runs/{doc_id}/testcases/TC_008")
    assert res_del.status_code == 200
    assert len(res_del.json()["test_cases"]) == 7

    res_bulk = client.post(
        f"/api/rag/runs/{doc_id}/testcases/bulk-delete",
        json={"test_case_ids": ["TC_006", "TC_007"]},
    )
    assert res_bulk.status_code == 200
    assert len(res_bulk.json()["test_cases"]) == 5

    # Context-grounded RAG Question Answering endpoint
    res_qa = client.post(
        f"/api/rag/qa/{doc_id}",
        json={"question": "What password length rules apply?", "top_k": 5},
    )
    assert res_qa.status_code == 200
    qa_data = res_qa.json()
    assert qa_data["doc_id"] == doc_id
    assert qa_data["grounded"] is True
    assert len(qa_data["answer"]) > 10
    assert len(qa_data["citations"]) > 0

    # Clean up generated run
    res_del_run = client.delete(f"/api/rag/runs/{doc_id}")
    assert res_del_run.status_code == 200
    assert client.get(f"/api/rag/runs/{doc_id}").status_code == 404


def test_spa_routes_and_security_headers():
    """Verify SPA client routes serve index.html when built and include security headers."""
    for path in ["/dashboard", "/upload", "/generate", "/rag-qa", "/test-cases", "/unknown-route"]:
        res = client.get(path)
        assert res.status_code == 200
        assert res.headers.get("x-content-type-options") == "nosniff"
        assert res.headers.get("x-frame-options") == "SAMEORIGIN"
        assert res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"




