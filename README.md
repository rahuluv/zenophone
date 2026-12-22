# ZenoPhone — Full-Modified Redroid Android 12 on GitHub Codespaces

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/rahuluv/zenophone)

**ZenoPhone** runs **full-modified Redroid (Android 12)** inside **GitHub Codespaces** using a lightweight **KVM-accelerated Ubuntu mini-VM** (with `binder_linux` loaded automatically), paired with **two browser control panels**:

1. **`ws-scrcpy` (Port `8000`)** — WebSocket-over-HTTPS browser viewer (works out-of-the-box with GitHub Codespaces port forwarding, zero UDP issues).
2. **`hqw700/ScrcpyOverWebRTC` (Port `8443`)** — Multi-phone + real-device WebRTC cloud-phone dashboard (`admin` / `admin123`).

---

## Why KVM Mini-VM on GitHub Codespaces?

GitHub Codespaces' default Azure host kernel does **not** include the `binder_linux` kernel module required by Android/Redroid and blocks loading kernel modules on the host. However, Codespaces exposes **`/dev/kvm`**.

ZenoPhone automatically boots a thin-provisioned **Ubuntu 22.04 KVM mini-VM** (`cloud-init`) that loads `binder_linux` + Docker, runs your full-modified Redroid 12 containers inside the VM, forwards ADB ports (`5555`–`5558`) to the Codespace host, and serves both browser panels directly on Codespaces forwarded ports!

```text
Browser (HTTPS)
 ├── Port 8000 -> ws-scrcpy (Codespace Docker) ───────┐
 └── Port 8443 -> ScrcpyOverWebRTC (Codespace Docker) │
                                                      ▼
                                  ADB Ports 5555..5558 (QEMU forward)
                                                      │
                        ┌─────────────────────────────▼─────────────────────────────┐
                        │  KVM Ubuntu 22.04 Mini-VM (binder_linux + Docker Engine)  │
                        │   ├─ zenophone-1 (Redroid 12 Full Mod)  -> :5555          │
                        │   ├─ zenophone-2 (Optional)             -> :5556          │
                        │   └─ Persistent /data volumes (apps & logins survive)     │
                        └───────────────────────────────────────────────────────────┘
```

*(Bonus: If you run this same repo on a Linux VPS / Oracle Cloud VM that already has native `binder_linux`, ZenoPhone auto-detects it and runs Redroid directly on host Docker without spawning a VM.)*

---

## Full-Modify Features Included (Android 12)

Built on top of official `redroid/redroid:12.0.0-latest` using [`ayasa520/redroid-script`](https://github.com/ayasa520/redroid-script) + ZenoPhone overlay:

- **Google Play Store (MindTheGapps)** — enabled by default in `full` variant (Setup Wizard skipped automatically).
- **MicroG Mode (optional)** — set `REDROID_VARIANT=microg` in `.env` (GApps and MicroG conflict if both are installed together; `microg` variant omits MindTheGapps and auto-installs latest `microG GmsCore` + `FakeStore` APKs post-boot).
- **Magisk Root + Zygisk** — Bootless Magisk baked into the image (supports Zygisk, LSPosed, Magisk modules).
- **ARM / ARM64 Translation (`libndk`)** — ChromeOS `libndk_translation.so` + full `ro.product.cpu.abilist` / `native.bridge` runtime props so ARM apps run on x86_64 Codespaces.
- **Widevine DRM L3** — Prebuilt Widevine L3 libraries for Android 12 `x86_64`.
- **Device Fingerprint Spoofing** — Built-in flagship device profiles in [`profiles/`](profiles/) (`pixel7pro`, `s23ultra`, `xiaomi14`, `oneplus11`) with per-phone unique serial numbers and `release-keys` build properties.
- **Cloud-Phone UX Tweaks** — Software GPU mode (`androidboot.redroid_gpu_mode=guest`), `use_memfd=1`, DNS `8.8.8.8`/`1.1.1.1`, stay-awake enabled, screen sleep disabled, persistent `/data` volumes.

---

## Quick Start (GitHub Codespaces)

### Step 1 (Recommended — Fast Boot!): Prebuild the Modified Image via GitHub Actions

Building the full-modified Android 12 image on GitHub Actions takes ~5 minutes once and pushes it to **`ghcr.io/rahuluv/zenophone:android12-full`**, saving disk space and making Codespaces startup much faster!

1. Go to the **Actions** tab of this repository -> select **"Build Full-Modified Redroid 12 Image (GHCR)"**.
2. Click **Run workflow** -> choose variant **`full`** (MindTheGapps + Magisk + libndk + Widevine) or **`microg`**, and Android **`12.0.0`**.
3. Wait for the workflow to succeed. *(If your GHCR package is private, either set package visibility to **Public** under GitHub Packages, or run `echo $GITHUB_TOKEN | docker login ghcr.io -u rahuluv --password-stdin` before pulling.)*

*(Skip Step 1? No problem — `./zenophone.sh up` will automatically build the full-modified image locally inside the VM if the GHCR image is not found!)*

### Step 2: Launch in GitHub Codespaces

1. Click **Code -> Codespaces -> Create codespace on main** (choose **4-core / 16 GB RAM** for best speed; 2-core / 8 GB also works).
2. Wait for the Dev Container to finish building.
3. In the Codespaces terminal, run:

```bash
./zenophone.sh doctor   # Verify /dev/kvm, Docker, disk & RAM
./zenophone.sh up       # Boot KVM mini-VM + Redroid 12 + Both Web Panels
```

### Step 3: Open Your Cloud Phone in Browser

Open the **Ports** tab in GitHub Codespaces:

- **Port `8000` (`ws-scrcpy` — Recommended for Codespaces):**
  1. Click the globe icon next to port `8000`.
  2. You will see `host.docker.internal:5555` listed.
  3. Click **H264 Converter** (or **Broadway** / **TinyH264**) to control Android 12 live in your browser!
- **Port `8443` (`hqw700/ScrcpyOverWebRTC`):**
  1. Click the globe icon next to port `8443`.
  2. Log in with **`admin` / `admin123`** (change password after login).
  3. Attach your Redroid phone to the WebRTC dashboard:
     ```bash
     ./zenophone.sh attach-webrtc --port 5555 --id zenophone-1
     ```
     > **Note on Codespaces & WebRTC:** GitHub Codespaces forwards HTTP/TCP ports only (no public UDP). Use **`ws-scrcpy` (Port `8000`)** for zero-config streaming inside Codespaces; for WebRTC media streaming over public internet, either configure an external TCP/TLS TURN server or deploy on a VPS/Oracle Cloud VM with UDP open.

---

## Common Commands (`./zenophone.sh`)

| Command | Description |
| --- | --- |
| `./zenophone.sh up` | Boot KVM VM, launch Phone #1 (`pixel7pro`), start both browser panels |
| `./zenophone.sh up --profile s23ultra --phones 2` | Launch 2 concurrent phones spoofed as Samsung Galaxy S23 Ultra |
| `./zenophone.sh status` | Show VM health, phones, panels, and clickable URLs |
| `./zenophone.sh down` | Stop panels & gracefully shut down VM (apps & `/data` are kept) |
| `./zenophone.sh doctor` | Check `/dev/kvm`, Docker, disk, RAM, VM `binder_linux`, ADB |
| `./zenophone.sh build --variant full --in-vm` | Manually build the full-modified Android 12 image inside the VM |
| `./zenophone.sh build --variant microg --in-vm` | Build the MicroG variant (without MindTheGapps) |
| `./zenophone.sh phone create 2 --profile xiaomi14` | Add a 2nd phone (ADB port `5556`) spoofed as Xiaomi 14 |
| `./zenophone.sh phone shell 1` | Open `adb shell` on Phone #1 |
| `./zenophone.sh phone logs 1` | View Android container logs for Phone #1 |
| `./zenophone.sh phone rm 1 --wipe` | Remove Phone #1 and factory-reset its `/data` volume |
| `./zenophone.sh panel connect` | Re-connect running Redroid ADB ports to `ws-scrcpy` |
| `./zenophone.sh attach-webrtc --port 5555 --id zenophone-1` | Install `WebrtcPhone-Android` APK (Root/Shizuku) onto Redroid |
| `./zenophone.sh install-apk ./app.apk 1` | Install any local APK onto Phone #1 |
| `./zenophone.sh ssh` | SSH directly into the KVM Ubuntu mini-VM |
| `./zenophone.sh vm destroy` | Reset the KVM mini-VM disk cleanly |

---

## Device Spoofing Profiles

Edit `.env` (`PHONE_PROFILE=pixel7pro`) or pass `--profile <name>`:

- `pixel7pro` — Google Pixel 7 Pro (default)
- `s23ultra` — Samsung Galaxy S23 Ultra (`SM-S918B`)
- `xiaomi14` — Xiaomi 14 (`23127PN0CG`)
- `oneplus11` — OnePlus 11 5G (`CPH2449`)

You can add your own profiles in [`profiles/`](profiles/).

---

## Switching Between GApps and MicroG

Because **MindTheGapps** and **MicroG** both provide `com.google.android.gms`, they cannot be installed simultaneously inside the same Android system partition:

- **Google Play Store (default):** keep `REDROID_VARIANT=full` in `.env`.
- **MicroG (lightweight):** set `REDROID_VARIANT=microg` in `.env`, then run `./zenophone.sh up` (uses `android12-microg` image + automatically installs `microG GmsCore` and `FakeStore` APKs post-boot).

---

## Troubleshooting

- **First boot takes a few minutes:** On the very first `./zenophone.sh up`, QEMU downloads Ubuntu 22.04 Cloud Image (~650 MB), installs `docker.io` + `linux-modules-extra` + `binder_linux` inside the VM, and pulls/builds the Redroid image. Subsequent boots take ~20–30 seconds.
- **No device showing in `ws-scrcpy` (Port 8000):** Run `./zenophone.sh panel connect` and refresh the browser tab.
- **Check VM kernel / binder:** Run `./zenophone.sh vm status` or `./zenophone.sh ssh` -> `ls -la /dev/binder* /dev/hwbinder /dev/vndbinder`.
- **Disk space tight in Codespaces (32 GB limit):** Prebuild the image using the GitHub Actions workflow instead of building locally inside the VM, and keep 1–2 phones active at a time.
- **Codespaces auto-sleep:** GitHub Codespaces pauses after ~30 minutes of inactivity. When you reopen your Codespace, just run `./zenophone.sh up` — your installed Android apps and data remain preserved in persistent volumes!
