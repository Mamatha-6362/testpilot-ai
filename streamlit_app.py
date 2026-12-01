import os
import sys
from pathlib import Path
import pandas as pd
import streamlit as st

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.rag_pipeline import rag_pipeline
from backend.app.doc_parser import DocumentParseError

st.set_page_config(
    page_title="AI-Based Test Case Generator Using RAG",
    page_icon="🧪",
    layout="wide",
)

st.title("AI-Based Test Case Generator Using RAG")
st.caption(
    "Upload Document → Process Requirements → Generate Test Cases → View Results → Download Test Cases"
)

with st.container(border=True):
    st.markdown("**Supported File Formats:** `PDF` (including Scanned PDF via OCR), `DOCX`, `TXT`, `CSV`, `XLSX`")
    uploaded_file = st.file_uploader(
        "Upload Requirements",
        type=["pdf", "docx", "doc", "txt", "csv", "xlsx", "xls"],
        help="Upload a software requirement document. No keywords or prompts are required.",
    )
    generate_clicked = st.button("Generate Test Cases", type="primary", disabled=uploaded_file is None)

if generate_clicked and uploaded_file is not None:
    try:
        with st.status("Processing requirements through RAG pipeline...", expanded=True) as status:
            st.write("1. Extracting text and document metadata (PyMuPDF / OCR / python-docx / openpyxl)...")
            st.write("2. Cleaning noise, normalizing text, and removing exact & semantic duplicates...")
            st.write("3. Generating embeddings and indexing in FAISS vector database...")
            st.write("4. Retrieving relevant context and generating traceable test cases...")
            result = rag_pipeline.process_and_generate(
                filename=uploaded_file.name,
                raw_bytes=uploaded_file.getvalue(),
            )
            st.session_state["rag_result"] = result
            status.update(label="Test cases generated successfully!", state="complete", expanded=False)
    except (DocumentParseError, ValueError) as err:
        st.error(f"Could not process uploaded file: {err}")
    except Exception as exc:
        st.error(f"Unexpected pipeline error: {exc}")

result = st.session_state.get("rag_result")
if result:
    summary = result["summary"]
    st.divider()
    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Total Requirements Identified", summary["total_requirements_identified"])
    c2.metric("Total Test Cases Generated", summary["total_test_cases_generated"])
    c3.metric("Insufficient Information", summary["insufficient_info_count"])
    c4.metric("Vector Store", result["vector_store"])

    st.subheader("Test Cases by Category")
    st.write(summary["test_cases_by_category"])

    if result["insufficient_requirements"]:
        with st.expander(f"Requirements with Insufficient Information ({len(result['insufficient_requirements'])})", expanded=True):
            st.dataframe(pd.DataFrame(result["insufficient_requirements"]), use_container_width=True)

    st.subheader("Generated Test Cases")
    df = pd.DataFrame([
        {
            "Test Case ID": tc["test_case_id"],
            "Requirement ID / Source": tc["requirement_id"],
            "Test Scenario": tc["test_scenario"],
            "Description": tc["description"],
            "Preconditions": tc["preconditions"],
            "Test Steps": tc["test_steps"],
            "Test Data": tc["test_data"],
            "Expected Result": tc["expected_result"],
            "Test Type": tc["test_type"],
            "Priority": tc["priority"],
            "Source Traceability": tc["source_traceability"],
        }
        for tc in result["test_cases"]
    ])
    st.dataframe(df, use_container_width=True, hide_index=True)

    col_dl1, col_dl2 = st.columns(2)
    base_name = Path(result["filename"]).stem
    with col_dl1:
        st.download_button(
            label="Download Excel (.xlsx)",
            data=rag_pipeline.export_excel_bytes(result),
            file_name=f"{base_name}_test_cases.xlsx",
            mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    with col_dl2:
        st.download_button(
            label="Download CSV (.csv)",
            data=rag_pipeline.export_csv_bytes(result["test_cases"]),
            file_name=f"{base_name}_test_cases.csv",
            mime="text/csv",
        )
