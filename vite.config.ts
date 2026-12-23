import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

const API = `http://localhost:${process.env.PORT ?? 8088}`;

export default defineConfig({
  root: 'src/client',
  plugins: [preact()],
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: API, changeOrigin: true },
    },
  },
});
