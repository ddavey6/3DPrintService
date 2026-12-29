import { useEffect, useRef, useState } from 'react';

function readDocumentTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => {
        scriptPromise = null;
        reject(new Error('Verification widget failed to load.'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error('Verification widget could not be loaded. Check your connection or ad blocker and try again.'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

interface TurnstileWidgetProps {
  enabled: boolean;
  siteKey: string;
  onTokenChange: (token: string) => void;
  resetNonce?: number;
}

export function TurnstileWidget({
  enabled,
  siteKey,
  onTokenChange,
  resetNonce = 0,
}: TurnstileWidgetProps) {
  const [theme, setTheme] = useState<'light' | 'dark'>(readDocumentTheme);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onTokenChange);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'verified' | 'expired' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  onTokenRef.current = onTokenChange;

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      setTheme(readDocumentTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!enabled || !siteKey.trim()) {
      setStatus('idle');
      setErrorMessage(null);
      return;
    }

    let cancelled = false;
    setStatus('loading');
    setErrorMessage(null);
    onTokenRef.current('');

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Ignore stale widget removal
          }
          widgetIdRef.current = null;
        }
        containerRef.current.innerHTML = '';

        const widgetId = window.turnstile.render(containerRef.current, {
          sitekey: siteKey.trim(),
          theme: theme === 'dark' ? 'dark' : 'light',
          callback: (token: string) => {
            if (cancelled) return;
            onTokenRef.current(token);
            setStatus('verified');
            setErrorMessage(null);
          },
          'expired-callback': () => {
            if (cancelled) return;
            onTokenRef.current('');
            setStatus('expired');
            setErrorMessage('Verification expired. Please verify again.');
          },
          'timeout-callback': () => {
            if (cancelled) return;
            onTokenRef.current('');
            setStatus('expired');
            setErrorMessage('Verification timed out. Please try again.');
          },
          'error-callback': () => {
            if (cancelled) return;
            onTokenRef.current('');
            setStatus('error');
            setErrorMessage('Bot verification encountered an error. Please retry.');
          },
        });
        widgetIdRef.current = widgetId;
        setStatus('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        onTokenRef.current('');
        setStatus('error');
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to load verification widget. Please retry.',
        );
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore unmount cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [enabled, siteKey, theme, retrySeq]);

  useEffect(() => {
    if (!enabled || !siteKey.trim() || resetNonce === 0) return;
    onTokenRef.current('');
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
        setErrorMessage(null);
      } catch {
        setRetrySeq((n) => n + 1);
      }
    }
  }, [enabled, siteKey, resetNonce]);

  if (!enabled || !siteKey.trim()) {
    return null;
  }

  return (
    <div
      role="group"
      aria-label="Human verification"
      aria-live="polite"
      className="stack-sm"
      data-testid="turnstile-widget"
    >
      <div className="xsmall muted" style={{ fontWeight: 600 }}>
        Quick spam protection check
      </div>
      <div ref={containerRef} />
      {status === 'loading' && (
        <span className="xsmall muted">Loading verification check...</span>
      )}
      {status === 'verified' && (
        <span className="xsmall" style={{ color: 'var(--color-ok)' }}>
          Verification complete.
        </span>
      )}
      {errorMessage && (
        <div className="callout callout-warn xsmall row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <span>{errorMessage}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setRetrySeq((n) => n + 1)}
          >
            Retry Check
          </button>
        </div>
      )}
    </div>
  );
}
