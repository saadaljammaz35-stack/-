# API and worker image (same code, different command). CPU inference by default.
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libsndfile1 util-linux \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 bayyinah
WORKDIR /app
COPY pyproject.toml alembic.ini ./
COPY ai ./ai
COPY services ./services
COPY scripts ./scripts
COPY infrastructure/migrations ./infrastructure/migrations
COPY datasets/text ./datasets/text
COPY deploy/requirements.lock.txt ./deploy/requirements.lock.txt
# CPU-only PyTorch wheel first (avoids pulling CUDA), then the project (editable: paths resolve to /app).
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0 \
 && pip install -c deploy/requirements.lock.txt -e . \
 && mkdir -p /app/var && chown -R bayyinah:bayyinah /app/var
USER bayyinah
EXPOSE 8000
CMD ["uvicorn", "bayyinah_api.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
