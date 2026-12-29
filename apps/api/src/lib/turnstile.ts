import type { Env } from '../types.ts';

export interface TurnstileVerificationResult {
  success: boolean;
  bypassed?: boolean;
  error?: string;
}

export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp: string,
  env: Env,
): Promise<TurnstileVerificationResult> {
  // Explicit local-only bypass: never active in un-gated staging or production.
  if (env.ENVIRONMENT === 'local' && env.TURNSTILE_BYPASS_LOCAL === 'true') {
    return { success: true, bypassed: true };
  }

  // Password-gated staging preview bypass when Turnstile keys have not yet been configured.
  if (
    env.ENVIRONMENT === 'staging' &&
    Boolean(env.SITE_ACCESS_PASSWORD?.trim()) &&
    !env.TURNSTILE_SECRET_KEY?.trim()
  ) {
    return { success: true, bypassed: true };
  }

  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return {
      success: false,
      error: 'Bot verification is not configured on this server.',
    };
  }

  const cleanedToken = token?.trim();
  if (!cleanedToken) {
    return {
      success: false,
      error: 'Please complete the bot verification check before submitting.',
    };
  }

  try {
    const body = new URLSearchParams({
      secret,
      response: cleanedToken,
      remoteip: remoteIp,
    });
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      return { success: false, error: 'Bot verification service returned an error.' };
    }
    const payload = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!payload.success) {
      return { success: false, error: 'Bot verification failed. Please try again.' };
    }
    return { success: true };
  } catch {
    return { success: false, error: 'Unable to reach bot verification service.' };
  }
}
