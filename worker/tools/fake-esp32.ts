/**
 * ESP32 simulator for end-to-end tests (HMAC signing identical to the firmware).
 *
 * Usage:
 *   DEVICE_KEY=<key> npx tsx tools/fake-esp32.ts --url https://<your-worker>.workers.dev [options] <action>
 *   (or --key-file <path> with the key on the first line; never pass the key on the command line)
 *
 * Actions:
 *   config                      GET /api/device/config
 *   send                        POST /api/readings with a batch of samples (--scenario)
 *   loop                        sends every --interval s until Ctrl+C
 *   security                    negative tests: replay, bad signature, old timestamp, unknown device
 *
 * Options:
 *   --device fridge-monitor-01   --samples 6 (15 s samples per batch)   --interval 60
 *   --scenario normal|warm|disc|cold   --target chiller-1   (channel affected by the scenario)
 */
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { signRequest } from '../src/worker/devicesig';

const args = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const action = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))).pop() ?? 'send';
const BASE = (opt('url', process.env.WORKER_URL ?? 'http://localhost:8787') as string).replace(/\/$/, '');
const DEVICE = opt('device', 'fridge-monitor-01') as string;
const keyFile = opt('key-file');
const KEY = (keyFile ? readFileSync(keyFile, 'utf8').split('\n')[0] : process.env.DEVICE_KEY ?? '').trim();
if (!KEY) {
  console.error('Falta la clave: usa DEVICE_KEY=… o --key-file');
  process.exit(2);
}
const SCENARIO = opt('scenario', 'normal') as string;
const TARGET = opt('target', 'chiller-1') as string;
const SAMPLES = Number(opt('samples', '6'));

const CHANNELS = [
  { id: 'chiller-1', base: 2.0 },
  { id: 'chiller-2', base: 2.6 },
  { id: 'chiller-3', base: 1.4 },
  { id: 'freezer-1', base: -19.5 },
  { id: 'freezer-2', base: -20.2 },
];
// DS18B20 12-bit resolution: multiples of 0.0625 °C
const q = (t: number) => Math.round(t / 0.0625) * 0.0625;
const startUptime = Math.floor(process.uptime());

function reading(ch: (typeof CHANNELS)[number], k: number) {
  const noise = Math.sin(Date.now() / 60000 + k + ch.base) * 0.4 + (Math.random() - 0.5) * 0.2;
  if (ch.id === TARGET) {
    if (SCENARIO === 'disc') return { id: ch.id, temp_c: null, status: 'disconnected' };
    if (SCENARIO === 'warm') return { id: ch.id, temp_c: q(ch.id.startsWith('freezer') ? -11 + k * 0.1 : 7.5 + k * 0.1), status: 'alarm' };
    if (SCENARIO === 'cold') return { id: ch.id, temp_c: q(ch.id.startsWith('freezer') ? -33 : -2.5), status: 'alarm' };
  }
  return { id: ch.id, temp_c: q(ch.base + noise), status: 'ok' };
}

function buildBody() {
  const now = Date.now();
  const batch = [];
  for (let k = SAMPLES - 1; k >= 0; k--) {
    batch.push({
      ts_ms: now - k * 15000,
      uptime_s: startUptime + 3600 - k * 15,
      time_synced: true,
      readings: CHANNELS.map((ch) => reading(ch, SAMPLES - k)),
    });
  }
  return JSON.stringify({ device_id: DEVICE, batch });
}

async function signedFetch(method: 'GET' | 'POST', path: string, body = '', o: { ts?: number; nonce?: string; key?: string; device?: string } = {}) {
  const bytes = new TextEncoder().encode(body);
  const ts = String(o.ts ?? Math.floor(Date.now() / 1000));
  const nonce = o.nonce ?? randomBytes(16).toString('hex');
  const sig = await signRequest(o.key ?? KEY, method, path, ts, nonce, bytes);
  const headers: Record<string, string> = { 'X-Device-Id': o.device ?? DEVICE, 'X-Timestamp': ts, 'X-Nonce': nonce, 'X-Signature': sig };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: method === 'POST' ? bytes : undefined });
  const text = await res.text();
  return { status: res.status, text, nonce, ts, sig, bytes };
}

async function main() {
  if (action === 'config') {
    const r = await signedFetch('GET', '/api/device/config');
    console.log(r.status, r.text);
    process.exit(r.status === 200 ? 0 : 1);
  }
  if (action === 'send' || action === 'loop') {
    do {
      const r = await signedFetch('POST', '/api/readings', buildBody());
      console.log(new Date().toISOString(), `escenario=${SCENARIO} objetivo=${TARGET}`, r.status, r.text);
      if (r.status !== 200) process.exitCode = 1;
      if (action === 'loop') await new Promise((res) => setTimeout(res, Number(opt('interval', '60')) * 1000));
    } while (action === 'loop');
    return;
  }
  if (action === 'security') {
    const results: Array<[string, boolean, number]> = [];
    const body = buildBody();
    const first = await signedFetch('POST', '/api/readings', body);
    results.push(['valid request → 200', first.status === 200, first.status]);
    // Replay: mismos headers y cuerpo exactos
    const replay = await fetch(BASE + '/api/readings', {
      method: 'POST',
      headers: { 'X-Device-Id': DEVICE, 'X-Timestamp': first.ts, 'X-Nonce': first.nonce, 'X-Signature': first.sig, 'Content-Type': 'application/json' },
      body: first.bytes,
    });
    results.push(['replay del mismo nonce → rechazado', replay.status === 409, replay.status]);
    const badKey = await signedFetch('POST', '/api/readings', body, { key: 'f'.repeat(64) });
    results.push(['firma con clave incorrecta → 401', badKey.status === 401, badKey.status]);
    // Cuerpo alterado tras firmar
    const sig = await signedFetch('GET', '/api/device/config');
    const tampered = await fetch(BASE + '/api/readings', {
      method: 'POST',
      headers: { 'X-Device-Id': DEVICE, 'X-Timestamp': sig.ts, 'X-Nonce': randomBytes(16).toString('hex'), 'X-Signature': sig.sig, 'Content-Type': 'application/json' },
      body,
    });
    results.push(['signature of another request / tampered body → 401', tampered.status === 401, tampered.status]);
    const old = await signedFetch('POST', '/api/readings', body, { ts: Math.floor(Date.now() / 1000) - 400 });
    results.push(['timestamp fuera de ±5 min → 401', old.status === 401, old.status]);
    const unknown = await signedFetch('POST', '/api/readings', body, { device: 'desconocido-99' });
    results.push(['device_id desconocido → 401', unknown.status === 401, unknown.status]);
    const noSig = await fetch(BASE + '/api/readings', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });
    results.push(['sin cabeceras de firma → 401', noSig.status === 401, noSig.status]);
    for (const [name, ok, st] of results) console.log(`${ok ? 'OK  ' : 'FALLO'} ${name} (HTTP ${st})`);
    process.exit(results.every((r) => r[1]) ? 0 : 1);
  }
  console.error(`Unknown action: ${action}`);
  process.exit(2);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
