# The system the Linux program is compiled on: the oldest supported one that
# still has WebKitGTK 4.1. A program asks for the glibc it was compiled with or
# a newer one, so this is also the oldest system it starts on.
# A container and not GitHub's ubuntu-22.04 runner, which goes away in April 2027.
FROM ubuntu:22.04
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates cmake curl git pkg-config python3 \
    libssl-dev libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
    librsvg2-dev libasound2-dev libpipewire-0.3-dev libgbm-dev \
  && rm -rf /var/lib/apt/lists/*
