# Seed-VC voice service on an NVIDIA GPU (e.g. a rented RunPod / Vast.ai box). Build from voice-service/:
#   git submodule update --init            # seed-vc/ must be checked out first
#   docker build -t anon-voice-service .
#   docker run --gpus all -p 127.0.0.1:8000:8000 -v avs-models:/models anon-voice-service
# Then point the app at it: VOICE_SERVICE_URL=http://<host>:8000 in .env (use an SSH tunnel; there is no auth).
FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04

# ffmpeg: pydub (used inside Seed-VC V2) encodes through it. libsndfile: soundfile.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libsndfile1 ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv

ENV UV_PROJECT_ENVIRONMENT=/opt/venv UV_PYTHON_INSTALL_DIR=/opt/python UV_LINK_MODE=copy \
    MODEL_DIR=/models PYTHONUNBUFFERED=1
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --python 3.10
COPY . .

EXPOSE 8000
VOLUME ["/models"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=300s CMD curl -fs http://127.0.0.1:8000/health | grep -q '"ok":true'
CMD ["uv", "run", "--frozen", "--no-dev", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
