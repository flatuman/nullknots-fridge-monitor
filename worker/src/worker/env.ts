export interface Env {
  DB: D1Database;
  PHOTOS: R2Bucket;
  ASSETS: Fetcher;
  // Secretos (wrangler secret put …), nunca en el repo
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  DEVICE_KEY_MASTER: string;
  PASSWORD_PEPPER: string;
  SETUP_TOKEN?: string;
  FIRMWARE_UPLOAD_TOKEN?: string;
  // Variables
  VAPID_SUBJECT: string;
  /** Hex-encoded Ed25519 public key (64 hex chars) used to verify OTA uploads. */
  OTA_PUBLIC_KEY?: string;
}

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'user';
  locale: 'en' | 'es';
  csrf: string;
  sessionHash: string;
}

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser; deviceId: string; rawBody: Uint8Array } };
