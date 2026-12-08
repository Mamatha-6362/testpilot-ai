# ==========================================
# Stage 1: Build Frontend (Vite + React)
# ==========================================
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm install

COPY frontend/ ./
RUN npm run build

# ==========================================
# Stage 2: Production Python Backend & App
# ==========================================
FROM python:3.12-slim AS runner

WORKDIR /app

# Install system utilities and shared libraries required by PyMuPDF, RapidOCR/OpenCV, and FAISS
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    git \
    curl \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Install backend dependencies
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend application source
COPY backend/ ./backend/
COPY .env.example ./

# Copy compiled frontend from Stage 1 into frontend/dist
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

# Ensure runtime directories exist
RUN mkdir -p /app/data/projects /app/data/backups

# Environment variables
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app
ENV HOST=0.0.0.0

EXPOSE 8000

# Start FastAPI server (dynamically binds to Render's $PORT or defaults to 8000 with proxy-safe keepalive)
CMD ["sh", "-c", "uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-8000} --timeout-keep-alive 65"]
