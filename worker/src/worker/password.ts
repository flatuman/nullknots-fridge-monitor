// Password hashing: PBKDF2-SHA256 over HMAC(pepper, password).
import { b64urlDecode, b64urlEncode, hmacSha256, randomBytes, timingSafeEqual, utf8, type Bytes } from './util';

// Workers caps PBKDF2 at 100,000 iterations; the pepper (a Worker secret) compensates
// for a database dump taken without the secrets.
export const PBKDF2_ITER = 100_000;

export async function hashPassword(pepper: string, password: string, salt?: Bytes, iter = PBKDF2_ITER) {
  const s = salt ?? randomBytes(16);
  const peppered = await hmacSha256(utf8(pepper), password);
  const key = await crypto.subtle.importKey('raw', peppered, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: s, iterations: iter }, key, 256);
  return { hash: b64urlEncode(bits), salt: b64urlEncode(s), iter };
}

export async function verifyPassword(pepper: string, password: string, hash: string, salt: string, iter: number) {
  const h = await hashPassword(pepper, password, b64urlDecode(salt), iter);
  return timingSafeEqual(b64urlDecode(h.hash), b64urlDecode(hash));
}
