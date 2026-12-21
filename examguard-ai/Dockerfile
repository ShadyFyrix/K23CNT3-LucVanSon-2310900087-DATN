FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender1 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN grep -v -E '^(pytest|coverage|flake8|black)' requirements.txt > /tmp/requirements-prod.txt \
    && pip install --no-cache-dir -r /tmp/requirements-prod.txt \
    && rm -f /tmp/requirements-prod.txt

COPY . .

# Đặt các tệp ONNX model tại /app/models (ngoài volume /app/data để không bị ghi đè khi mount)
RUN useradd --create-home --shell /bin/bash appuser \
    && mkdir -p /app/models /app/data/registered_faces \
    && if [ -d /app/data/models ]; then cp -a /app/data/models/. /app/models/; fi \
    && chown -R appuser:appuser /app

ENV MODELS_DIR=/app/models

USER appuser

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
