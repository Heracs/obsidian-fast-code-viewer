// Offline check. Never print repository text, paths, identities or Git errors.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';

const utf8 = new TextDecoder('utf-8', { fatal: true });
const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
  stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
});
const output = (...args) => utf8.decode(git(...args));
const normalized = text => text.normalize('NFKC').toLowerCase();
const privateEmail = /^(?:noreply@github\.com|(?:\d+\+)?[a-z0-9][a-z0-9-]*(?:\[bot\])?@users\.noreply\.github\.com)$/i;

function localTerms() {
  const path = output('rev-parse', '--git-path', 'info/fcv-private-terms').trimEnd();
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile()) throw new Error();
  return normalized(utf8.decode(readFileSync(path))).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

const blocked = [
  /(?:^|\/)(?:\.obsidian|\.trash|\.private|\.local|\.runtime|\.aws|\.ssh|\.cache|\.idea|\.vscode|test-vaults?|node_modules|dist|build|release|artifacts|coverage|test-results|playwright-report|benchmarks\/results|tests\/fixtures\/(?:generated|private))(?:\/|$)/i,
  /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|\.ds_store|fcv-private-terms|id_rsa|id_ed25519|data\.json)$/i,
  /^(?:main\.js)$|\.(?:xml|log|csv|jsonl|map|bundle|pem|key|p12|pfx|jks|cpuprofile|heapprofile|heapsnapshot|zip|tar|gz|bz2|xz|7z|rar|tgz|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|sqlite|db|dmg|asar)$/i,
];

const rules = [
  ['personal path', /(?:^|[^\w.])(?:\/(?:Users|Volumes|home|private\/(?:tmp|var)|var\/folders|tmp)\/[^\s/]+|[a-z]:[\\/]+Users[\\/]+|file:\/\/\/)/im],
  ['private key', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i],
  ['access token', /(?:gh[pousr]_[a-z\d]{25,}|github_pat_[\w]{25,}|(?:ASIA|AKIA)[A-Z\d]{16}|AIza[\w-]{35}|xox[baprs]-[\w-]{20,}|sk-[\w-]{20,}|npm_[a-z\d]{28,}|eyJ[\w-]{10,}\.[\w-]{8,}\.[\w-]{8,})/i],
  ['credentials', /(?:password|passwd|api[_-]?key|secret|token|authorization)["']?\s*[:=]\s*["']?(?:(?:bearer|basic)\s+)?[\w+/.=-]{8,}|https?:\/\/[^\s/@:]+:[^\s/@]+@/i],
  ['external blob', /^version https:\/\/git-lfs\.github\.com\/spec\//],
];

const seen = new Set();
let terms;
let findings = 0;
function flag(where, category) {
  if (++findings <= 20) console.error(`Privacy check failed (${where}) — ${category}`);
  process.exitCode = 1;
}

function inspect(where, text) {
  const value = normalized(text);
  if (terms.some(term => value.includes(term))) flag(where, 'local private term');
  for (const [name, pattern] of rules) if (pattern.test(value)) flag(where, name);
  for (const match of value.matchAll(/[\w.+%-]{1,128}@[\w.-]+\.[a-z]{2,}\b/g)) {
    if (!privateEmail.test(match[0])) {
      flag(where, 'email address');
      break;
    }
  }
}

function identity(where, line) {
  const match = /^(.+?) <([^<>]+)> \d+ [+-]\d{4}$/.exec(line);
  if (!match || !privateEmail.test(match[2]) || /\.local\b/i.test(match[1])) {
    flag(where, 'use a GitHub noreply identity');
  }
  inspect(where, line);
}

function entry(mode, oid, name) {
  const where = 'blob ' + oid.slice(0, 10);
  const path = normalized(name).replaceAll('\\', '/');
  inspect(where, path);
  if (blocked.some(rule => rule.test(path))) flag(where, 'excluded file');
  if (!/^100(?:644|755)$/.test(mode)) return flag(where, 'non-regular file');
  if (seen.has(oid)) return;
  seen.add(oid);
  if (Number(output('cat-file', '-s', oid)) > 1024 * 1024) return flag(where, 'oversized file');
  const raw = git('cat-file', 'blob', oid);
  if (raw.includes(0)) return flag(where, 'binary file');
  let text;
  try { text = utf8.decode(raw); }
  catch { return flag(where, 'non-UTF-8 file'); }
  inspect(where, text);
}

function staged() {
  for (const role of ['AUTHOR', 'COMMITTER']) {
    identity(role, output('var', 'GIT_' + role + '_IDENT').trimEnd());
  }
  // Raw diff returns the new index blob ID, even for partially staged files.
  const records = output('diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '--diff-filter=d', '-z', '--').split('\0');
  for (let i = 0; i < records.length - 1; i += 2) {
    const [, mode, , oid] = records[i].split(' ');
    entry(mode, oid, records[i + 1]);
  }
}

function history(sha) {
  if (sha !== undefined) {
    const length = output('rev-parse', '--show-object-format').trim() === 'sha256' ? 64 : 40;
    if (sha.length !== length || !/^[a-f0-9]+$/i.test(sha) || output('cat-file', '-t', sha).trim() !== 'commit') {
      return flag('history', 'expected a full commit ID');
    }
  }
  if (output('rev-parse', '--is-shallow-repository').trim() !== 'false') {
    return flag('history', 'full checkout required');
  }
  const trees = new Set();
  for (const id of output('rev-list', sha ?? 'HEAD').trim().split('\n')) {
    const raw = output('cat-file', 'commit', id);
    const boundary = raw.indexOf('\n\n');
    const headers = raw.slice(0, boundary).split('\n');
    const where = 'commit ' + id.slice(0, 10);
    for (const role of ['author', 'committer']) {
      const record = headers.find(line => line.startsWith(role + ' '));
      identity(where + ' ' + role, record?.slice(role.length + 1) ?? '');
    }
    inspect(where, raw.slice(boundary + 2));
    if (trees.has(headers[0])) continue;
    trees.add(headers[0]);
    for (const record of output('ls-tree', '-rz', id).split('\0')) {
      if (!record) continue;
      const tab = record.indexOf('\t');
      const [mode, , oid] = record.slice(0, tab).split(' ');
      entry(mode, oid, record.slice(tab + 1));
    }
  }
}

try {
  const [, , action, file] = process.argv;
  terms = localTerms();
  if (process.argv.length > 4) throw new Error();
  if (action === '--staged' && file === undefined) staged();
  else if (action === '--history') history(file);
  else if (action === '--message' && file) inspect('message', utf8.decode(readFileSync(file)));
  else throw new Error();
  if (!findings) console.log(`Privacy check passed (${seen.size} unique blobs).`);
} catch {
  console.error('Privacy check could not complete. Check Git, inputs and local configuration.');
  process.exitCode = 2;
}
