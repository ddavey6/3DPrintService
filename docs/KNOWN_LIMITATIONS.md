# Known Limitations (Stage 2)

1. **Direct 3D File Uploads & Preview Not Yet Active:** Stage 2 accepts external model links and optional known grams/print time. Private `.stl`/`.3mf`/`.obj`/`.step` uploads via the owner's 5 TB Google Drive, interactive Three.js 3D preview, sliced `.gcode.3mf` parser, and `Tesseract.js` screenshot OCR arrive in **Stage 3**.
2. **SpoolmanDB Retail Prices & Official Bambu SKUs Intentionally Blank:** Seeded Bambu Lab entries include genuine names, material types, swatches, and nominal/empty spool weights, while Canadian retail replacement prices, SKUs, supplier URLs, and official Bambu colour codes are left empty/null until entered or imported by the owner.
3. **Passkey (Face ID) UI Not Yet Active:** Password login (PBKDF2-SHA256) is active; WebAuthn Passkey enrollment is deferred.
4. **Email & Phone Push Notifications Not Yet Active:** Brevo free email and `ntfy` phone push notifications are scheduled for **Stage 4**.
5. **Cloudflare Production Deployment Pending:** No remote Cloudflare Worker or D1 database has been created yet; verification runs against local Wrangler D1 + Vite build.
6. **Legal/Tax Defaults Are Informational:** GST (5%) and BC PST (7%) default to `OFF` pending owner confirmation with an accountant / BC Ministry of Finance / City of Courtenay.
7. **Bambu Lab Automatic Sync Unverified:** Printer monitoring and RFID sync remain deferred to the **Stage 5 PoC** against the owner's actual X2D + AMS 2 Pro and A1 Mini firmware.
