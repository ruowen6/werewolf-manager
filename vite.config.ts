import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

import { roomApi } from './server/vite-room-api.mjs';

export default defineConfig({
  // Relative assets and hash routing allow deployment below a GitHub Pages path.
  base: './',
  plugins: [react(), roomApi()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
    },
  },
});
