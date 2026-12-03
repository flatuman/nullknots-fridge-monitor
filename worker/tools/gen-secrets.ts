/**
 * Generates the Worker secrets (VAPID, device-key master, password pepper)
 * and writes them to a .env file with mode 600. Does NOT print values.
 * Usage: npx tsx tools/gen-secrets.ts <output.env>
 * Then: wrangler secret bulk <(converted to JSON) or wrangler secret put NAME.
 */
import { writeFileSync, chmodSync, existsSync } from 'node:fs';
import { b64urlEncode, randomToken } from '../src/worker/util';

const out = process.argv[2];
if (!out) throw new Error('missing output path');
if (existsSync(out)) throw new Error(`${out} already exists; not overwriting`);
const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
const pub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer);
const jwk = (await crypto.subtle.exportKey('jwk', kp.privateKey)) as JsonWebKey;
const lines = [
  `VAPID_PUBLIC_KEY=${b64urlEncode(pub)}`,
  `VAPID_PRIVATE_KEY=${jwk.d}`,
  `DEVICE_KEY_MASTER=${randomToken(48)}`,
  `PASSWORD_PEPPER=${randomToken(48)}`,
];
writeFileSync(out, lines.join('\n') + '\n', { mode: 0o600 });
chmodSync(out, 0o600);
console.log(`Secrets written to ${out} (${lines.length} values, mode 600)`);
