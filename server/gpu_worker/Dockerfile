# GPU worker image for RunPod / Modal / any NVIDIA host. Build from the repo root:
#   docker build -f server/gpu_worker/Dockerfile -t walkthru-gpu .
#   docker run --gpus all -e WORKER_TOKEN=... -p 8080:8080 walkthru-gpu
# Brush renders with wgpu, which uses Vulkan on NVIDIA, so the image carries the Vulkan loader and asks the
# NVIDIA runtime for graphics capabilities.
FROM nvidia/cuda:12.4.1-runtime-ubuntu22.04
ENV NVIDIA_DRIVER_CAPABILITIES=all DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip libvulkan1 curl ca-certificates xz-utils \
    && rm -rf /var/lib/apt/lists/*
ARG BRUSH_URL=https://github.com/ArthurBrussee/brush/releases/download/v0.3.0/brush-app-x86_64-unknown-linux-gnu.tar.xz
RUN curl -fsSL "$BRUSH_URL" | tar -xJ -C /usr/local/bin --strip-components=1 --wildcards '*/brush*' \
    && (ln -sf /usr/local/bin/brush_app /usr/local/bin/brush 2>/dev/null || true)
WORKDIR /srv
COPY server/requirements.txt server/requirements.txt
RUN pip3 install --no-cache-dir fastapi "uvicorn[standard]" numpy pillow
COPY server/pipeline server/pipeline
COPY server/gpu_worker server/gpu_worker
WORKDIR /srv/server
ENV WALKTHRU_BRUSH=brush
CMD ["python3", "-m", "uvicorn", "gpu_worker.app:app", "--host", "0.0.0.0", "--port", "8080"]
