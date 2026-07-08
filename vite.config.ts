import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// HTTPS=1 npm run dev  -> selbstsigniertes Zertifikat (nötig für WebXR
// auf der Meta Quest; Zertifikatswarnung im Headset einmalig bestätigen).
export default defineConfig({
  // Relative Pfade, damit der Build auch unter einem Unterpfad läuft
  // (z. B. GitHub Pages: https://<user>.github.io/<repo>/).
  base: './',
  plugins: process.env.HTTPS ? [basicSsl()] : [],
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  worker: {
    format: 'es',
  },
  server: {
    host: true,
  },
});
