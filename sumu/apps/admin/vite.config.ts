import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** اللوحة تُقدَّم من نفس الخادم تحت ‎/panel/‎، وأثناء التطوير تمرّ طلباتها إليه. */
export default defineConfig({
  base: '/panel/',
  plugins: [react()],
  server: {
    port: 4900,
    proxy: { '/admin/v1': 'http://localhost:4800', '/media': 'http://localhost:4800' },
  },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
});
