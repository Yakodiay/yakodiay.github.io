import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' : le site fonctionne aussi dans un sous-dossier (ex. github.io/Yakodiay/)
export default defineConfig({
  plugins: [react()],
  base: './',
});
