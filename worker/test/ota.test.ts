import { describe, expect, it } from 'vitest';
import { cmpFwVersion, isNewerFw, parseFwVersion } from '../src/shared/fwVersion';
import { verifyFirmwareSignature } from '../src/shared/fwSig';
import { sha256Hex, toHex } from '../src/worker/util';

describe('fw version', () => {
  it('parses official and -dev versions', () => {
    expect(parseFwVersion('1.2.0')).toEqual({ major: 1, minor: 2, patch: 0, dev: false });
    expect(parseFwVersion('1.2.0-dev')).toEqual({ major: 1, minor: 2, patch: 0, dev: true });
    expect(parseFwVersion('v1.2.0')).toBeNull();
    expect(parseFwVersion('1.2')).toBeNull();
  });

  it('orders -dev below the matching release and supports isNewerFw', () => {
    const dev = parseFwVersion('1.2.0-dev')!;
    const rel = parseFwVersion('1.2.0')!;
    const next = parseFwVersion('1.2.1')!;
    expect(cmpFwVersion(dev, rel)).toBeLessThan(0);
    expect(cmpFwVersion(rel, next)).toBeLessThan(0);
    expect(isNewerFw('1.2.0', '1.1.0')).toBe(true);
    expect(isNewerFw('1.2.0', '1.2.0-dev')).toBe(true);
    expect(isNewerFw('1.2.0-dev', '1.2.0')).toBe(false);
    expect(isNewerFw('1.1.0', '1.2.0')).toBe(false);
  });
});

describe('firmware signature', () => {
  it('accepts a valid Ed25519 signature over the SHA-256 of a payload', async () => {
    const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const payload = new TextEncoder().encode('fake-firmware-bytes');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', payload));
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, digest));
    const ok = await verifyFirmwareSignature(toHex(pub), toHex(digest), toHex(sig));
    expect(ok).toBe(true);
    const bad = await verifyFirmwareSignature(toHex(pub), toHex(digest), '00'.repeat(64));
    expect(bad).toBe(false);
    const hex = await sha256Hex(payload);
    expect(hex).toBe(toHex(digest));
  });
});
