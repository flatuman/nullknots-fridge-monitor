import type { Env } from './env';
import { saveSettings } from './settings';
import { sha256Hex, timingSafeEqualStr } from './util';
import { verifyFirmwareSignature } from '../shared/fwSig';
import { ED25519_SIG_HEX_RE, FW_VERSION_RE, MAX_FIRMWARE_BYTES, SHA256_HEX_RE } from '../shared/fwVersion';

export const FIRMWARE_LATEST_KEY = 'firmware/latest.bin';

export function firmwareKey(version: string): string {
  return `firmware/v${version}.bin`;
}

export function checkUploadToken(env: Env, header: string | undefined): boolean {
  const token = env.FIRMWARE_UPLOAD_TOKEN;
  if (!token || !header) return false;
  const got = header.startsWith('Bearer ') ? header.slice(7).trim() : header.trim();
  if (!got) return false;
  return timingSafeEqualStr(got, token);
}

export async function publishFirmware(
  env: Env,
  opts: { version: string; sha256: string; signature: string; bytes: Uint8Array },
): Promise<{ version: string; sha256: string; size: number } | { error: string; status: number }> {
  const version = opts.version.trim();
  const sha256 = opts.sha256.trim().toLowerCase();
  const signature = opts.signature.trim().toLowerCase();
  if (!FW_VERSION_RE.test(version)) return { error: 'version_invalida', status: 400 };
  if (!SHA256_HEX_RE.test(sha256) || !ED25519_SIG_HEX_RE.test(signature)) {
    return { error: 'datos_invalidos', status: 400 };
  }
  if (opts.bytes.length === 0 || opts.bytes.length > MAX_FIRMWARE_BYTES) {
    return { error: 'tamano_invalido', status: 400 };
  }
  const got = await sha256Hex(opts.bytes);
  if (got !== sha256) return { error: 'sha256_no_coincide', status: 400 };
  const pub = (env.OTA_PUBLIC_KEY || '').trim().toLowerCase();
  if (!pub) return { error: 'firma_no_configurada', status: 500 };
  if (!(await verifyFirmwareSignature(pub, sha256, signature))) {
    return { error: 'firma_invalida', status: 400 };
  }
  const httpMetadata = { contentType: 'application/octet-stream' };
  await env.PHOTOS.put(firmwareKey(version), opts.bytes, { httpMetadata, customMetadata: { version, sha256, signature } });
  await env.PHOTOS.put(FIRMWARE_LATEST_KEY, opts.bytes, { httpMetadata, customMetadata: { version, sha256, signature } });
  await saveSettings(
    env,
    {
      fw_latest_version: version,
      fw_sha256: sha256,
      fw_size: opts.bytes.length,
      fw_signature: signature,
      fw_uploaded_at: Date.now(),
    },
    { bumpConfig: true },
  );
  return { version, sha256, size: opts.bytes.length };
}

export async function streamFirmware(env: Env, version?: string): Promise<Response> {
  const key = version && FW_VERSION_RE.test(version) ? firmwareKey(version) : FIRMWARE_LATEST_KEY;
  const obj = await env.PHOTOS.get(key);
  if (!obj) return Response.json({ error: 'no_encontrado' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const headers = new Headers();
  headers.set('Content-Type', 'application/octet-stream');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Firmware-Version', obj.customMetadata?.version ?? version ?? '');
  headers.set('X-Firmware-SHA256', obj.customMetadata?.sha256 ?? '');
  if (obj.size) headers.set('Content-Length', String(obj.size));
  return new Response(obj.body, { status: 200, headers });
}
