import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import {defineConfig, loadEnv} from 'vite';
import { isModelUrl, modelManifest } from './src/game/assetManifest.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    // Omit the loader graph (including its extra core codecs) for procedural-only builds.
    define: {
      'import.meta.env.GLB_ENABLED': JSON.stringify(Object.values(modelManifest).some(m => isModelUrl(m.glbUrl))),
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'precompress-assets',
        apply: 'build',
        writeBundle({ dir }, bundle) {
          if (!dir) return;
          for (const file of Object.keys(bundle)) {
            if (!/\.(js|css|html|svg|json|wasm)$/i.test(file)) continue;
            const target = path.resolve(dir, file);
            const bytes = readFileSync(target);
            if (bytes.length < 1024) continue;
            writeFileSync(target + '.br', brotliCompressSync(bytes, {
              params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
            }));
            writeFileSync(target + '.gz', gzipSync(bytes, { level: 9 }));
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 7600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('vite/preload-helper')) {
              return 'vendor-ui';
            }
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('@babylonjs/loaders/')) return undefined;
            // WebGL doesn't need WebGPU shaders. Keep optional glTF codecs lazy, too.
            if (id.includes('/@babylonjs/core/ShadersWGSL/')) return 'webgpu-shaders';
            if (id.includes('/@babylonjs/core/Meshes/Compression/') || id.endsWith('/textureProcessor.js')) return undefined;
            if (id.includes('@babylonjs')) {
              return 'babylon';
            }
            if (id.includes('@colyseus')) {
              return 'colyseus';
            }
            if (
              id.includes('/react/') ||
              id.includes('\\react\\') ||
              id.includes('/react-dom/') ||
              id.includes('\\react-dom\\') ||
              id.includes('lucide-react')
            ) {
              return 'vendor-ui';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      proxy: {
        '/api': {
          target: `http://localhost:${env.PORT || '3000'}`,
          changeOrigin: true,
        },
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
