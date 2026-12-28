export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtUnix: number;
}

export async function checkRateLimit(
  db: D1Database,
  bucketKey: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(nowSec / windowSeconds) * windowSeconds;
  const expiresAt = windowStart + windowSeconds;

  await db
    .prepare(
      `INSERT INTO rate_limit_buckets (bucket_key, window_start, request_count, expires_at)
       VALUES (?1, ?2, 1, ?3)
       ON CONFLICT (bucket_key, window_start)
       DO UPDATE SET request_count = request_count + 1`,
    )
    .bind(bucketKey, windowStart, expiresAt)
    .run();

  const row = await db
    .prepare(
      `SELECT request_count FROM rate_limit_buckets
       WHERE bucket_key = ?1 AND window_start = ?2`,
    )
    .bind(bucketKey, windowStart)
    .first<{ request_count: number }>();

  // Opportunistic lightweight cleanup of expired buckets (~1 in 20 calls)
  if (Math.random() < 0.05) {
    await db
      .prepare('DELETE FROM rate_limit_buckets WHERE expires_at < ?1')
      .bind(nowSec)
      .run();
  }

  const count = row?.request_count ?? 1;
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    resetAtUnix: expiresAt,
  };
}
