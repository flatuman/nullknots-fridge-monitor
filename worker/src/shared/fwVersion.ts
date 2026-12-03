/** Firmware version helpers shared by the Worker and the PWA. */

export interface FwVersion {
  major: number;
  minor: number;
  patch: number;
  dev: boolean;
}

const RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-dev)?$/;

export function parseFwVersion(s: string): FwVersion | null {
  const m = RE.exec((s || '').trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), dev: !!m[4] };
}

/** Compare two versions. A -dev of 1.2.0 is older than the 1.2.0 release. */
export function cmpFwVersion(a: FwVersion, b: FwVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.dev === b.dev) return 0;
  return a.dev ? -1 : 1;
}

export function isNewerFw(available: string, current: string): boolean {
  const a = parseFwVersion(available);
  const c = parseFwVersion(current);
  if (!a || !c) return false;
  return cmpFwVersion(a, c) > 0;
}

export const FW_VERSION_RE = RE;
export const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
export const ED25519_SIG_HEX_RE = /^[0-9a-fA-F]{128}$/;
export const ED25519_PUB_HEX_RE = /^[0-9a-fA-F]{64}$/;
export const MAX_FIRMWARE_BYTES = 1_900_000;
