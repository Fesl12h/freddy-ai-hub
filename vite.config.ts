import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Vite baut nur die Oberfläche nach dist/. Den Worker bündelt Wrangler selbst.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { target: 'es2022', outDir: 'dist' },
  server: { proxy: { '/api': 'http://localhost:8787', '/p': 'http://localhost:8787' } },
});
