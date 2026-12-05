import { defineConfig } from 'vite';
import { audioManifestPlugin } from './tools/vite-audio-manifest.mjs';

export default defineConfig({
  plugins: [audioManifestPlugin()],
});
