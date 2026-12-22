import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const root = import.meta.dirname;

export default defineConfig({
  // La librería NO debe leer variables de entorno en build: este prefijo no coincide
  // con ninguna variable real, así que ningún valor de un .env local puede quedar embebido.
  envPrefix: '__GAM_AUTH_LIBRARY_BUILD_NO_ENV__',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
    lib: {
      entry: {
        index: resolve(root, 'src/index.ts'),
        react: resolve(root, 'src/react.ts'),
        server: resolve(root, 'src/server.ts'),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: ['react', 'react-dom', 'react/jsx-runtime'],
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
