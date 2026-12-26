import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { build, context } from 'esbuild';

const watch = process.argv.includes('--watch');
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const manifest = await readJson('manifest.json');
const versions = await readJson('versions.json');
const pkg = await readJson('package.json');
if (manifest.id !== 'fast-code-viewer' || pkg.version !== manifest.version ||
    versions[pkg.version] !== manifest.minAppVersion) {
  throw new Error('Check the plugin ID and versions in package.json, manifest.json and versions.json.');
}

// The host and the viewer must use the same CodeMirror and Lezer core instances.
const external = [
  'electron', 'node:fs/promises', 'node:path',
  'obsidian', '@codemirror/autocomplete', '@codemirror/language',
  '@codemirror/state', '@codemirror/view', '@codemirror/commands',
  '@lezer/common', '@lezer/lr', '@lezer/highlight',
];
const languages = [
  '@codemirror/lang-xml', '@codemirror/lang-json', '@lezer/xml', '@lezer/json',
  '@lezer/python', '@lezer/javascript', '@lezer/yaml', '@codemirror/legacy-modes',
];
const notices = await Promise.all(languages.map(async name =>
  '/*! ' + name + '\n' + await readFile('node_modules/' + name + '/LICENSE', 'utf8') + '*/'
));
// The installable bundle must also carry this project's license.
notices.unshift('/*! ' + manifest.name + '\n' + await readFile('LICENSE', 'utf8') + '*/');
const options = {
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'cjs',
  target: 'es2021',
  external,
  banner: { js: [...new Set(notices)].join('\n') },
  outfile: 'main.js',
  logLevel: 'info',
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
};

if (process.argv.includes('--verify')) {
  if (watch) throw new Error('Cannot verify a watch build.');
  const { verifyRelease } = await import('./scripts/check-release.mjs');
  const result = await build({ ...options, write: false, metafile: true, logLevel: 'silent' });
  await verifyRelease(result, languages, manifest);
} else if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
  const destination = 'dist/fast-code-viewer';
  await mkdir(destination, { recursive: true });
  for (const file of ['manifest.json', 'main.js', 'styles.css']) {
    await copyFile(file, destination + '/' + file);
  }
}
