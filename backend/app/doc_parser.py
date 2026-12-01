import io
import re
import csv
import json
import html
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Tuple


def extract_text_from_upload(filename: str, raw_bytes: bytes) -> Tuple[str, str]:
    """
    Extracts readable requirement text from any uploaded document format.
    Supports: PDF, DOCX, DOC, TXT, MD, CSV, JSON, YAML, RTF, HTML, XML, and generic text files.
    Returns (extracted_text, format_label).
    """
    ext = Path(filename or "requirements.txt").suffix.lower()

    if not raw_bytes:
        return "", ext.lstrip(".") or "empty"

    if ext == ".pdf":
        return _extract_pdf(raw_bytes), "pdf"

    if ext == ".docx":
        return _extract_docx(raw_bytes), "docx"

    if ext == ".doc":
        return _extract_doc(raw_bytes), "doc"

    if ext == ".rtf":
        return _extract_rtf(_decode_text(raw_bytes)), "rtf"

    if ext in (".html", ".htm", ".xml"):
        return _extract_markup(_decode_text(raw_bytes)), ext.lstrip(".")

    if ext == ".json":
        return _extract_json(_decode_text(raw_bytes)), "json"

    if ext == ".csv":
        return _extract_csv(_decode_text(raw_bytes)), "csv"

    # Default text-based or unknown formats (.txt, .md, .yaml, .yml, .rst, etc.)
    text = _decode_text(raw_bytes)
    if _looks_binary(text):
        text = _extract_printable_strings(raw_bytes)
    return _clean_extracted_text(text), ext.lstrip(".") or "text"


def _decode_text(raw_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "latin-1"):
        try:
            return raw_bytes.decode(encoding)
        except Exception:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _extract_pdf(raw_bytes: bytes) -> str:
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(raw_bytes))
        pages_text = []
        for page in reader.pages:
            txt = page.extract_text() or ""
            if txt.strip():
                pages_text.append(txt.strip())
        if pages_text:
            return _clean_extracted_text("\n\n".join(pages_text))
    except Exception:
        pass

    # Fallback: extract ASCII/UTF-8 text runs if PDF stream fails
    return _clean_extracted_text(_extract_printable_strings(raw_bytes))


def _extract_docx(raw_bytes: bytes) -> str:
    # Primary: python-docx (reads paragraphs + tables)
    try:
        from docx import Document
        doc = Document(io.BytesIO(raw_bytes))
        parts = []
        for para in doc.paragraphs:
            if para.text.strip():
                parts.append(para.text.strip())
        for table in doc.tables:
            for row in table.rows:
                cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
                if cells:
                    parts.append(" | ".join(dict.fromkeys(cells)))
        if parts:
            return _clean_extracted_text("\n".join(parts))
    except Exception:
        pass

    # Fallback: parse word/document.xml directly via zipfile
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            if "word/document.xml" in zf.namelist():
                xml_bytes = zf.read("word/document.xml")
                root = ET.fromstring(xml_bytes)
                paragraphs = []
                for p in root.iter():
                    if p.tag.endswith("}p"):
                        texts = [t.text for t in p.iter() if t.tag.endswith("}t") and t.text]
                        if texts:
                            paragraphs.append("".join(texts).strip())
                if paragraphs:
                    return _clean_extracted_text("\n".join(paragraphs))
    except Exception:
        pass

    # Some users save plain text / RTF / HTML with a .docx extension
    decoded = _decode_text(raw_bytes)
    if not _looks_binary(decoded):
        return _clean_extracted_text(decoded)
    return _clean_extracted_text(_extract_printable_strings(raw_bytes))


def _extract_doc(raw_bytes: bytes) -> str:
    # Handle plain text, RTF, or XML/HTML files saved with .doc extension
    if raw_bytes.lstrip().startswith(b"{\\rtf"):
        return _extract_rtf(_decode_text(raw_bytes))
    if raw_bytes.lstrip().startswith((b"<html", b"<!DOCTYPE", b"<?xml")):
        return _extract_markup(_decode_text(raw_bytes))
    if raw_bytes.startswith(b"PK\x03\x04"):
        return _extract_docx(raw_bytes)

    decoded = _decode_text(raw_bytes)
    if not _looks_binary(decoded):
        return _clean_extracted_text(decoded)

    # Legacy MS Word binary .doc: extract UTF-16LE and ASCII text runs
    text = _extract_printable_strings(raw_bytes)
    return _clean_extracted_text(text)


def _extract_rtf(text: str) -> str:
    # Remove RTF groups like fonttbl/colortbl and control words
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
        lines = []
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
    # Try UTF-16LE runs (common in MS Word .doc) and ASCII runs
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
