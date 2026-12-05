import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    ssr: 'server/main.ts',
    outDir: 'dist-server',
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: {
      external: ['ws', /^node:/],
      output: {
        format: 'es',
        entryFileNames: 'index.js',
      },
    },
  },
  ssr: {
    noExternal: true,
    external: ['ws'],
  },
});
