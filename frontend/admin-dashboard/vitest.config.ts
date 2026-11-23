import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

// Kept apart from vite.config.ts so the production build config stays free of test-only settings.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  }),
)
