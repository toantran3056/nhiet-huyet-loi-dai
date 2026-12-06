import { defineConfig } from 'vite';
import { audioManifestPlugin } from './tools/vite-audio-manifest.mjs';

export default defineConfig({
  // GitHub Pages serves under a subpath: build with VITE_BASE=/nhiet-huyet-loi-dai/
  base: process.env.VITE_BASE || '/',
  plugins: [audioManifestPlugin()],
  test: { setupFiles: ['./src/sim/__tests__/setup.ts'] },
});
