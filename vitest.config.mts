import { defineConfig } from 'vitest/config';

// The npm package ships declarations only. Host tests supply the runtime mock.
export default defineConfig({
  plugins: [{
    name: 'obsidian-type-stub',
    enforce: 'pre',
    resolveId(id) {
      if (id === 'obsidian') return '\0obsidian';
      return null;
    },
    load(id) {
      if (id === '\0obsidian') return 'export {}';
      return null;
    },
  }],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
  },
});
