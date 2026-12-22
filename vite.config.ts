import { cpSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Keep fonts as separate files instead of data: URLs.
export function inlineAsset(file: string): boolean | undefined {
  return /\.(woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined;
}

// Excalidraw appends an esm.sh fallback to every font; CSP blocks it and logs one violation per font.
export function localFontFallback(code: string): string {
  const start = code.indexOf('`https://esm.sh/');
  if (start < 0) return code;
  const end = code.indexOf('/dist/prod/`', start);
  if (end < 0) throw new Error('excalidraw font fallback changed');
  return code.slice(0, start) + '`${window.location.origin}/drawing/`' + code.slice(end + '/dist/prod/`'.length);
}

export default defineConfig({
  plugins: [react(), {
    name: 'excalidraw-fonts',
    transform(code, id) {
      return id.includes('/@excalidraw/excalidraw/') && code.includes('ASSETS_FALLBACK_URL') ? localFontFallback(code) : undefined;
    },
    writeBundle({ dir }) {
      cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', (dir ?? 'dist') + '/drawing/fonts', { recursive: true });
    },
  }],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src/app', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: inlineAsset,
  },
});
