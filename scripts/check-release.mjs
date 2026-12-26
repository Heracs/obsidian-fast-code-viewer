// Run from the project root after npm run check with node esbuild.config.mjs --verify.
// This path only compares the existing installable files with an in-memory production build.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';

const sha256 = data => createHash('sha256').update(data).digest('hex');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const hostModules = new Set([
  'electron', 'node:fs/promises', 'node:path',
  'obsidian', '@codemirror/language', '@codemirror/state', '@codemirror/view',
  '@lezer/lr', '@lezer/highlight',
]);

export async function verifyRelease({ metafile, outputFiles }, languages, manifest) {
  assert(manifest.name === 'Fast Code Viewer' && manifest.isDesktopOnly === true, 'Unexpected plugin identity or platform');
  assert(/^\d+\.\d+\.\d+$/.test(manifest.version), 'Expected a stable three-part version');
  const lock = await json('package-lock.json');
  assert(lock.version === manifest.version && lock.packages[''].version === manifest.version, 'Lockfile version mismatch');
  assert.deepEqual(Object.keys(metafile.outputs), ['main.js'], 'Unexpected build output');
  const output = metafile.outputs['main.js'];
  assert(output.entryPoint === 'src/main.ts', 'Unexpected entry point');
  const external = [...new Set(output.imports.map(item => item.path))].sort();
  assert(output.imports.every(item => item.external && hostModules.has(item.path)), 'Unreviewed runtime import');

  // Require re-review when the actual bundle graph changes, including nested packages.
  const sources = [];
  // The legacy package ships many separate grammars. Require both reviewed
  // entry points and reject all others, even if they have the same license.
  const entriesByPath = new Map();
  for (const pkg of languages) {
    const paths = pkg === '@codemirror/legacy-modes'
      ? ['mode/perl.js', 'mode/shell.js'] : ['dist/index.js'];
    for (const path of paths) entriesByPath.set('node_modules/' + pkg + '/' + path, pkg);
  }
  const bundled = new Set();
  const grammarBytes = {};
  for (const path of Object.keys(output.inputs)) {
    if (/^src\/[\w-]+\.ts$/.test(path)) sources.push(path);
    else {
      const pkg = entriesByPath.get(path);
      assert(pkg, 'Unexpected bundled dependency or source file');
      bundled.add(pkg);
      grammarBytes[path] = output.inputs[path].bytesInOutput;
    }
  }
  assert.deepEqual(new Set(Object.keys(grammarBytes)), new Set(entriesByPath.keys()), 'Missing grammar entry point');
  const js = outputFiles[0].text;
  const licenses = [];
  for (const path of ['', ...[...bundled].sort().map(name => 'node_modules/' + name)]) {
    const prefix = path ? path + '/' : '';
    const pkg = await json(prefix + 'package.json');
    const entry = lock.packages[path];
    assert(pkg.version === entry.version && pkg.license === 'MIT' && entry.license === 'MIT', 'Check dependency version and license');
    const body = await readFile(prefix + 'LICENSE', 'utf8');
    assert(body.startsWith('MIT License') && /Copyright/i.test(body) && body.includes('Permission is hereby granted'), 'Review changed license text');
    const title = path ? pkg.name : manifest.name;
    assert(js.includes('/*! ' + title + '\n' + body + '*/'), 'Missing license for ' + title);
    licenses.push({ name: pkg.name, version: pkg.version, license: pkg.license, noticeSha256: sha256(body) });
  }

  const dir = 'dist/' + manifest.id;
  const expected = ['main.js', 'manifest.json', 'styles.css'];
  assert((await lstat(dir)).isDirectory(), 'Invalid distribution directory');
  const entries = await readdir(dir, { withFileTypes: true });
  assert(entries.length === expected.length && entries.every(e => e.isFile() && expected.includes(e.name)), 'Unexpected distribution contents');
  const files = {};
  for (const name of expected) {
    const data = await readFile(dir + '/' + name);
    const original = name === 'main.js' ? outputFiles[0].contents : await readFile(name);
    assert(data.length && data.equals(original), 'Missing or stale release asset ' + name);
    const text = data.toString('utf8');
    assert(!/sourceMappingURL|\/(Users|home|private\/tmp)\/|[A-Za-z]:\\Users\\|\.obsidian\/|-----BEGIN .*PRIVATE KEY-----/i.test(text), 'Review private data or source map in ' + name);
    assert(!/\b(?:fetch|requestUrl|WebSocket|XMLHttpRequest|eval)\s*\(|\bconsole\s*\.|https?:\/\//i.test(text), 'Review network, execution or logging marker in ' + name);
    files[name] = { bytes: data.length, sha256: sha256(data) };
  }
  console.log(JSON.stringify({ version: manifest.version, minAppVersion: manifest.minAppVersion,
    files, sources: sources.sort(), external, grammarBytes, licenses }, null, 2));
}
