FROM mcr.microsoft.com/devcontainers/base:ubuntu-22.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    qemu-system-x86 \
    qemu-utils \
    cloud-image-utils \
    genisoimage \
    android-tools-adb \
    openssh-client \
    curl \
    wget \
    ca-certificates \
    gnupg \
    jq \
    lzip \
    zstd \
    unzip \
    netcat-openbsd \
    python3 \
    python3-pip \
    python3-venv \
    git \
    && mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
    && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends nodejs \
    && mkdir -p /opt/zenophone \
    && curl -fsSL https://github.com/Genymobile/scrcpy/releases/download/v5.2/scrcpy-server-v5.2 -o /opt/zenophone/scrcpy-server-v5.2 \
    && rm -rf /var/lib/apt/lists/*
