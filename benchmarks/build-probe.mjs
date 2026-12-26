import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const output = new URL('../.runtime/fcv-benchmark/', import.meta.url);
await mkdir(output, { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('./measure.ts', import.meta.url))],
  bundle: true,
  format: 'cjs',
  target: 'es2021',
  external: ['obsidian', '@codemirror/view'],
  outfile: fileURLToPath(new URL('main.js', output)),
});

await writeFile(new URL('manifest.json', output), JSON.stringify({
  id: 'fcv-benchmark',
  name: 'Fast Code Viewer Benchmark (Developer Tool)',
  version: '0.1.0',
  minAppVersion: '1.15.1',
  author: 'Heracs',
  description: 'Measure seven synthetic XML files or one JSON fixture in separate disposable vaults.',
  isDesktopOnly: true,
}, null, 2) + '\n');
