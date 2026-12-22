// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const scanner = fileURLToPath(new URL('../scripts/privacy.mjs', import.meta.url));
const safe = 'export const example = "<sample/>";';
const username = 'fixture-owner';
const personal = [username, 'example.invalid'].join('@');
const noReply = ['123+fixture', 'users.noreply.github.com'].join('@');
const token = 'ghp' + '_' + 'X7ab'.repeat(9);
const localPath = ['', 'Users', username, 'notes'].join('/');
const term = 'private[fixture]+';
let cwd: string;
let env: NodeJS.ProcessEnv;

function git(...args: string[]) {
  execFileSync('git', args, { cwd, env, stdio: 'pipe' });
}

function write(name: string, text: string) {
  const file = join(cwd, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function scan(expected: 0 | 1, ...args: string[]) {
  const result = spawnSync(process.execPath, [scanner, ...args], { cwd, env, encoding: 'utf8' });
  expect(result.status).toBe(expected);
  const output = result.stdout + result.stderr;
  for (const value of [token, username, term, cwd]) expect(output.includes(value)).toBe(false);
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'fcv-privacy-'));
  // Never inherit an outer repository's index, hooks, signing or identity.
  env = {
    PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'fixture', GIT_COMMITTER_NAME: 'fixture',
    GIT_AUTHOR_EMAIL: noReply, GIT_COMMITTER_EMAIL: noReply,
  };
  git('init', '-q', '--template=');
  write('sample.ts', safe);
  git('add', 'sample.ts');
});

afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

it('reads staged blobs even if the worktree has changed', () => {
  write('sample.ts', token);
  scan(0, '--staged');
  git('add', 'sample.ts');
  write('sample.ts', safe);
  scan(1, '--staged');
});

it.each(['GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_EMAIL'])('rejects a personal %s', key => {
  env[key] = personal;
  scan(1, '--staged');
});

it.each(['.xml', '.md'])('blocks an unexpected private %s file despite force-add', ext => {
  const path = (ext === '.xml' ? '' : 'benchmarks/results/') + username + ext;
  write(path, '<example/>');
  git('add', '-f', path);
  scan(1, '--staged');
});

it('rejects private paths in file contents and commit messages', () => {
  write('sample.ts', localPath);
  git('add', 'sample.ts');
  scan(1, '--staged');
  write('msg', 'Update tests');
  scan(0, '--message', 'msg');
  write('msg', 'Update ' + localPath);
  scan(1, '--message', 'msg');
});

it('matches local terms literally, without exposing them', () => {
  write('.git/info/fcv-private-terms', term + '\n');
  write('sample.ts', 'privatefixture');
  git('add', 'sample.ts');
  scan(0, '--staged');
  write('sample.ts', 'prefix ' + term + ' suffix');
  git('add', 'sample.ts');
  scan(1, '--staged');
});

it('finds a deleted credential in an earlier commit', () => {
  git('commit', '-qm', 'Initial');
  scan(0, '--history');
  write('old.ts', token);
  git('add', 'old.ts');
  git('commit', '-qm', 'Add file');
  git('rm', '-q', 'old.ts');
  git('commit', '-qm', 'Remove file');
  scan(1, '--history');
});

it('checks earlier commit identities even after switching to a noreply address', () => {
  env.GIT_AUTHOR_EMAIL = personal;
  git('commit', '-qm', 'Initial');
  env.GIT_AUTHOR_EMAIL = noReply;
  git('commit', '--allow-empty', '-qm', 'Use private address');
  scan(1, '--history');
});
