# ZenoPhone Studio v2.0 — AI-Powered Multi-Node Cloud Phone & Real Device Fleet

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/rahuluv/zenophone)

**ZenoPhone Studio** is a 100% open-source, self-hosted **Cloud Phone & Real Android Fleet Control Plane** built to run and rotate full-modified Android 12 phones effortlessly across **GitHub Codespaces**, **Oracle Cloud Always-Free ARM64**, **Ubuntu/Docker VPS**, and **Real Physical Android Devices** — with a **built-in MCP Server (`/mcp`, 21 tools)** and **AI Vision Copilot**.

---

## Key Capabilities

- **100% Custom Top-Notch Web Studio (Port `3000`):** Dark obsidian dashboard with native **`scrcpy-server-v5.2` H.264 WebCodecs `<canvas>` streaming** (with automatic PNG fallback) — zero ugly third-party iframes, works smoothly behind GitHub Codespaces HTTPS without UDP!
- **Multi-Server Fleet & Smart Node Rotation:**
  - Combine **GitHub Codespaces** (`x86_64` KVM mini-VM), **Oracle Cloud Always-Free ARM64 (`VM.Standard.A1.Flex`, 4 OCPU / 24 GB RAM)**, **Ubuntu Docker VPS**, and **Local PC Real-Phone USB Bridges** into **one dashboard** via **Outbound Reverse WSS Tunnel** (zero inbound ports needed!).
  - **Auto-Rotate Placement** (`auto` least-loaded or `round-robin`) and **1-Click Cross-Server Phone Rotation** with compressed `/data` snapshots.
- **Full-Modified Android 12 Images (`x86_64` + Native `arm64`):**
  - **Google Play Store (MindTheGapps)** or **MicroG** (`REDROID_VARIANT=microg`)
  - **Magisk Root (Zygisk-ready)** + **Widevine DRM L3** + **`libndk` ARM/ARM64 Translation** (on `x86_64`)
  - **Device Fingerprint Spoofing** (`Pixel 7 Pro`, `Galaxy S23 Ultra`, `Xiaomi 14`, `OnePlus 11`, plus custom profile creator in UI)
- **Real Physical Android Phones:**
  - Connect via **Android 11+ Wireless Debugging (`adb pair` 6-digit code)** right inside the UI, **Direct TCP ADB**, or **PC USB Relay Bridge (`apps/node-agent`)** to control real phones alongside virtual Redroid phones!
- **First-Class MCP Server (`/mcp` + `stdio`) & Built-In AI Copilot:**
  - Connect **Antigravity, Claude Desktop, Cursor, or any MCP client** with 1-click JSON config in **AI & MCP Hub**.
  - **21 MCP Tools:** `fleet_status`, `create_phone`, `add_real_phone`, `rotate_phone`, `phone_screenshot` (multimodal PNG), `phone_ui_tree` (compact clickable UI hierarchy), `phone_tap` (coordinates or text/elementId), `phone_swipe`, `phone_type`, `phone_key`, `phone_open_app`, `phone_shell`, `phone_set_environment` (GPS/Proxy), `group_sync_action`, and more!
  - **Built-In AI Copilot (BYOK):** Use Google Gemini, OpenAI, Anthropic, or Ollama directly inside Phone Studio with live tap-ripple overlays & Stop button.
- **Master-Slave Group Sync:** Control 1 Master phone and mirror normalized taps, swipes, keys, typing, and batch APK installs across all selected virtual & real phones!

---

## Quick Start (GitHub Codespaces)

1. Open your Codespace: https://codespaces.new/rahuluv/zenophone *(4-core / 16 GB RAM recommended)*
2. Run:
   ```bash
   ./zenophone.sh up
   ```
   *(Already have Redroid running in your Codespace? Just run `git pull && ./zenophone.sh studio start`!)*
3. Open **Port `3000` (`ZenoPhone Studio UI + MCP`)** from the Codespaces **Ports** tab!

---

## Connecting Extra Servers (Oracle Cloud ARM64 / Codespaces / Real-Phone PC)

1. Open **ZenoPhone Studio -> Nodes & Rotation -> + Add Cloud / Local Server**.
2. Choose **Oracle Cloud ARM64**, **GitHub Codespace**, **Ubuntu Docker VPS**, or **Real-Phone USB PC Bridge**.
3. Copy the generated **1-line join command** and run it on that server/PC — it connects automatically over outbound WSS and joins your rotating phone pool!

### Always-On 24×7 Hub on Oracle Cloud Free Tier (Optional)
Run ZenoPhone Hub 24×7 on an Oracle Cloud Always-Free VM (`4 OCPU / 24 GB RAM`) so all your GitHub Codespaces, VPSs, and home Real-Phone PCs stay linked to one permanent dashboard:

```bash
git clone https://github.com/rahuluv/zenophone.git && cd zenophone
cp .env.example .env   # set ZENOPHONE_ADMIN_PASSWORD & ZENOPHONE_PUBLIC_URL
docker compose -f docker-compose.hub.yml up -d
```

---

## Connecting AI via MCP (Antigravity / Claude / Cursor)

Open **AI & MCP Hub** inside ZenoPhone Studio and copy the ready-made JSON config:

```json
{
  "mcpServers": {
    "zenophone": {
      "url": "https://<your-zenophone-url>/mcp",
      "headers": {
        "Authorization": "Bearer zp_live_..."
      }
    }
  }
}
```

Or run locally via stdio:
```bash
npm run mcp:stdio
```
