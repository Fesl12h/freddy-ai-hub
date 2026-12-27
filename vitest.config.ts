import { defineConfig } from 'vitest/config';
export default defineConfig({
  plugins: [{ name: 'text', enforce: 'pre', transform(code, id) { if (/\.(sql|txt)$/.test(id)) return `export default ${JSON.stringify(code)}`; } }],
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 180_000 },
});
