# AI Co-Editing Guide (ChatGPT / Codex + Antigravity)

This repository (`ddavey6/3DPrintService`) is the **single source of truth** shared between **ChatGPT / OpenAI Codex** and **Antigravity**. Both tools read the same codebase, commit history, status docs (`docs/STATUS.md`, `docs/DECISION_LOG.md`), and safety rules (`AGENTS.md`).

> **Zero-Spend & Isolation Guarantee:** This workflow stays 100% on free tiers (GitHub Free + Cloudflare Workers Builds Free at `3,000` build minutes/month) and keeps `Davey Family Homeschool` completely isolated.

## How the Tools Fit Together

```text
ChatGPT / OpenAI Codex  ──┐
                          ├──►  GitHub (ddavey6/3DPrintService)  ──►  GitHub Actions CI
Antigravity             ──┘        (AGENTS.md + PR checks)                  │
                                                                            ▼
                                                           Cloudflare Workers Builds (Free)
                                                           Deploy `main` → cv3dp-api-staging
```

- **Regular ChatGPT GitHub plugin** = **read-only** (great for reading code, explaining how a feature works, and brainstorming changes).
- **OpenAI Codex** (`chatgpt.com/codex` or the ChatGPT desktop app) = **read + edit + test + open Pull Requests** on feature branches.
- **Antigravity** = edits code, runs Playwright browser QA, manages D1 migrations, and verifies live deployments.

## Step 1 — Connect ChatGPT / Codex to `ddavey6/3DPrintService` Only

1. Open the official [ChatGPT Codex Connector GitHub App](https://github.com/apps/chatgpt-codex-connector) (or connect from ChatGPT under **Settings → Plugins / Apps → GitHub**).
2. Click **Install / Configure** under your personal GitHub account.
3. Choose **Only select repositories** and pick **`ddavey6/3DPrintService`** only — do **not** select `Davey Family Homeschool` or any other repository.
4. Open [Codex](https://chatgpt.com/codex) (or the ChatGPT desktop app → **Codex**):
   - Create a Cloud environment selecting `ddavey6/3DPrintService`.
   - Use setup command:
     ```bash
     pnpm install --frozen-lockfile
     ```
   - Codex automatically reads `AGENTS.md` from the repo root for all project rules, test commands, and code review guardrails.

*(Optional: you can also turn on automatic PR code review in Codex settings for `ddavey6/3DPrintService` so PRs opened by either tool get checked against the **Code Review Rules** in `AGENTS.md`.)*

## Step 2 — Auto-Deploy Merged PRs to Staging (Cloudflare Workers Builds, Free)

So changes merged from ChatGPT/Codex (or Antigravity) update your password-protected staging site automatically without needing manual CLI deploys:

1. In the **Cloudflare Dashboard**, open **Workers & Pages → `cv3dp-api-staging` → Settings → Build → Connect**.
2. Authorize Cloudflare's GitHub App for **`ddavey6/3DPrintService` only**.
3. Configure these exact build settings:
   - **Production branch:** `main`
   - **Root directory:** `/`
   - **Build command:** `pnpm build`
   - **Deploy command:** `pnpm run deploy:staging`
   - **Non-production / Preview branch builds:** **OFF** *(keeps PR branches from publishing extra public preview URLs)*
4. Save. From now on, every PR merged to `main` automatically builds and deploys to `cv3dp-api-staging` — **without** touching your Worker secrets, `SITE_ACCESS_PASSWORD` gate, Google Drive storage, or `cv3dp-api-prod`.

> **Important note on database migrations:** Cloudflare Workers Builds deploys code and static assets, **not** remote D1 SQL migrations. If a PR adds a new file under `apps/api/migrations/`, run `pnpm run db:migrate:staging` (or ask Antigravity to apply it) before merging/verifying.

## Best Practices for Switching Between Tools

- **One active edit at a time:** Finish and merge (or pause) an open PR in ChatGPT/Codex before asking Antigravity to edit the same files, and vice versa.
- **Always use Pull Requests to `main`:** GitHub Actions (`.github/workflows/ci.yml`) automatically runs `typecheck`, unit tests, API tests, backup verification, and the Vite build on every PR.
- **Keep docs updated:** When either tool changes pricing defaults, schema, or deployment behavior, update `docs/STATUS.md` and `docs/DECISION_LOG.md` in the same PR.
- **Public vs. Private Repo:** `ddavey6/3DPrintService` is currently **public** (safe because zero secrets or credentials are committed). If you prefer the source code private, you can switch visibility in GitHub **Settings → Danger Zone → Change visibility** — both ChatGPT/Codex and Antigravity support private repos.
