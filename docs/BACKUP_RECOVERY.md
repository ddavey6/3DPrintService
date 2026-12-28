# Backup & Recovery

## Automatic Cloudflare D1 Time Travel (Free Tier)

- Cloudflare D1 Free automatically keeps **7 days** of point-in-time recovery history (Time Travel) at $0 cost.
- Check current bookmark or restore:
  ```bash
  npx wrangler d1 time-travel info cv3dp-db-prod --env production
  npx wrangler d1 time-travel restore cv3dp-db-prod --env production --timestamp=<ISO_TIMESTAMP>
  ```

## Manual SQL Dump Backups

Export a full logical SQL backup regularly (recommended monthly and before schema migrations):

```bash
npx wrangler d1 export cv3dp-db-prod --env production --remote --output=backup-cv3dp-YYYY-MM-DD.sql
```

Store backups privately in your encrypted password manager or a private non-shared folder in Google Drive — **never commit database backups to GitHub**.

## Local Recovery Drill

To verify a backup file:

```bash
npx wrangler d1 execute cv3dp-db-local --local --file=backup-cv3dp-YYYY-MM-DD.sql
```

*(In Stage 6/7, we will also add a 1-click JSON export inside Admin Settings.)*
