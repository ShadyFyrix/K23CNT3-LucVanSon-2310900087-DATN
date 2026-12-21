#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# EXAMGUARD AI — PRODUCTION DEPLOY SCRIPT (VPS + Docker Compose)
# Áp dụng 5 cơ chế chuẩn:
#   1. Thứ tự phụ thuộc: DB (MySQL + MongoDB) -> Health -> Build -> AI/Flask -> Core
#   2. Build trước, thay container sau (giảm tối đa downtime, an toàn khi rớt mạng)
#   3. COMPOSE_PARALLEL_LIMIT=2 + tự động retry 3 lần khi build
#   4. Health-check chủ động sau khi khởi chạy
#   5. Hỗ trợ deploy từng phần: ./deploy/deploy.sh [all|db|ai|flask|core]
# ==============================================================================

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

TARGET="${1:-all}"

if [ ! -f ".env" ]; then
  echo "[ERROR] Thiếu file .env ở thư mục gốc ($ROOT_DIR/.env)."
  echo "        Hãy copy từ .env.deploy.example và điền đủ secret bằng: openssl rand -hex 32"
  exit 1
fi

build_with_retry() {
  local max_attempts=3
  local attempt=1
  while [ "$attempt" -le "$max_attempts" ]; do
    echo "[BUILD] Lần thử $attempt/$max_attempts: $*"
    if COMPOSE_PARALLEL_LIMIT=2 docker compose build "$@"; then
      return 0
    fi
    echo "[WARN] Build thất bại lần $attempt, thử lại sau 5s..."
    sleep 5
    attempt=$((attempt + 1))
  done
  echo "[ERROR] Build thất bại sau $max_attempts lần thử."
  return 1
}

wait_for_http() {
  local name="$1"
  local url="$2"
  local retries="${3:-30}"
  for i in $(seq 1 "$retries"); do
    if curl -sf "$url" >/dev/null 2>&1; then
      echo "[OK] $name sẵn sàng ($url)"
      return 0
    fi
    sleep 2
  done
  echo "[ERROR] $name không phản hồi sau $((retries * 2))s ($url)"
  return 1
}

wait_for_healthy() {
  local container="$1"
  local retries="${2:-40}"
  for i in $(seq 1 "$retries"); do
    local status
    status="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null || echo "missing")"
    if [ "$status" = "healthy" ]; then
      echo "[OK] Container $container đang healthy."
      return 0
    fi
    sleep 2
  done
  echo "[ERROR] Container $container chưa healthy sau $((retries * 2))s."
  return 1
}

case "$TARGET" in
  db)
    docker compose up -d mysql mongo
    wait_for_healthy examguard-mysql 45
    wait_for_healthy examguard-mongo 45
    ;;
  ai)
    build_with_retry examguard-ai
    docker compose up -d --no-deps --force-recreate examguard-ai
    wait_for_healthy examguard-ai 30
    ;;
  flask)
    build_with_retry examguard-flask
    docker compose up -d --no-deps --force-recreate examguard-flask
    wait_for_healthy examguard-flask 30
    ;;
  core)
    build_with_retry examguard-core
    docker compose up -d --no-deps --force-recreate examguard-core
    wait_for_http "ExamGuard Core" "http://127.0.0.1:${CORE_PORT:-3011}/api/hello" 30
    ;;
  all)
    echo "[1/5] Khởi động & kiểm tra Database (MySQL + MongoDB)..."
    docker compose up -d mysql mongo
    wait_for_healthy examguard-mysql 45
    wait_for_healthy examguard-mongo 45

    echo "[2/5] Build toàn bộ images trước khi thay container..."
    build_with_retry examguard-ai examguard-flask examguard-core

    echo "[3/5] Khởi chạy AI & Flask Microservices..."
    docker compose up -d --no-deps examguard-ai examguard-flask
    wait_for_healthy examguard-ai 30
    wait_for_healthy examguard-flask 30

    echo "[4/5] Khởi chạy ExamGuard Core (Node.js + React)..."
    docker compose up -d --no-deps examguard-core
    wait_for_http "ExamGuard Core" "http://127.0.0.1:${CORE_PORT:-3011}/api/hello" 30

    echo "[5/5] Trạng thái toàn hệ thống:"
    docker compose ps
    ;;
  *)
    echo "Cách dùng: ./deploy/deploy.sh [all|db|ai|flask|core]"
    exit 1
    ;;
esac
