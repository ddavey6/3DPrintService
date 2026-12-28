# Private Google Drive File Storage Setup (Zero-Card Option)

Comox Valley 3D Printing stores customer 3D model files (`.stl`, `.3mf`, `.obj`, `.step`, up to `25 MB` each, max `5` files per quote, `30`-day retention) inside your **private 5 TB Google Drive** using Google Drive's REST API v3 over HTTPS — **no credit card, no Cloudflare R2 billing risk, and zero Node-only SDKs** (100% Cloudflare Workers compatible).

In **local development** (`ENVIRONMENT = "local"` without Google Drive secrets), uploads automatically fall back to chunked rows in local SQLite/D1 (`quote_file_chunks`). In **staging and production**, the API intentionally refuses direct uploads (`503`) unless all four secrets below are configured, so D1's free `500 MB` database limit is never bloated.

## One-Time Setup Steps (When Ready for Staging / Production)

1. **Create a dedicated private folder in Google Drive:**
   - Sign in to your Google Drive and create a folder named `CV3DP-Uploads-Prod` (and optionally `CV3DP-Uploads-Staging`).
   - Do **not** share it publicly. Keep sharing set to **Restricted**.
   - Copy the **Folder ID** from the browser URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`).

2. **Create a Google Cloud OAuth 2.0 Client (Free — no billing account required for Drive API):**
   - Visit Google Cloud Console → create a new project named `Comox Valley 3D Printing`.
   - Enable the **Google Drive API**.
   - Configure the **OAuth consent screen** (External, add your own Google account as a Test User — note: keep scope minimal: `https://www.googleapis.com/auth/drive.file`, which only lets the app access files *it* creates!).
   - Under **Credentials → Create Credentials → OAuth client ID → Web application**, create credentials and copy the **Client ID** and **Client Secret**.

3. **Generate a long-lived OAuth 2.0 Refresh Token:**
   - Add `https://developers.google.com/oauthplayground` as an authorized redirect URI temporarily.
   - In Google OAuth 2.0 Playground, open the gear icon → check **Use your own OAuth credentials** → enter your Client ID & Client Secret.
   - Authorize scope `https://www.googleapis.com/auth/drive.file`, exchange the authorization code, and copy the **Refresh Token**.
   - Note: While the consent screen is in **Testing** mode, Google expires refresh tokens after 7 days. Publish the consent screen to **In production** (you do not need public verification for a single personal account you click through once via "Advanced → Continue") so the refresh token stays persistent.

4. **Store secrets in Cloudflare Workers (never commit to GitHub!):**
   ```bash
   cd apps/api
   npx wrangler secret put GOOGLE_DRIVE_CLIENT_ID --env staging
   npx wrangler secret put GOOGLE_DRIVE_CLIENT_SECRET --env staging
   npx wrangler secret put GOOGLE_DRIVE_REFRESH_TOKEN --env staging
   npx wrangler secret put GOOGLE_DRIVE_FOLDER_ID --env staging
   ```
   Repeat with `--env production` using your production folder ID.

## How Retention & Cleanup Work

- Every uploaded file gets an `expires_at` timestamp **30 days** after upload.
- Owners can run `POST /api/admin/files/cleanup-expired` (deletes up to 25 expired files per invocation cleanly inside Cloudflare Workers Free CPU limits).
- Public callers **never** receive Google Drive file IDs, SHA-256 hashes, or direct download URLs — only the authenticated admin owner can download files through `GET /api/admin/quotes/:id/files/:fileId/download`.
