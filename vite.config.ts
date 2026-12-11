import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs so a static build can be dropped into any subfolder,
  // which is how itch.io serves HTML5 games.
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    // three is the bulk of the bundle and changes rarely: keeping it in its own
    // chunk lets a browser reuse it when only the game code is redeployed.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
