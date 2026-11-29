# BAYYINAH on a free Hugging Face Space (SDK: Docker, hardware: CPU basic).
# This is the ONLY file the Space needs: it downloads the public source code from GitHub,
# builds the website, installs the API/worker, downloads the pinned open models
# (checksums verified) and runs everything in one container. No secrets required.
FROM node:22-slim AS web
ARG BAYYINAH_SRC=https://codeload.github.com/saadaljammaz35-stack/-/tar.gz/refs/heads/claude/bayyinah-digital-defense-y5xtc7
ADD ${BAYYINAH_SRC} /tmp/src.tgz
RUN mkdir -p /src && tar -xzf /tmp/src.tgz -C /src --strip-components=1 && rm /tmp/src.tgz
WORKDIR /src/bayyinah
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate \
 && pnpm install --frozen-lockfile \
 && pnpm --filter @bayyinah/web build

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libsndfile1 libstdc++6 postgresql redis-server util-linux \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -u 1000 user
COPY --from=web /usr/local/bin/node /usr/local/bin/node
COPY --from=web --chown=user:user /src/bayyinah /home/user/app
WORKDIR /home/user/app
# Exact versions tested in development (deploy/requirements.lock.txt); CPU-only PyTorch.
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0 \
 && pip install -c deploy/requirements.lock.txt -e .
USER user
ENV HOME=/home/user
RUN python scripts/models.py download && python scripts/models.py verify
EXPOSE 7860
CMD ["bash", "deploy/huggingface/start.sh"]
