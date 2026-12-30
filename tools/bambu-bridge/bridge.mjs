import { readFileSync } from 'node:fs';
import { connectBambuReadOnly } from './mqtt-readonly.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith('--')) {
      if (!args._positional) args._positional = key;
      continue;
    }
    args[key.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
  }
  return args;
}

function sanitizeReport(payload) {
  const printObj = payload && typeof payload.print === 'object' ? { ...payload.print } : { ...payload };
  for (const sensitive of ['ip', 'wifi', 'access_code', 'dev_id', 'serial', 'ssid', 'bssid', 'mac']) {
    delete printObj[sensitive];
  }
  return { print: printObj };
}

function extractChangeSignature(payload) {
  const p = payload && typeof payload.print === 'object' ? payload.print : payload;
  return JSON.stringify({
    gcode_state: p?.gcode_state,
    task_id: p?.task_id,
    mc_percent: p?.mc_percent,
    ams: p?.ams,
    vt_tray: p?.vt_tray,
  });
}

async function postJson(url, token, body, siteAccessPassword = '') {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (siteAccessPassword) {
    headers['X-Site-Access-Password'] = siteAccessPassword;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 160)}`);
  }
  return res.json().catch(() => ({}));
}

const args = parseArgs(process.argv.slice(2));
const configPath = args.config || args._positional || 'tools/bambu-bridge/bridge.config.json';
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const apiBaseUrl = String(config.apiBaseUrl || '').replace(/\/+$/, '');
const bridgeToken = String(config.bridgeToken || '').trim();
const siteAccessPassword = String(config.siteAccessPassword || '').trim();
const minIntervalMs = Math.max(5000, Number(config.minPushIntervalMs || 10000));

if (!apiBaseUrl || !bridgeToken || !Array.isArray(config.printers) || config.printers.length === 0) {
  console.error('Invalid bridge config: apiBaseUrl, bridgeToken, and non-empty printers[] are required.');
  process.exit(1);
}

console.log(`CV3DP Read-Only Outbound Bambu Bridge starting (${config.printers.length} printer(s)) -> ${apiBaseUrl}`);
console.log('No inbound ports opened. Printer access codes and serials stay strictly on this local machine.');

for (const printer of config.printers) {
  const code = String(printer.printerCode || '').toUpperCase();
  let lastPushMs = 0;
  let lastSig = '';
  let backoffMs = 5000;
  let mergedPrintState = {};

  const startPrinter = () => {
    console.log(`[${code}] Connecting read-only to ${printer.ip}:${printer.port || 8883}...`);
    connectBambuReadOnly({
      ip: printer.ip,
      port: printer.port || 8883,
      serial: printer.serial,
      accessCode: printer.accessCode,
      allowSelfSigned: printer.allowSelfSigned !== false,
      onConnect: () => {
        backoffMs = 5000;
        console.log(`[${code}] Connected (read-only MQTT).`);
      },
      onReport: async (raw) => {
        const clean = sanitizeReport(raw);
        mergedPrintState = { ...mergedPrintState, ...clean.print };
        const sig = extractChangeSignature({ print: mergedPrintState });
        const now = Date.now();
        const stateChanged = sig !== lastSig;
        if (!stateChanged && now - lastPushMs < minIntervalMs) return;
        if (stateChanged && now - lastPushMs < 1500) return;

        lastPushMs = now;
        lastSig = sig;
        try {
          const result = await postJson(
            `${apiBaseUrl}/api/sync/bambu/push`,
            bridgeToken,
            {
              printerCode: code,
              rawReport: { print: mergedPrintState },
              reportedAt: new Date(now).toISOString(),
              isSimulated: false,
            },
            siteAccessPassword,
          );
          const summary =
            typeof result.spoolsMatched === 'number'
              ? ` | spools matched=${result.spoolsMatched} created=${result.spoolsCreated ?? 0} updated=${result.spoolsUpdated ?? 0}`
              : '';
          console.log(
            `[${code}] Pushed sanitized snapshot (${mergedPrintState.gcode_state || 'UNKNOWN'}${summary}).`,
          );
        } catch (err) {
          console.error(`[${code}] Push failed: ${err.message}`);
        }
      },
      onError: async (err) => {
        console.error(`[${code}] MQTT error: ${err.message}`);
        try {
          await postJson(
            `${apiBaseUrl}/api/sync/bambu/error`,
            bridgeToken,
            {
              printerCode: code,
              errorMessage: String(err.message).slice(0, 240),
              reportedAt: new Date().toISOString(),
            },
            siteAccessPassword,
          );
        } catch {
          // ignore offline API during backoff
        }
      },
      onClose: () => {
        console.log(`[${code}] Disconnected. Reconnecting in ${Math.round(backoffMs / 1000)}s...`);
        setTimeout(startPrinter, backoffMs);
        backoffMs = Math.min(60000, backoffMs * 2);
      },
    });
  };

  startPrinter();
}
