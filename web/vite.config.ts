import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const to = (target: string, prefix: string) => ({
  target,
  rewrite: (path: string) => path.slice(prefix.length),
});

export default defineConfig({
  plugins: [react()],
  // Only for `npm run dev`; in containers nginx does the same forwarding.
  server: {
    proxy: {
      '/api/application': to('http://localhost:8080', '/api/application'),
      '/api/examops': to('http://localhost:8082', '/api/examops'),
      '/api/evaluation': to('http://localhost:8083', '/api/evaluation'),
      '/api/hub': to('http://localhost:4002', '/api/hub'),
    },
  },
});
