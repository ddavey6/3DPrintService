# Known Limitations (Stage 1)

1. **Direct 3D File Uploads Not Yet Active:** Stage 1 accepts external model links (MakerWorld, Printables, Thingiverse, etc.) and optional known grams/print time. Private `.stl`/`.3mf`/`.obj`/`.step` uploads via the owner's 5 TB Google Drive and interactive browser 3D preview are scheduled for **Stage 3**.
2. **Per-Spool Colour Inventory Not Yet Active:** Stage 1 shows the 12 configurable materials and pricing rates. Real physical spool inventory, CSV/Excel import, and atomic reservations arrive in **Stage 2**.
3. **Passkey (Face ID) UI Not Yet Active:** The `admin_passkeys` table is already provisioned in `0001_initial.sql`; password login (PBKDF2-SHA256) is active in Stage 1, and WebAuthn Passkey enrollment will be wired in a later stage.
4. **Email & Phone Push Notifications Not Yet Active:** Brevo free email and `ntfy` phone push notifications are scheduled for **Stage 4**. Until then, quote submissions are viewable in `/admin/quotes`.
5. **Cloudflare Production Deployment Pending:** No remote Cloudflare Worker or D1 database has been created yet; verification runs against local Wrangler D1 + Vite build.
6. **Legal/Tax Defaults Are Informational:** GST (5%) and BC PST (7%) default to `OFF` pending owner confirmation with an accountant / BC Ministry of Finance / City of Courtenay.
7. **Bambu Lab Automatic Sync Unverified:** Printer monitoring and RFID sync remain deferred to the **Stage 5 PoC** against the owner's actual X2D + AMS 2 Pro and A1 Mini firmware.
