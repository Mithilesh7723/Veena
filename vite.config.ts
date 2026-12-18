import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'fs';
import { handleCatalogMiddleware } from './server/catalogMiddleware.js';
import { getLocalIp, startEmbeddedPartyServer } from './server/partyServer.js';

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, './package.json'), 'utf8'));
const appVersion = String(pkg.version || '1.0.1');
const buildDateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '.');

function veenaCatalogPlugin(): Plugin {
  const attach = (middlewares: any) => {
    try {
      startEmbeddedPartyServer(8765);
    } catch (err) {
      console.warn('[VEENA Party Server Auto-Start]', err);
    }
    middlewares.use(async (req: any, res: any, next: () => void) => {
      const reqPath = req.url ? req.url.split('?')[0] : '';
      if (reqPath === '/host' || reqPath === '/api/party/ip') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(JSON.stringify({ ip: getLocalIp(), port: 8765 }));
        return;
      }
      if (req.url && (req.url.startsWith('/api/saavn') || req.url.startsWith('/api/suggest') || req.url.startsWith('/api/innertube'))) {
        try {
          const handled = await handleCatalogMiddleware(req, res);
          if (handled) return;
        } catch (err) {
          console.warn('[VEENA Catalog Middleware]', err);
        }
      }
      next();
    });
  };
  return {
    name: 'veena-catalog-middleware',
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD__: JSON.stringify(`Build ${buildDateStamp}`),
  },
  plugins: [react(), veenaCatalogPlugin(), {
    name: 'bundle-offline-ort',
    generateBundle() {
      for (const ext of ['mjs', 'wasm']) {
        const name = 'ort-wasm-simd-threaded.' + ext;
        this.emitFile({ type: 'asset', fileName: 'ort/' + name,
          source: readFileSync(path.resolve(__dirname, 'node_modules/onnxruntime-web/dist', name)) });
      }
    },
  }],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      'onnxruntime-web/wasm': path.resolve(__dirname, './node_modules/onnxruntime-web/dist/ort.wasm.min.mjs'),
    },
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web', 'onnxruntime-web/wasm'],
  },
  server: {
    port: 5173,
    host: '0.0.0.0', // Expose to LAN / Hotspot for other laptops & phones
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          icons: ['lucide-react'],
          qr: ['qrcode'],
        },
      },
    },
  },
});
