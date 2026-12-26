import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  cacheDir: process.env.VITE_CACHE_DIR,
  test: { include: ['tests/unit/**/*.test.ts'] },
})
