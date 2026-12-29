import { Hono } from 'hono';
import type { HonoEnv } from './types.ts';
import { siteAccessGateMiddleware } from './lib/site-gate.ts';
import { publicRoutes } from './routes/public.ts';
import { adminRoutes } from './routes/admin.ts';
import { bambuSyncRoutes } from './routes/bambu.ts';

export function createApp(): Hono<HonoEnv> {
  const app = new Hono<HonoEnv>();

  app.use('*', siteAccessGateMiddleware);

  app.use('/api/*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    if (new URL(c.req.url).protocol === 'https:') {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  });

  app.use('/api/admin/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.use('/api/sync/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.use('/api/public/quotes/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      service: 'cv3dp-api',
      environment: c.env.ENVIRONMENT ?? 'unknown',
      timestamp: new Date().toISOString(),
    });
  });

  app.route('/api/public', publicRoutes);
  app.route('/api/admin', adminRoutes);
  app.route('/api/sync/bambu', bambuSyncRoutes);

  app.all('/api/*', (c) => c.json({ error: 'API endpoint not found.' }, 404));

  app.onError((err, c) => {
    console.error('Unhandled API error:', err);
    return c.json({ error: 'An unexpected server error occurred.' }, 500);
  });

  // Fallback to Workers Static Assets if invoked for a non-API path.
  app.all('*', (c) => {
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text('Not found', 404);
  });

  return app;
}
