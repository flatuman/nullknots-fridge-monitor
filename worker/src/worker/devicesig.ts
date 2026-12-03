// HMAC-SHA256 signing of ESP32 requests (see docs/api-contract.md).
//
// Canonical string (UTF-8, 5 lines, with a trailing \n):
//   {METHOD}\n{PATH}\n{X-Timestamp}\n{X-Nonce}\n{sha256_hex(body)}\n
// X-Signature = hex(HMAC-SHA256(api_key, canonical)), where api_key is the
// 64-character hex string shown once when the key is created/rotated (UTF-8 bytes).

import { hmacSha256, sha256Hex, toHex, utf8 } from './util';

export const SIG_WINDOW_S = 300;
export const NONCE_RE = /^[0-9a-f]{32}$/;
export const SIG_RE = /^[0-9a-f]{64}$/;
export const DEVICE_ID_RE = /^[a-z0-9][a-z0-9_-]{2,47}$/;

export function canonicalString(method: string, path: string, ts: string, nonce: string, bodySha256Hex: string): string {
  return `${method.toUpperCase()}\n${path}\n${ts}\n${nonce}\n${bodySha256Hex}\n`;
}

export async function signRequest(apiKey: string, method: string, path: string, ts: string, nonce: string, body: Uint8Array): Promise<string> {
  const canon = canonicalString(method, path, ts, nonce, await sha256Hex(body));
  return toHex(await hmacSha256(utf8(apiKey), canon));
}

/**
 * Derives a device key from the master secret (a Worker secret) and a random salt
 * stored in D1. D1 only keeps the salt and the SHA-256 of the key: a database leak does not
 * allow signing requests without the master secret.
 */
export async function deriveDeviceKey(master: string, deviceId: string, salt: string): Promise<string> {
  return toHex(await hmacSha256(utf8(master), `nullknots-fridge/device-key/v1\n${deviceId}\n${salt}`));
}
