import { writeFileSync } from 'node:fs';
import { connectBambuReadOnly } from './mqtt-readonly.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[name] = 'true';
    } else {
      args[name] = next;
      i++;
    }
  }
  return args;
}

function sanitizeForFixture(payload) {
  const printObj = payload && typeof payload.print === 'object' ? { ...payload.print } : { ...payload };
  for (const sensitive of ['ip', 'wifi', 'access_code', 'dev_id', 'serial', 'ssid', 'bssid', 'mac']) {
    delete printObj[sensitive];
  }
  return { print: printObj };
}

function inspectReport(printerCode, raw) {
  const p = raw && typeof raw.print === 'object' ? raw.print : raw;
  const gcodeState = p.gcode_state ?? 'UNKNOWN';
  const homeFlag = typeof p.home_flag === 'number' ? p.home_flag : null;
  const remainEnabled = homeFlag !== null ? Boolean(homeFlag & 0x80) : null;
  const units = p.ams && Array.isArray(p.ams.ams) ? p.ams.ams : [];

  console.log(`\n=== Bambu Read-Only PoC Diagnostic (${printerCode}) ===`);
  console.log(`[PASS] Connected over local TLS MQTT (port 8883) without sending any control commands.`);
  console.log(`[INFO] gcode_state: ${gcodeState}`);
  console.log(`[INFO] firmware: ${p.ota_ver || p.ver || '(not reported)'}`);
  console.log(
    `[INFO] temps: nozzle=${p.nozzle_temper ?? '?'}°C bed=${p.bed_temper ?? '?'}°C chamber=${p.chamber_temper ?? p.ctc_temper ?? '?'}°C`,
  );
  console.log(
    remainEnabled === true
      ? '[PASS] AMS remaining filament estimator enabled (home_flag & 0x80 = true).'
      : remainEnabled === false
        ? '[WARN] AMS remaining filament estimator appears DISABLED on printer settings.'
        : '[INFO] home_flag not present in this frame.',
  );

  let loadedCount = 0;
  let rfidCount = 0;
  let untaggedCount = 0;
  let emptyCount = 0;
  for (const u of units) {
    console.log(
      `\nAMS Unit ${u.id ?? '?'}: humidity=${u.humidity_raw ?? u.humidity ?? '?'}, temp=${u.temp ?? '?'}°C, dry_time=${u.dry_time ?? 0}m`,
    );
    for (const t of Array.isArray(u.tray) ? u.tray : []) {
      const hasType = Boolean(t.tray_type && String(t.tray_type).trim());
      if (!hasType && t.remain === undefined) {
        emptyCount++;
        console.log(`  Slot ${t.id}: EMPTY (key absent — not 0%)`);
      } else {
        loadedCount++;
        const uid = (t.tray_uuid || t.tag_uid || '').replace(/^0+$/, '');
        if (uid) rfidCount++;
        else untaggedCount++;
        console.log(
          `  Slot ${t.id}: ${t.tray_type || 'Unknown'} ${t.tray_sub_brands || ''} | color=#${String(t.tray_color || '').slice(0, 6)} | RFID=${uid ? 'YES' : 'NO'} | remain=${t.remain ?? 'absent'} | weight=${t.tray_weight ?? '0'}g`,
        );
      }
    }
  }
  console.log(
    `\nSummary: ${loadedCount} loaded (${rfidCount} RFID, ${untaggedCount} untagged), ${emptyCount} empty.`,
  );
  console.log('NOTE: Remember AMS remain % moves in ~1% steps and can over-read 25–70 g vs a kitchen scale.\n');
}

const args = parseArgs(process.argv.slice(2));
const ip = args.ip;
const serial = args.serial;
const accessCode = args['access-code'];
const printerCode = (args.printer || 'X2D').toUpperCase();
const timeoutSec = Math.max(5, Number(args.timeout || 15));
const savePath = args['save-sanitized-fixture'];

if (!ip || !serial || !accessCode) {
  console.error(
    'Usage: node tools/bambu-bridge/poc-probe.mjs --ip <PRINTER_IP> --serial <SERIAL> --access-code <LAN_ACCESS_CODE> [--printer X2D|A1_MINI] [--timeout 15] [--save-sanitized-fixture out.json]',
  );
  process.exit(1);
}

let gotReport = false;
const timer = setTimeout(() => {
  if (!gotReport) {
    console.error(`[FAIL] Timed out after ${timeoutSec}s waiting for a telemetry report.`);
    client.close();
    process.exit(2);
  }
}, timeoutSec * 1000);

const client = connectBambuReadOnly({
  ip,
  serial,
  accessCode,
  onConnect: () => console.log(`Connected to ${printerCode} at ${ip}:8883 — requesting read-only pushall...`),
  onReport: (payload) => {
    const p = payload && typeof payload.print === 'object' ? payload.print : payload;
    // Wait until a frame with gcode_state or ams arrives
    if (!p || (p.gcode_state === undefined && !p.ams)) return;
    if (gotReport) return;
    gotReport = true;
    clearTimeout(timer);
    inspectReport(printerCode, payload);
    if (savePath) {
      writeFileSync(savePath, JSON.stringify(sanitizeForFixture(payload), null, 2), 'utf8');
      console.log(`Saved sanitized fixture (no serial/IP/access code) to: ${savePath}`);
    }
    client.close();
    process.exit(0);
  },
  onError: (err) => {
    clearTimeout(timer);
    console.error(`[FAIL] ${err.message}`);
    process.exit(1);
  },
});
