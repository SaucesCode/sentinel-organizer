import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    {
      name: 'strict-prod-csp',
      transformIndexHtml(html) {
        if (command !== 'build') return html;
        return html.replace(
          "connect-src 'self' ws://localhost:5173 http://localhost:5173;",
          "connect-src 'none';"
        );
      }
    }
  ],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
}));
