import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type ProxyOptions} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

// FastAPI backend address for dev. Override: VITE_BACKEND_URL=http://127.0.0.1:8000 npm run dev
// 127.0.0.1 (not "localhost") avoids Node resolving to IPv6 ::1 while uvicorn binds IPv4 only.
const BACKEND = process.env.VITE_BACKEND_URL ?? 'http://127.0.0.1:8000';

// Replace the noisy repeated ECONNREFUSED stack traces with one clear, throttled hint.
let lastProxyWarn = 0;
const quietProxyErrors: ProxyOptions['configure'] = (proxy) => {
  proxy.on('error', (err: NodeJS.ErrnoException) => {
    const now = Date.now();
    if (now - lastProxyWarn < 10_000) return;
    lastProxyWarn = now;
    const refused = err.code === 'ECONNREFUSED' || err.name === 'AggregateError';
    console.warn(
      refused
        ? `\n[proxy] Backend not reachable at ${BACKEND}. Start it from the repo root:\n` +
            `        .\\.venv\\Scripts\\python.exe -m uvicorn app.main:app --reload --port 8000\n` +
            `        (or open http://localhost:5173/?mock=1 to run without a backend)\n`
        : `[proxy] ${err.message}`,
    );
  });
};

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
        manifest: {
          id: '/',
          name: 'SwarmDining — Autonomous Restaurant Operations',
          short_name: 'SwarmDining',
          description:
            'QR table ordering, one-tap waiter dispatch, kitchen KDS scheduling, and live swarm floor optimization.',
          theme_color: '#0F172A',
          background_color: '#F8FAFC',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      proxy: {
        '/api': {target: BACKEND, changeOrigin: true, configure: quietProxyErrors},
        '/ws': {target: BACKEND.replace(/^http/, 'ws'), ws: true, configure: quietProxyErrors},
      },
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
