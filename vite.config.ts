import { defineConfig } from 'vite';
// Relative base: works on GitHub Pages under /riftline/ and locally.
export default defineConfig({ base: './', build: { target: 'es2022', chunkSizeWarningLimit: 1200 } });
