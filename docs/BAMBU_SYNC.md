# Bambu Lab Read-Only Sync (Stage 5)

## Current Verification Status

- **Built & Verified Locally (Simulated + Unit/API/E2E):**
  - Core MQTT normalizer, three-state `remain` guard, `home_flag & 0x80` estimator check, AMS Lite guard, `tray_weight: "0"` guard, and strict privacy stripping (`packages/core/src/bambu-sync.ts`).
  - Zero-dependency Node.js read-only MQTT 3.1.1 client (`tools/bambu-bridge/mqtt-readonly.mjs`) that **physically blocks** every command except `pushall`.
  - Outbound-only local bridge daemon (`tools/bambu-bridge/bridge.mjs`) and one-shot LAN diagnostic (`tools/bambu-bridge/poc-probe.mjs`).
  - D1 migration `0006_stage5_bambu_sync.sql`, Bearer-authenticated `/api/sync/bambu/*`, hashed bridge tokens, simulator controls, slot linking, and print-job reconciliation (`apps/api/src/routes/bambu.ts`).
  - Upgraded `/admin/printers` dashboard and compact `/admin` Dashboard printer strip.
- **Pending Live Hardware Verification (PoC):**
  - **Automatic sync has NOT yet been marked verified on physical hardware.** The dashboard displays *"PoC Ready — Awaiting First Live Test on Your X2D & A1 Mini"* until a real (non-simulated) telemetry report arrives from your local bridge. Running the simulator never flips `sync_verified_on_hardware`.

## Why Read-Only Local MQTT (Keeping Bambu Handy)?

- Bambu Lab printers expose a local TLS MQTT feed on port `8883` (`bblp` + your 8-character **LAN Access Code**) on topics `device/<serial>/report` and `device/<serial>/request`.
- **Read-only status monitoring** works in standard **Cloud Mode** or **LAN-Only Mode** — you keep Bambu Handy and Bambu Studio cloud printing working normally. Only *remote control* commands require LAN-Only + Developer Mode, which this platform intentionally does not implement.
- This site **never** opens inbound ports to your home router and **never** uploads your printer IP, Wi-Fi SSID, access code, serial number, MAC address, or BSSID to Cloudflare.

## Important AMS Telemetry Pitfalls Handled Automatically

1. **No exact grams-consumed field:** Bambu MQTT only broadcasts `remain` as a `~1%` integer estimate from spool rotation, which often reads **25–70 g higher** than a kitchen scale. Newer/higher-reliability weights (like kitchen scale `physical_weighing`, reliability `5`) are **never overwritten** by `ams_sync` (reliability `1`).
2. **Three-state `remain`:**
   - Absent `remain` + empty `tray_type` = **empty slot** (never treated as `0%`).
   - `remain: -1` = **untagged / third-party spool** (shown with a manual spool picker instead of creating duplicate spools).
   - `remain: 0..100` = **AMS estimate** (used only when `home_flag & 0x80` is enabled and not AMS Lite).
3. **AMS Lite permanent `100%`:** Ignored whenever AMS Lite is detected so spools are never falsely reset to full.
4. **`tray_weight: "0"`:** Non-Bambu spools report `"0"` nominal weight; we never compute `remain % × 0 g`.
5. **Spool removal preservation:** Removing a spool from the AMS moves its record to `storage_shelf` and strictly preserves its `remaining_g` and `reserved_g`.
6. **Duplicate `FINISH` protection:** Each print job is keyed by `external_job_key`, and operating hours only increment once (`hours_recorded = 1`).
7. **Double-deduction protection:** Reconciling a `business` print job linked to an order whose reservation is already `consumed` skips deducting filament a second time.

## Quick 2-Minute Hardware PoC Check (On Your Home Network)

Run this **once** on a home Windows PC or Mac (Node.js 22+) on the same Wi-Fi/LAN as your X2D or A1 Mini. It only reads one status snapshot and exits — it sends zero print commands. Multiple **AMS 2 Pro** units (up to 4 units / 16 slots) are automatically mapped to Slots 1–16.

1. On the printer touchscreen, open **Settings → Network** (or **LAN Only / Access Code**) to note its **LAN IP**, **Serial Number**, and **8-character Access Code**.
2. Run in **Windows PowerShell** (or macOS/Linux terminal):

```powershell
node tools/bambu-bridge/poc-probe.mjs --ip 192.168.1.50 --serial YOUR_SERIAL --access-code YOUR_8CHAR_CODE --printer X2D --save-sanitized-fixture x2d-sample.json
```

Repeat with `--printer A1_MINI` for your A1 Mini. The saved fixture automatically strips `ip`, `wifi`, `access_code`, `dev_id`, `serial`, `ssid`, `bssid`, and `mac`.

## Running the Outbound-Only Bridge Daemon

1. In `/admin/printers`, create a **Bridge Token** and copy the one-time `cv3dp_b_...` string.
2. Copy the example config (already gitignored — **never commit `bridge.config.json`**):

```powershell
Copy-Item tools/bambu-bridge/bridge.config.example.json tools/bambu-bridge/bridge.config.json
```

3. Fill in your site URL (`https://cv3dp-api-staging.ddavey6.workers.dev` for staging, or your production URL later), `bridgeToken`, `siteAccessPassword` (required only while staging is password-locked; leave `""` on production), and printer LAN settings.
4. Start the bridge:

```powershell
node tools/bambu-bridge/bridge.mjs tools/bambu-bridge/bridge.config.json
```

## Hardware Cost Options

- **\$0/month:** Run `bridge.mjs` on an existing home PC/Mac whenever you are printing. When the PC or printers are offline, the dashboard honestly marks sync health as `Stale` (5–30 min) or `Offline` (>30 min), and manual inventory + **Log Manual Print** continue working seamlessly.
- **Optional low-cost always-on (~CA\$25–30 one-time, ~\$0.20/mo electricity):** Run Node.js + `bridge.mjs` on a Raspberry Pi Zero 2 W on your home LAN. (Do **not** buy anything unless you want 24/7 monitoring.)

## Security Model

- Bridge routes (`/api/sync/bambu/push`, `/api/sync/bambu/error`) require a **hashed Bearer token** (SHA-256 stored in `bridge_tokens`, plaintext shown once, revocable anytime) and are rate-limited to `120/min` per token.
- Zero secrets, LAN IPs, or Wi-Fi metadata are persisted in D1 or returned to browsers.
- `bridge.config.json` is listed in `.gitignore`.
- No cloud polling, no inbound port forwarding, no third-party SaaS charges (`\$0`).
