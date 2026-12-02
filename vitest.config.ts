import {readFileSync} from 'node:fs';
import {defineConfig} from 'vitest/config';

export default defineConfig({
  define: {__APP_VERSION__: JSON.stringify((JSON.parse(readFileSync('package.json', 'utf8')) as {version: string}).version)},
  test: {
    include: ['src/**/*_test.ts', 'scripts/**/*_test.ts'],
    environment: 'node',
  },
});
