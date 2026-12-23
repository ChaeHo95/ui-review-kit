import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  // The single file inlines every module, so the preload polyfill has nothing to load.
  build: { modulePreload: { polyfill: false } },
});
