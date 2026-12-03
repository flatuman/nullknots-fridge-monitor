import { ED25519_PUB_HEX_RE, ED25519_SIG_HEX_RE, SHA256_HEX_RE } from './fwVersion';

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out as Uint8Array<ArrayBuffer>;
}

/** Verify an Ed25519 signature over the raw 32-byte SHA-256 of the firmware .bin. */
export async function verifyFirmwareSignature(pubHex: string, sha256Hex: string, sigHex: string): Promise<boolean> {
  if (!ED25519_PUB_HEX_RE.test(pubHex) || !SHA256_HEX_RE.test(sha256Hex) || !ED25519_SIG_HEX_RE.test(sigHex)) {
    return false;
  }
  try {
    const pub = fromHex(pubHex);
    const sig = fromHex(sigHex);
    const msg = fromHex(sha256Hex);
    const key = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, sig, msg);
  } catch {
    return false;
  }
}
