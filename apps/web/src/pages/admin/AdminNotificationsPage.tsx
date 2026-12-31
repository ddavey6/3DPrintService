import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, type AdminNotificationsResponse } from '../../api/client.ts';
import { IconBell } from '../../components/Icons.tsx';

function statusBadgeClass(status: string): string {
  if (status === 'sent') return 'badge-ok';
  if (status === 'failed') return 'badge-danger';
  if (status === 'skipped_deduped') return 'badge-accent';
  return 'badge-warn';
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function detectDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone (Home Screen)';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android Phone';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac';
  return 'Web Browser';
}

function isIosNonStandalone(): boolean {
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  if (!isIos) return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  const standaloneMedia = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  return !(nav.standalone === true || standaloneMedia);
}

export function AdminNotificationsPage() {
  const [data, setData] = useState<AdminNotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [channel, setChannel] = useState<'email' | 'push' | 'both'>('both');
  const [toEmail, setToEmail] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  // Native Web Push browser state
  const [pushSupported] = useState(
    () =>
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window,
  );
  const [iosNeedsHomeScreen] = useState(() => (typeof window !== 'undefined' ? isIosNonStandalone() : false));
  const [thisDeviceSubscribed, setThisDeviceSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listNotifications();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notification logs.');
    } finally {
      setLoading(false);
    }
  }, []);

  const checkLocalPushState = useCallback(async () => {
    if (!pushSupported) return;
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      if (!reg) {
        setThisDeviceSubscribed(false);
        return;
      }
      const sub = await reg.pushManager.getSubscription();
      setThisDeviceSubscribed(Boolean(sub));
    } catch {
      setThisDeviceSubscribed(false);
    }
  }, [pushSupported]);

  useEffect(() => {
    void loadData();
    void checkLocalPushState();
  }, [loadData, checkLocalPushState]);

  const handleEnablePush = async () => {
    if (!data?.providers.webPushPublicKey) {
      setError('Web Push VAPID keys are not configured on the server yet.');
      return;
    }
    setPushBusy(true);
    setPushMsg(null);
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setError(
          permission === 'denied'
            ? 'Notifications are blocked for this site in your browser/iPhone Settings. Allow notifications and try again.'
            : 'Notification permission was dismissed.',
        );
        return;
      }

      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(data.providers.webPushPublicKey),
        });
      }

      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('Browser did not return valid push subscription keys.');
      }

      await api.subscribeWebPush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        deviceLabel: detectDeviceLabel(),
      });

      setThisDeviceSubscribed(true);
      setPushMsg('Push notifications enabled on this device! Tap "Send Test Push" below to verify.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enable push notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushMsg(null);
    setError(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        await api.unsubscribeWebPush(endpoint).catch(() => undefined);
      }
      setThisDeviceSubscribed(false);
      setPushMsg('Push notifications disabled on this device.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disable push notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleRemoveDevice = async (id: number) => {
    setError(null);
    try {
      await api.deletePushDevice(id);
      await loadData();
      await checkLocalPushState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove push device.');
    }
  };

  const handleTest = async (e: FormEvent) => {
    e.preventDefault();
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await api.sendTestNotification({
        channel,
        toEmail: toEmail.trim() || undefined,
      });
      const summaryParts = Object.entries(res.results).map(
        ([k, v]) => `${k}: ${v.status}${v.error ? ` (${v.error})` : ''}`,
      );
      setTestResult(`Test dispatched — ${summaryParts.join(' · ')}`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test notification failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleQuickTestPush = async () => {
    setTesting(true);
    setTestResult(null);
    setPushMsg(null);
    setError(null);
    try {
      const res = await api.sendTestNotification({ channel: 'push' });
      const pushRes = res.results.push;
      setPushMsg(
        pushRes?.status === 'sent'
          ? 'Test push sent! Check your lock screen or notification banner.'
          : `Test push result: ${pushRes?.status ?? 'unknown'}${pushRes?.error ? ` (${pushRes.error})` : ''}`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test push failed.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="stack-lg">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h1>Notifications</h1>
          <p className="small muted">
            Manage native iPhone &amp; browser push alerts ($0, no third-party app required) and free Brevo email.
          </p>
        </div>
        <Link to="/admin/settings" className="btn btn-secondary btn-sm">
          Edit Templates
        </Link>
      </div>

      {error && <div className="callout callout-danger small">{error}</div>}

      {data && (
        <div className="grid-2">
          <div className="panel stack-sm">
            <div className="row-between">
              <strong className="small">Native iPhone &amp; Browser Push</strong>
              <span
                className={`badge ${
                  data.providers.webPushConfigured && data.providers.webPushDeviceCount > 0
                    ? 'badge-ok'
                    : data.providers.webPushConfigured
                      ? 'badge-sky'
                      : 'badge-warn'
                }`}
              >
                {data.providers.webPushConfigured
                  ? data.providers.webPushDeviceCount > 0
                    ? `${data.providers.webPushDeviceCount} Device${data.providers.webPushDeviceCount === 1 ? '' : 's'} Active`
                    : 'Ready — Enable Below'
                  : 'Unconfigured'}
              </span>
            </div>

            {iosNeedsHomeScreen ? (
              <p className="xsmall muted">
                On iPhone, open <strong>CV3DP</strong> from your <strong>Home Screen icon</strong> (not regular Safari), then tap the enable button here to receive lock-screen push alerts.
              </p>
            ) : !pushSupported ? (
              <p className="xsmall muted">
                This browser does not support Web Push notifications. Open this page from your iPhone Home Screen icon or a desktop browser (Chrome, Edge, Safari, Firefox).
              </p>
            ) : (
              <div className="row" style={{ gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
                {!thisDeviceSubscribed ? (
                  <button
                    id="enable-web-push-btn"
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={pushBusy || !data.providers.webPushConfigured}
                    onClick={() => void handleEnablePush()}
                  >
                    {pushBusy ? 'Enabling...' : 'Enable Push on This Device'}
                  </button>
                ) : (
                  <>
                    <button
                      id="quick-test-push-btn"
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={testing}
                      onClick={() => void handleQuickTestPush()}
                    >
                      {testing ? 'Sending...' : 'Send Test Push'}
                    </button>
                    <button
                      id="disable-web-push-btn"
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={pushBusy}
                      onClick={() => void handleDisablePush()}
                    >
                      {pushBusy ? 'Disabling...' : 'Disable on This Device'}
                    </button>
                  </>
                )}
              </div>
            )}

            {pushMsg && <div className="callout callout-info xsmall">{pushMsg}</div>}

            {data.pushDevices.length > 0 && (
              <div className="stack-sm" style={{ marginTop: '6px' }}>
                <span className="xsmall muted" style={{ fontWeight: 600 }}>Subscribed Devices</span>
                {data.pushDevices.map((d) => (
                  <div
                    key={d.id}
                    className="panel-subtle row-between"
                    style={{ padding: '8px 10px', gap: '8px', flexWrap: 'wrap' }}
                  >
                    <div>
                      <div className="small" style={{ fontWeight: 600 }}>{d.deviceLabel}</div>
                      <div className="xsmall muted">
                        {d.endpointHost}
                        {d.lastSuccessAt
                          ? ` · Last sent ${new Date(d.lastSuccessAt).toLocaleString('en-CA')}`
                          : ' · Ready'}
                      </div>
                      {d.lastError && <div className="xsmall" style={{ color: 'var(--color-danger)' }}>{d.lastError}</div>}
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void handleRemoveDevice(d.id)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}

            <p className="xsmall muted">
              Runs directly on Cloudflare Workers ($0 forever, no third-party app).
              {data.providers.ntfyConfigured ? ' Backup ntfy.sh channel is also configured.' : ''}
            </p>
          </div>

          <div className="panel stack-sm">
            <div className="row-between">
              <strong className="small">Brevo Email (Free Tier)</strong>
              <span className={`badge ${data.providers.brevoConfigured ? 'badge-ok' : 'badge-warn'}`}>
                {data.providers.brevoConfigured ? 'Configured' : 'Unconfigured'}
              </span>
            </div>
            <div className="stat-value" style={{ fontSize: '1.5rem' }}>
              {data.providers.brevoSentToday} / {data.providers.brevoDailyLimit}
            </div>
            <p className="xsmall muted">
              Emails sent today (UTC). Safety soft cap stops sending at {data.providers.brevoSoftCap}/day so you are never billed.
              {data.providers.brevoSenderEmail
                ? ` Sender: ${data.providers.brevoSenderEmail}.`
                : ' Add BREVO_API_KEY and BREVO_SENDER_EMAIL secrets whenever you are ready to enable emails.'}
            </p>
          </div>
        </div>
      )}

      <form className="panel stack-sm" onSubmit={handleTest}>
        <div className="row" style={{ gap: '8px', alignItems: 'center' }}>
          <IconBell size={17} />
          <h2>Send Test Notification</h2>
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="test-notif-channel">Channel</label>
            <select
              id="test-notif-channel"
              className="select"
              value={channel}
              onChange={(e) => setChannel(e.target.value as 'email' | 'push' | 'both')}
            >
              <option value="both">Both (Email + Push)</option>
              <option value="push">Push Only (iPhone / Browser)</option>
              <option value="email">Email Only (Brevo)</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="test-notif-email">Override Email (optional)</label>
            <input
              id="test-notif-email"
              className="input"
              type="email"
              placeholder="Defaults to owner email"
              value={toEmail}
              onChange={(e) => setToEmail(e.target.value)}
            />
          </div>
        </div>
        {testResult && <div id="test-notif-result" className="callout callout-info small">{testResult}</div>}
        <div>
          <button id="test-notif-btn" type="submit" className="btn btn-primary btn-sm" disabled={testing}>
            {testing ? 'Sending...' : 'Send Test Notification'}
          </button>
        </div>
      </form>

      <div className="panel stack">
        <div className="row-between">
          <h2>Recent Notification Log</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadData()}>
            Refresh
          </button>
        </div>

        {loading ? (
          <p className="small muted">Loading logs...</p>
        ) : !data || data.logs.length === 0 ? (
          <p className="small muted">No notifications logged yet. Quote submissions and order updates will appear here.</p>
        ) : (
          <div className="stack-sm">
            {data.logs.map((l) => (
              <div key={l.id} className="panel-subtle stack-sm" style={{ padding: '12px', gap: '4px' }}>
                <div className="row-between" style={{ flexWrap: 'wrap', gap: '6px' }}>
                  <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                    <span className={`badge ${statusBadgeClass(l.status)}`}>{l.status}</span>
                    <span className="badge">
                      {l.channel === 'email_brevo'
                        ? 'Email (Brevo)'
                        : l.recipientTarget.startsWith('web_push')
                          ? 'Push (Device)'
                          : 'Push (ntfy)'}
                    </span>
                    <strong className="small">{l.eventType.replace(/_/g, ' ')}</strong>
                    {l.quoteNumber && (
                      <Link to={`/admin/orders?selected=${l.quoteId}`} className="mono xsmall">
                        {l.quoteNumber}
                      </Link>
                    )}
                  </div>
                  <span className="xsmall mono soft">{new Date(l.createdAt).toLocaleString('en-CA')}</span>
                </div>
                <div className="small" style={{ wordBreak: 'break-word' }}>{l.subject}</div>
                <div className="xsmall muted" style={{ wordBreak: 'break-word' }}>
                  To: {l.recipientRole} ({l.recipientTarget})
                  {l.errorMessage ? ` · ${l.errorMessage}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
