import { Hono } from 'hono';
import type { AppEnv, Env } from './env';
import { api } from './api';
import { deviceRoutes } from './device';
import { runCron } from './alerts';
import { loadSettings } from './settings';

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');

export function securityHeaders(h: Headers, isApi: boolean) {
  h.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (isApi && !h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
}

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  console.error('error', err?.message ?? String(err));
  return c.json({ error: 'error_interno' }, 500);
});

app.route('/api', deviceRoutes);
app.route('/api', api);
app.all('/api/*', (c) => c.json({ error: 'no_encontrado' }, 404));

const BRAND_ICON_PATHS: Record<string, string> = {
  '/icons/icon-192.png': 'brand/icon-192.png',
  '/icons/icon-512.png': 'brand/icon-512.png',
  '/icons/icon-maskable-512.png': 'brand/icon-maskable-512.png',
  '/icons/apple-touch-icon.png': 'brand/apple-touch-icon.png',
  '/icons/favicon-32.png': 'brand/favicon-32.png',
  '/icons/favicon-48.png': 'brand/favicon-32.png',
};

app.get('/manifest.webmanifest', async (c) => {
  const s = await loadSettings(c.env);
  const manifest = {
    name: s.app_name,
    short_name: s.app_short_name,
    description: s.app_name,
    lang: 'en',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: s.theme_bg,
    theme_color: s.theme_color,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  return c.json(manifest, 200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
});

// PWA static assets. The Worker runs first so we can add headers and brand icons.
app.all('*', async (c) => {
  const url = new URL(c.req.url);
  const key = BRAND_ICON_PATHS[url.pathname];
  if (key) {
    const obj = await c.env.PHOTOS.get(key);
    if (obj) {
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType ?? 'image/png',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }
  }
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const out = new Response(res.body, res);
  if (url.pathname === '/sw.js' || url.pathname === '/' || url.pathname === '/index.html') {
    out.headers.set('Cache-Control', 'no-cache');
  }
  return out;
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // HTTPS only (locally, wrangler dev uses http://localhost).
    if (url.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    const res = await app.fetch(request, env, ctx);
    const out = new Response(res.body, res);
    securityHeaders(out.headers, url.pathname.startsWith('/api/'));
    return out;
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(env, controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
