import io
import os
import re
import csv
import json
import html
import zipfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import List, Tuple, Optional

SUPPORTED_REQUIREMENT_EXTENSIONS = {
    ".pdf", ".docx", ".doc", ".txt", ".csv", ".xlsx", ".xls",
    ".md", ".rtf", ".json", ".yaml", ".yml", ".xml", ".html", ".htm"
}


class DocumentParseError(Exception):
    """Raised when an uploaded file is empty, corrupted, or unsupported."""
    pass


@dataclass
class ExtractedSegment:
    source_file: str
    location: str  # e.g., "Page 1", "Sheet1", "Section 1"
    text: str
    used_ocr: bool = False


@dataclass
class DocumentExtractionResult:
    filename: str
    format_label: str
    segments: List[ExtractedSegment]
    full_text: str
    used_ocr: bool = False
    warnings: List[str] = None

    def __post_init__(self):
        if self.warnings is None:
            self.warnings = []


_ocr_engine = None


def _get_ocr_engine():
    """Lazy-initialize RapidOCR ONNX engine for scanned PDF OCR."""
    global _ocr_engine
    if _ocr_engine is None:
        try:
            from rapidocr_onnxruntime import RapidOCR
            _ocr_engine = RapidOCR()
        except Exception:
            _ocr_engine = False
    return _ocr_engine if _ocr_engine is not False else None


def extract_document(filename: str, raw_bytes: bytes) -> DocumentExtractionResult:
    """
    Extracts structured text segments with source location metadata from uploaded requirement documents.
    Supports: PDF (including scanned PDFs via OCR), DOCX, DOC, TXT, CSV, XLSX, MD, RTF, JSON, HTML/XML.
    Raises DocumentParseError on empty, corrupted, or unsupported files.
    """
    clean_name = Path(filename or "").name
    if not clean_name:
        raise DocumentParseError("Uploaded file has an invalid or missing filename.")

    ext = Path(clean_name).suffix.lower()
    if ext not in SUPPORTED_REQUIREMENT_EXTENSIONS:
        raise DocumentParseError(
            f"Unsupported file format '{ext or 'unknown'}'. "
            f"Supported formats: PDF, DOCX, TXT, CSV, XLSX (plus DOC, MD, JSON, RTF)."
        )

    if not raw_bytes or len(raw_bytes.strip()) == 0:
        raise DocumentParseError(f"Uploaded file '{clean_name}' is empty (0 readable bytes).")

    if ext == ".pdf":
        return _extract_pdf_with_pymupdf(clean_name, raw_bytes)
    if ext == ".docx":
        return _extract_docx_structured(clean_name, raw_bytes)
    if ext == ".doc":
        return _extract_doc_legacy(clean_name, raw_bytes)
    if ext in (".xlsx", ".xls"):
        return _extract_excel(clean_name, raw_bytes, ext)
    if ext == ".csv":
        return _extract_csv_structured(clean_name, raw_bytes)
    if ext == ".json":
        text = _extract_json(_decode_text(raw_bytes))
        return _build_single_segment_result(clean_name, "json", "JSON Root", text)
    if ext == ".rtf":
        text = _extract_rtf(_decode_text(raw_bytes))
        return _build_single_segment_result(clean_name, "rtf", "Document", text)
    if ext in (".html", ".htm", ".xml"):
        text = _extract_markup(_decode_text(raw_bytes))
        return _build_single_segment_result(clean_name, ext.lstrip("."), "Document", text)

    # .txt, .md, .yaml, .yml
    decoded = _decode_text(raw_bytes)
    if _looks_binary(decoded):
        raise DocumentParseError(f"File '{clean_name}' appears to contain binary data rather than readable text.")
    cleaned = _clean_extracted_text(decoded)
    if not cleaned:
        raise DocumentParseError(f"File '{clean_name}' contains no readable requirements text.")
    return _build_single_segment_result(clean_name, ext.lstrip("."), "Document", cleaned)


def extract_text_from_upload(filename: str, raw_bytes: bytes) -> Tuple[str, str]:
    """Backward-compatible wrapper returning (full_text, format_label)."""
    result = extract_document(filename, raw_bytes)
    return result.full_text, result.format_label


def _build_single_segment_result(filename: str, fmt: str, location: str, text: str) -> DocumentExtractionResult:
    cleaned = _clean_extracted_text(text)
    if not cleaned:
        raise DocumentParseError(f"No readable requirement content found in '{filename}'.")
    seg = ExtractedSegment(source_file=filename, location=location, text=cleaned)
    return DocumentExtractionResult(
        filename=filename,
        format_label=fmt,
        segments=[seg],
        full_text=cleaned,
    )


def _extract_pdf_with_pymupdf(filename: str, raw_bytes: bytes) -> DocumentExtractionResult:
    """Extracts text per page using PyMuPDF, automatically running OCR on scanned/image-only pages."""
    segments: List[ExtractedSegment] = []
    warnings: List[str] = []
    any_ocr = False

    try:
        import pymupdf
        doc = pymupdf.open(stream=raw_bytes, filetype="pdf")
    except Exception:
        # Fallback to pypdf before declaring corrupted
        try:
            from pypdf import PdfReader
            reader = PdfReader(io.BytesIO(raw_bytes))
            for idx, page in enumerate(reader.pages, start=1):
                txt = _clean_extracted_text(page.extract_text() or "")
                if txt:
                    segments.append(ExtractedSegment(source_file=filename, location=f"Page {idx}", text=txt))
            if not segments:
                raise DocumentParseError(f"PDF '{filename}' contains no extractable text.")
            return DocumentExtractionResult(
                filename=filename,
                format_label="pdf",
                segments=segments,
                full_text="\n\n".join(s.text for s in segments),
            )
        except DocumentParseError:
            raise
        except Exception as exc:
            raise DocumentParseError(f"PDF file '{filename}' is corrupted or unreadable: {exc}") from exc

    try:
        if doc.page_count == 0:
            raise DocumentParseError(f"PDF '{filename}' has 0 pages.")

        for page_idx in range(doc.page_count):
            page = doc.load_page(page_idx)
            page_label = f"Page {page_idx + 1}"
            text = _clean_extracted_text(page.get_text("text") or "")
            used_ocr = False

            # Scanned PDF detection: if page has minimal selectable text, run OCR on rendered image
            if len(text) < 25:
                ocr_text = _run_ocr_on_pdf_page(page)
                if ocr_text:
                    text = _clean_extracted_text(ocr_text)
                    used_ocr = True
                    any_ocr = True

            if text:
                segments.append(
                    ExtractedSegment(
                        source_file=filename,
                        location=f"{page_label} (OCR)" if used_ocr else page_label,
                        text=text,
                        used_ocr=used_ocr,
                    )
                )
    finally:
        doc.close()

    if not segments:
        raise DocumentParseError(
            f"Could not extract any text from '{filename}' (even after scanned-PDF OCR check)."
        )

    if any_ocr:
        warnings.append("Scanned PDF pages detected; OCR extraction was applied automatically.")

    return DocumentExtractionResult(
        filename=filename,
        format_label="pdf (ocr)" if any_ocr else "pdf",
        segments=segments,
        full_text="\n\n".join(s.text for s in segments),
        used_ocr=any_ocr,
        warnings=warnings,
    )


def _run_ocr_on_pdf_page(page) -> str:
    """Renders a PyMuPDF page to an image buffer and extracts text via RapidOCR."""
    ocr = _get_ocr_engine()
    if ocr is None:
        return ""
    try:
        import numpy as np
        from PIL import Image

        pix = page.get_pixmap(dpi=200)
        img = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")
        result, _ = ocr(np.array(img))
        if not result:
            return ""
        lines = [item[1] for item in result if len(item) >= 2 and item[1]]
        return "\n".join(lines)
    except Exception:
        return ""


def _extract_docx_structured(filename: str, raw_bytes: bytes) -> DocumentExtractionResult:
    segments: List[ExtractedSegment] = []
    current_section = "Document Body"
    buffer: List[str] = []

    try:
        from docx import Document
        doc = Document(io.BytesIO(raw_bytes))

        for para in doc.paragraphs:
            txt = para.text.strip()
            if not txt:
                continue
            style_name = (para.style.name or "").lower() if para.style else ""
            if "heading" in style_name or "title" in style_name:
                if buffer:
                    segments.append(ExtractedSegment(filename, current_section, "\n".join(buffer)))
                    buffer = []
                current_section = txt[:80]
            else:
                buffer.append(txt)

        if buffer:
            segments.append(ExtractedSegment(filename, current_section, "\n".join(buffer)))

        # Extract requirement tables
        for t_idx, table in enumerate(doc.tables, start=1):
            table_lines: List[str] = []
            headers = [cell.text.strip() for cell in table.rows[0].cells] if table.rows else []
            for r_idx, row in enumerate(table.rows):
                cells = [cell.text.strip() for cell in row.cells]
                if r_idx == 0 and len(table.rows) > 1 and all(cells):
                    continue
                if headers and len(headers) == len(cells) and len(table.rows) > 1:
                    row_pairs = [
                        f"{h}: {v}" for h, v in zip(headers, cells)
                        if v and h and v != h
                    ]
                    if row_pairs:
                        table_lines.append(" | ".join(row_pairs))
                else:
                    non_empty = [c for c in dict.fromkeys(cells) if c]
                    if non_empty:
                        table_lines.append(" | ".join(non_empty))
            if table_lines:
                segments.append(ExtractedSegment(filename, f"Table {t_idx}", "\n".join(table_lines)))
    except Exception as exc:
        # Fallback for plain-text or XML zip edge cases
        try:
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                if "word/document.xml" in zf.namelist():
                    root = ET.fromstring(zf.read("word/document.xml"))
                    lines = []
                    for p in root.iter():
                        if p.tag.endswith("}p"):
                            texts = [t.text for t in p.iter() if t.tag.endswith("}t") and t.text]
                            if texts:
                                lines.append("".join(texts).strip())
                    if lines:
                        segments.append(ExtractedSegment(filename, "Document", "\n".join(lines)))
        except Exception:
            decoded = _decode_text(raw_bytes)
            if not _looks_binary(decoded) and decoded.strip():
                segments.append(ExtractedSegment(filename, "Document", _clean_extracted_text(decoded)))
            else:
                raise DocumentParseError(f"DOCX file '{filename}' is corrupted or unreadable: {exc}") from exc

    if not segments:
        raise DocumentParseError(f"DOCX file '{filename}' contains no readable text or tables.")

    return DocumentExtractionResult(
        filename=filename,
        format_label="docx",
        segments=segments,
        full_text="\n\n".join(s.text for s in segments),
    )


def _extract_doc_legacy(filename: str, raw_bytes: bytes) -> DocumentExtractionResult:
    if raw_bytes.lstrip().startswith(b"{\\rtf"):
        return _build_single_segment_result(filename, "doc", "RTF Document", _extract_rtf(_decode_text(raw_bytes)))
    if raw_bytes.lstrip().startswith((b"<html", b"<!DOCTYPE", b"<?xml")):
        return _build_single_segment_result(filename, "doc", "Markup Document", _extract_markup(_decode_text(raw_bytes)))
    if raw_bytes.startswith(b"PK\x03\x04"):
        res = _extract_docx_structured(filename, raw_bytes)
        res.format_label = "doc"
        return res

    decoded = _decode_text(raw_bytes)
    if not _looks_binary(decoded):
        return _build_single_segment_result(filename, "doc", "Document", decoded)

    extracted = _extract_printable_strings(raw_bytes)
    if not extracted.strip():
        raise DocumentParseError(f"Legacy .doc file '{filename}' could not be parsed. Please save as .docx or .pdf.")
    return _build_single_segment_result(filename, "doc", "Legacy Word Extract", extracted)


def _extract_excel(filename: str, raw_bytes: bytes, ext: str) -> DocumentExtractionResult:
    segments: List[ExtractedSegment] = []
    try:
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True, read_only=True)
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            rows = []
            for row in ws.iter_rows(values_only=True):
                vals = [str(cell).strip() if cell is not None else "" for cell in row]
                if any(vals):
                    rows.append(vals)
            if not rows:
                continue

            headers = rows[0] if len(rows) > 1 else []
            lines: List[str] = []
            data_rows = rows[1:] if headers else rows
            for r in data_rows:
                if headers:
                    pairs = [
                        f"{h}: {v}" for h, v in zip(headers, r)
                        if v and h
                    ]
                    if pairs:
                        lines.append(" | ".join(pairs))
                    else:
                        non_empty = [v for v in r if v]
                        if non_empty:
                            lines.append(" | ".join(non_empty))
                else:
                    lines.append(" | ".join(v for v in r if v))
            if lines:
                segments.append(ExtractedSegment(filename, f"Sheet: {sheet_name}", "\n".join(lines)))
        wb.close()
    except Exception as exc:
        # Fallback via pandas if xls or alternate engine
        try:
            import pandas as pd
            excel_dict = pd.read_excel(io.BytesIO(raw_bytes), sheet_name=None)
            for sheet_name, df in excel_dict.items():
                df = df.dropna(how="all")
                if df.empty:
                    continue
                lines = []
                for _, row in df.iterrows():
                    pairs = [f"{col}: {str(val).strip()}" for col, val in row.items() if pd.notna(val) and str(val).strip()]
                    if pairs:
                        lines.append(" | ".join(pairs))
                if lines:
                    segments.append(ExtractedSegment(filename, f"Sheet: {sheet_name}", "\n".join(lines)))
        except Exception:
            raise DocumentParseError(f"Excel file '{filename}' is corrupted or unreadable: {exc}") from exc

    if not segments:
        raise DocumentParseError(f"Excel file '{filename}' contains no non-empty rows.")

    return DocumentExtractionResult(
        filename=filename,
        format_label=ext.lstrip("."),
        segments=segments,
        full_text="\n\n".join(s.text for s in segments),
    )


def _extract_csv_structured(filename: str, raw_bytes: bytes) -> DocumentExtractionResult:
    text = _decode_text(raw_bytes)
    if _looks_binary(text):
        raise DocumentParseError(f"CSV file '{filename}' contains binary data.")
    try:
        import pandas as pd
        df = pd.read_csv(io.StringIO(text)).dropna(how="all")
        lines = []
        for _, row in df.iterrows():
            pairs = [f"{col}: {str(val).strip()}" for col, val in row.items() if pd.notna(val) and str(val).strip()]
            if pairs:
                lines.append(" | ".join(pairs))
        if lines:
            joined = "\n".join(lines)
            return _build_single_segment_result(filename, "csv", "CSV Rows", joined)
    except Exception:
        pass

    fallback = _extract_csv(text)
    if not fallback:
        raise DocumentParseError(f"CSV file '{filename}' contains no valid requirement rows.")
    return _build_single_segment_result(filename, "csv", "CSV Rows", fallback)


def _decode_text(raw_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "latin-1"):
        try:
            return raw_bytes.decode(encoding)
        except Exception:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _extract_rtf(text: str) -> str:
    cleaned = re.sub(r"\\par[d]?|\\line", "\n", text)
    cleaned = re.sub(r"\\tab", " ", cleaned)
    cleaned = re.sub(r"\\'[0-9a-fA-F]{2}", " ", cleaned)
    cleaned = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", cleaned)
    cleaned = cleaned.replace("{", "").replace("}", "")
    return _clean_extracted_text(cleaned)


def _extract_markup(text: str) -> str:
    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text, flags=re.DOTALL | re.IGNORECASE)
    cleaned = re.sub(r"<(br|p|div|li|tr|h[1-6])[^>]*>", "\n", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = html.unescape(cleaned)
    return _clean_extracted_text(cleaned)


def _extract_json(text: str) -> str:
    try:
        data = json.loads(text)
        lines: List[str] = []
        _flatten_json(data, lines)
        if lines:
            return _clean_extracted_text("\n".join(lines))
    except Exception:
        pass
    return _clean_extracted_text(text)


def _flatten_json(obj, out: list, prefix: str = "") -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            new_prefix = f"{prefix}.{k}" if prefix else str(k)
            _flatten_json(v, out, new_prefix)
    elif isinstance(obj, list):
        for item in obj:
            _flatten_json(item, out, prefix)
    elif obj is not None:
        val = str(obj).strip()
        if val:
            out.append(f"{prefix}: {val}" if prefix else val)


def _extract_csv(text: str) -> str:
    try:
        reader = csv.reader(io.StringIO(text))
        rows = [row for row in reader if any(cell.strip() for cell in row)]
        if not rows:
            return ""
        headers = rows[0] if len(rows) > 1 else []
        lines = []
        data_rows = rows[1:] if headers else rows
        for row in data_rows:
            if headers and len(headers) == len(row):
                pairs = [f"{h.strip()}: {v.strip()}" for h, v in zip(headers, row) if v.strip()]
                if pairs:
                    lines.append(" | ".join(pairs))
            else:
                cells = [c.strip() for c in row if c.strip()]
                if cells:
                    lines.append(" | ".join(cells))
        return _clean_extracted_text("\n".join(lines))
    except Exception:
        return _clean_extracted_text(text)


def _looks_binary(text: str) -> bool:
    if not text:
        return False
    if "\x00" in text:
        return True
    sample = text[:2000]
    non_printable = sum(1 for ch in sample if ord(ch) < 32 and ch not in ("\n", "\r", "\t"))
    return (non_printable / max(len(sample), 1)) > 0.1


def _extract_printable_strings(raw_bytes: bytes) -> str:
    ascii_runs = re.findall(rb"[ -~\r\n\t]{8,}", raw_bytes)
    utf16_runs = re.findall(rb"(?:[ -~\r\n\t]\x00){8,}", raw_bytes)

    parts = []
    for run in utf16_runs:
        try:
            s = run.decode("utf-16le", errors="ignore").strip()
            if s and any(c.isalpha() for c in s):
                parts.append(s)
        except Exception:
            pass

    if not parts:
        for run in ascii_runs:
            s = run.decode("latin-1", errors="ignore").strip()
            if s and any(c.isalpha() for c in s) and not s.startswith(("Microsoft", "Word.Document", "Root Entry")):
                parts.append(s)

    return "\n".join(parts)


def _clean_extracted_text(text: str) -> str:
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    cleaned_lines = []
    prev_empty = False
    for line in lines:
        if not line:
            if not prev_empty and cleaned_lines:
                cleaned_lines.append("")
            prev_empty = True
        else:
            cleaned_lines.append(line)
            prev_empty = False
    return "\n".join(cleaned_lines).strip()
