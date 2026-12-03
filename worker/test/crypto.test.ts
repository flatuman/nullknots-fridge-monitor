import { describe, expect, it } from 'vitest';
import { encryptPayload, vapidAuthHeader } from '../src/worker/webpush';
import { canonicalString, deriveDeviceKey, signRequest } from '../src/worker/devicesig';
import { type Bytes, b64urlDecode, b64urlEncode, concatBytes, hmacSha256, sha256Hex, toHex, utf8 } from '../src/worker/util';

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, len: number) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

describe('Web Push aes128gcm', () => {
  it('el receptor (navegador) puede descifrar el mensaje', async () => {
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const uaPub = new Uint8Array((await crypto.subtle.exportKey('raw', ua.publicKey)) as ArrayBuffer);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const msg = utf8(JSON.stringify({ title: 'Hello', body: 'Cold room 1: 7.00 °C' }));
    const enc = await encryptPayload({ endpoint: 'https://fcm.googleapis.com/x', p256dh: b64urlEncode(uaPub), auth: b64urlEncode(auth) }, msg);

    // Decryption per RFC 8291 (user-agent side)
    const salt = enc.slice(0, 16);
    const rs = new DataView(enc.buffer, enc.byteOffset).getUint32(16);
    expect(rs).toBe(4096);
    const idlen = enc[20];
    const asPub = enc.slice(21, 21 + idlen);
    const ct = enc.slice(21 + idlen);
    const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey } as any, ua.privateKey, 256));
    const ikm = await hkdf(auth, ecdh, concatBytes(utf8('WebPush: info\0'), uaPub, asPub), 32);
    const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);
    const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct));
    expect(pt[pt.length - 1]).toBe(2);
    expect(new TextDecoder().decode(pt.slice(0, -1))).toBe(new TextDecoder().decode(msg));
  });

  it('VAPID: ES256 JWT verifiable with the public key', async () => {
    const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey('jwk', kp.privateKey)) as JsonWebKey;
    const pub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer);
    const h = await vapidAuthHeader('https://fcm.googleapis.com/fcm/send/abc', { publicKey: b64urlEncode(pub), privateKey: jwk.d!, subject: 'mailto:test@example.com' });
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!;
    expect(m).toBeTruthy();
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(m[2])));
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, b64urlDecode(m[3]), utf8(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });
});

describe('Firma del dispositivo', () => {
  it('exact canonical string of the contract (5 lines + trailing \\n)', async () => {
    const empty = await sha256Hex(new Uint8Array());
    expect(empty).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(canonicalString('get', '/api/device/config', '1732470000', 'a'.repeat(32), empty)).toBe(
      `GET\n/api/device/config\n1732470000\n${'a'.repeat(32)}\n${empty}\n`,
    );
  });
  it('signRequest = hex(HMAC-SHA256(api_key, canonical))', async () => {
    const key = await deriveDeviceKey('master-secret', 'fridge-monitor-01', 'salt');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const body = utf8('{"x":1}');
    const sig = await signRequest(key, 'POST', '/api/readings', '1732470000', '0'.repeat(32), body);
    const expected = toHex(await hmacSha256(utf8(key), `POST\n/api/readings\n1732470000\n${'0'.repeat(32)}\n${await sha256Hex(body)}\n`));
    expect(sig).toBe(expected);
  });
});
