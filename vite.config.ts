import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs so a static build can be dropped into any subfolder,
  // which is how itch.io serves HTML5 games.
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
    host: true,
  },
});
