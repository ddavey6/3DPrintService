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

export function AdminNotificationsPage() {
  const [data, setData] = useState<AdminNotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [channel, setChannel] = useState<'email' | 'push' | 'both'>('both');
  const [toEmail, setToEmail] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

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

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
      const summaryParts = Object.entries(res.results).map(([k, v]) => `${k}: ${v.status}${v.error ? ` (${v.error})` : ''}`);
      setTestResult(`Test dispatched — ${summaryParts.join(' · ')}`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test notification failed.');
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
            Monitor free Brevo transactional email (300/day free cap) and iPhone <code>ntfy</code> push alerts.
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
              {data.providers.brevoSenderEmail ? ` Sender: ${data.providers.brevoSenderEmail}.` : ' Add BREVO_API_KEY and BREVO_SENDER_EMAIL secrets to enable.'}
            </p>
          </div>

          <div className="panel stack-sm">
            <div className="row-between">
              <strong className="small">iPhone Push (ntfy.sh Free)</strong>
              <span className={`badge ${data.providers.ntfyConfigured ? 'badge-ok' : 'badge-warn'}`}>
                {data.providers.ntfyConfigured ? 'Configured' : 'Unconfigured'}
              </span>
            </div>
            <div className="small mono soft">{data.providers.ntfyServerUrl}</div>
            <p className="xsmall muted">
              Install the free <code>ntfy</code> iOS app and subscribe to your private unguessable <code>NTFY_TOPIC</code> secret. No paid push service or Apple Developer fee required.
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
              <option value="email">Email Only (Brevo)</option>
              <option value="push">iPhone Push Only (ntfy)</option>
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
                    <span className="badge">{l.channel === 'push_ntfy' ? 'Push (ntfy)' : 'Email (Brevo)'}</span>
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
