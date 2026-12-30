import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Env, HonoEnv } from '../types.ts';
import {
  constantTimeEqual,
  getRequiredSessionSecret,
  hashIp,
  sha256Hex,
} from './crypto.ts';
import { checkRateLimit } from './rate-limit.ts';

const SITE_GATE_COOKIE = 'cv3dp_site_access';
const SITE_GATE_DURATION_SECONDS = 60 * 60 * 24 * 7; // 7 days
const encoder = new TextEncoder();

export function isSiteGateEnabled(env: Pick<Env, 'SITE_ACCESS_PASSWORD'>): boolean {
  return Boolean(env.SITE_ACCESS_PASSWORD?.trim());
}

async function computeSiteGateCookieValue(env: Env): Promise<string> {
  const password = env.SITE_ACCESS_PASSWORD?.trim() ?? '';
  const secret = getRequiredSessionSecret(env);
  return sha256Hex(`cv3dp-site-gate:${secret}:${password}`);
}

async function constantTimeStringMatch(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  return constantTimeEqual(encoder.encode(ha), encoder.encode(hb));
}

function sanitizeNextPath(raw: string | null | undefined): string {
  const candidate = (raw ?? '/').trim();
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/__site-')) {
    return '/';
  }
  return candidate.slice(0, 500);
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderSiteGateHtml(nextPath: string, errorMessage?: string): string {
  const safeNext = escapeHtmlAttr(sanitizeNextPath(nextPath));
  const errBlock = errorMessage
    ? `<div class="err" role="alert">${escapeHtmlAttr(errorMessage)}</div>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="theme-color" content="#0d8a82" />
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E%3Cstop offset='0%25' stop-color='%230e9990'/%3E%3Cstop offset='100%25' stop-color='%230a7b8a'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='64' height='64' rx='15' fill='url(%23g)'/%3E%3Cg transform='translate(12,12) scale(1.6667)' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 2.5L20.5 7.25v9.5L12 21.5l-8.5-4.75v-9.5L12 2.5z'/%3E%3Cpath d='M12 12l8.5-4.75M12 12v9.5M12 12L3.5 7.25'/%3E%3C/g%3E%3C/svg%3E" />
  <title>Private Preview — Comox Valley 3D Printing</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: linear-gradient(145deg, #e7f7f7 0%, #f2f9fd 55%, #fff5ee 100%);
      color: #0f2438;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .card {
      width: 100%;
      max-width: 400px;
      background: #ffffff;
      border: 1px solid rgba(15, 36, 56, 0.08);
      border-radius: 22px;
      padding: 28px 24px;
      box-shadow: 0 18px 40px rgba(15, 36, 56, 0.1);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 16px;
    }
    .logo {
      width: 38px;
      height: 38px;
      border-radius: 12px;
      background: linear-gradient(135deg, #0e9990 0%, #0a7b8a 100%);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    h1 {
      margin: 0;
      font-size: 1.25rem;
      line-height: 1.25;
    }
    .sub {
      margin: 4px 0 0;
      font-size: 0.85rem;
      color: #475d73;
    }
    p.desc {
      margin: 0 0 18px;
      font-size: 0.9rem;
      line-height: 1.5;
      color: #475d73;
    }
    label {
      display: block;
      font-size: 0.82rem;
      font-weight: 600;
      margin-bottom: 6px;
      color: #0f2438;
    }
    input[type="password"] {
      width: 100%;
      padding: 12px 14px;
      border-radius: 12px;
      border: 1px solid rgba(15, 36, 56, 0.18);
      font-size: 1rem;
      color: #0f2438;
      background: #f8fbfd;
      outline: none;
    }
    input[type="password"]:focus {
      border-color: #0d8a82;
      box-shadow: 0 0 0 3px #e2f5f4;
      background: #fff;
    }
    button {
      margin-top: 14px;
      width: 100%;
      padding: 12px 16px;
      border: none;
      border-radius: 999px;
      background: linear-gradient(135deg, #0e9990 0%, #0a7b8a 100%);
      color: #ffffff;
      font-size: 0.95rem;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 6px 18px rgba(13, 138, 130, 0.24);
    }
    button:hover { filter: brightness(1.04); }
    .err {
      margin-bottom: 14px;
      padding: 10px 12px;
      border-radius: 12px;
      background: #fef0f0;
      color: #b4232c;
      border: 1px solid #f8c5c8;
      font-size: 0.85rem;
      font-weight: 500;
    }
    .foot {
      margin-top: 16px;
      font-size: 0.78rem;
      color: #6b8094;
      text-align: center;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <span class="logo" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 2.5L20.5 7.25v9.5L12 21.5l-8.5-4.75v-9.5L12 2.5z" />
          <path d="M12 12l8.5-4.75" /><path d="M12 12v9.5" /><path d="M12 12L3.5 7.25" />
        </svg>
      </span>
      <div>
        <h1>Comox Valley 3D Printing</h1>
        <div class="sub">Private Preview Access</div>
      </div>
    </div>
    <p class="desc">This preview site is password-protected while under review. Enter the access password to continue.</p>
    ${errBlock}
    <form method="post" action="/__site-auth">
      <input type="hidden" name="next" value="${safeNext}" />
      <label for="site-password">Access Password</label>
      <input id="site-password" name="password" type="password" autocomplete="current-password" autofocus required />
      <button type="submit">Unlock Preview</button>
    </form>
    <div class="foot">Courtenay, BC · Private Staging Environment</div>
  </main>
</body>
</html>`;
}

async function hasValidSiteAccess(c: Context<HonoEnv>): Promise<boolean> {
  const expectedPassword = c.env.SITE_ACCESS_PASSWORD?.trim() ?? '';
  if (!expectedPassword) return true;

  const cookieVal = getCookie(c, SITE_GATE_COOKIE);
  if (cookieVal) {
    const expectedCookie = await computeSiteGateCookieValue(c.env);
    if (constantTimeEqual(encoder.encode(cookieVal), encoder.encode(expectedCookie))) {
      return true;
    }
  }

  const authHeader = c.req.header('authorization') ?? '';
  const basicMatch = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authHeader.trim());
  if (basicMatch) {
    try {
      const decoded = atob(basicMatch[1]!);
      const colonIdx = decoded.indexOf(':');
      const suppliedPw = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;
      if (await constantTimeStringMatch(suppliedPw, expectedPassword)) {
        return true;
      }
    } catch {
      // Ignore malformed Basic header
    }
  }

  const headerPw = c.req.header('x-site-access-password')?.trim() ?? '';
  if (headerPw.length > 0 && (await constantTimeStringMatch(headerPw, expectedPassword))) {
    return true;
  }

  return false;
}

export const siteAccessGateMiddleware: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (!isSiteGateEnabled(c.env)) {
    await next();
    return;
  }

  const url = new URL(c.req.url);
  const pathname = url.pathname;

  // Always prevent indexing on password-gated environments
  c.header('X-Robots-Tag', 'noindex, nofollow');

  if (pathname === '/api/health') {
    await next();
    return;
  }

  if (pathname === '/__site-logout' && c.req.method.toUpperCase() === 'POST') {
    deleteCookie(c, SITE_GATE_COOKIE, { path: '/' });
    return c.redirect('/', 303);
  }

  if (pathname === '/__site-auth' && c.req.method.toUpperCase() === 'POST') {
    const ipSalt = getRequiredSessionSecret(c.env);
    const ipH = await hashIp(c.req.raw, ipSalt);
    const rl = await checkRateLimit(c.env.DB, `site_gate:${ipH}`, 15, 900);
    if (!rl.allowed) {
      return c.html(
        renderSiteGateHtml('/', 'Too many password attempts. Please wait 15 minutes.'),
        429,
        { 'Cache-Control': 'no-store' },
      );
    }

    let password = '';
    let nextPath = '/';
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    try {
      if (contentType.includes('application/json')) {
        const body = (await c.req.json()) as { password?: unknown; next?: unknown };
        password = typeof body.password === 'string' ? body.password : '';
        nextPath = sanitizeNextPath(typeof body.next === 'string' ? body.next : '/');
      } else {
        const form = await c.req.parseBody();
        password = typeof form.password === 'string' ? form.password : '';
        nextPath = sanitizeNextPath(typeof form.next === 'string' ? form.next : '/');
      }
    } catch {
      return c.html(renderSiteGateHtml('/', 'Invalid request.'), 400, {
        'Cache-Control': 'no-store',
      });
    }

    const expectedPassword = c.env.SITE_ACCESS_PASSWORD?.trim() ?? '';
    const ok = password.length > 0 && (await constantTimeStringMatch(password, expectedPassword));
    if (!ok) {
      return c.html(
        renderSiteGateHtml(nextPath, 'Incorrect password. Please try again.'),
        401,
        { 'Cache-Control': 'no-store' },
      );
    }

    const cookieValue = await computeSiteGateCookieValue(c.env);
    setCookie(c, SITE_GATE_COOKIE, cookieValue, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: url.protocol === 'https:',
      path: '/',
      maxAge: SITE_GATE_DURATION_SECONDS,
    });
    return c.redirect(nextPath, 303);
  }

  if (await hasValidSiteAccess(c)) {
    await next();
    if (pathname.startsWith('/api/')) {
      c.header('Cache-Control', 'private, no-store');
    }
    return;
  }

  if (pathname.startsWith('/api/')) {
    return c.json(
      { error: 'Site access password required.' },
      401,
      { 'Cache-Control': 'no-store' },
    );
  }

  const target = sanitizeNextPath(`${pathname}${url.search}`);
  return c.html(renderSiteGateHtml(target), 401, {
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
  });
};
