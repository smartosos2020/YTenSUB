import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  resolve: {
    alias: { '@renderer': resolve(import.meta.dirname, 'src/renderer/src') }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx', 'scripts/**/*.test.mjs']
  }
})
