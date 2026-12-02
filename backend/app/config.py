import os
import logging
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent

_raw_data_dir = os.getenv("DATA_DIR", "").strip()
DATA_DIR = Path(_raw_data_dir).resolve() if _raw_data_dir else (ROOT_DIR / "data")
PROJECTS_DIR = DATA_DIR / "projects"
BACKUPS_DIR = DATA_DIR / "backups"
RAG_RUNS_DIR = DATA_DIR / "rag_runs"
DATABASE_PATH = DATA_DIR / "testpilot.db"

# Ensure runtime directories exist
DATA_DIR.mkdir(parents=True, exist_ok=True)
PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
RAG_RUNS_DIR.mkdir(parents=True, exist_ok=True)

LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO").upper()
logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("testpilot")


class Settings:
    app_name: str = "RAG TestCase Studio (TestPilot AI)"
    host: str = os.getenv("HOST", "0.0.0.0")
    port: int = int(os.getenv("PORT", "8000"))
    database_url: str = f"sqlite:///{DATABASE_PATH.as_posix()}"
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    openai_api_key: str = os.getenv("OPENAI_API_KEY", "")
    pytest_timeout_seconds: int = int(os.getenv("PYTEST_TIMEOUT_SECONDS", "30"))
    max_upload_size_bytes: int = 25 * 1024 * 1024  # 25 MB

    # Supported source code extensions
    supported_extensions: list[str] = [
        ".py", ".txt", ".md", ".json", ".yaml", ".yml",
        ".toml", ".ini", ".cfg", ".rst", ".csv"
    ]

    # Ignored directories when indexing or parsing
    ignored_directories: list[str] = [
        ".git", ".svn", ".hg", "node_modules", "venv", ".venv",
        "__pycache__", "build", "dist", ".pytest_cache", ".ruff_cache",
        ".mypy_cache", ".idea", ".vscode", ".tox"
    ]


settings = Settings()
