import type { App } from 'obsidian';
import { afterEach, expect, it, vi } from 'vitest';
import { runSynthetic } from '../benchmarks/measure';

vi.mock('obsidian', () => ({ Plugin: class {}, Notice: class {} }));

// Known generator output. Stub the digest result to avoid creating large files.
const fixtures = [
  ['Bench', 1252766, '0e160accb857344e6cb63344d9224404119f29fd2b0e44eef0d498cf7c0eb7c6'],
  ['Single', 1236767, 'd5a39645e4bcdca93fe7580cb322e76ef6949370d48db87202d374ecb890caa2'],
  ['Cdata', 5242919, '0ebd736f160dd82959b141be3900e5920275632bc4a6d43d71bd05a35e5e1a96'],
  ['Deep', 600028, 'fcdaf37f0d708089bd29b88b1e86177fcb4a4caae5f35f6c661482607b88b980'],
  ['Wide', 800028, '9b8c21740faf97ebb65fb03e4c6ceba5981d7ea20826dd70cf0a7ee3837e7b20'],
  ['Attrs', 138182, '156eba00140ad729013f6397f43a99393d80a92142c45ac2da4696e07e900227'],
  ['Escape', 1056028, 'fa446816c71c56b179e651c789f951dc48e3673e7ca52b7aae28444835de975b'],
] as const;

afterEach(() => { vi.unstubAllGlobals(); });

function host() {
  const files = fixtures.map(([name, size, hash]) => ({
    path: name + '.xml', stat: { size: Number(size), mtime: 1 }, hash: String(hash),
  }));
  const root = { files: files.map(file => file.path), folders: ['.obsidian'] };
  const digest = vi.fn(async (algorithm: string, buffer: ArrayBuffer) => {
    expect(algorithm).toBe('SHA-256');
    const file = files[new Uint8Array(buffer)[0]!]!;
    return Uint8Array.from(Buffer.from(file.hash, 'hex')).buffer;
  });
  vi.stubGlobal('crypto', { subtle: { digest } });
  vi.stubGlobal('PerformanceObserver', { supportedEntryTypes: ['longtask'] });
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

  const refs = new Set<{ event: string; callback: () => void }>();
  const vault = {
    configDir: '.obsidian',
    getFiles: () => files,
    adapter: { list: async () => root },
    readBinary: vi.fn(async (file: typeof files[number]) => Uint8Array.of(files.indexOf(file)).buffer),
    on: vi.fn((event: string, callback: () => void) => {
      const ref = { event, callback };
      refs.add(ref);
      return ref;
    }),
    offref: vi.fn((ref) => refs.delete(ref)),
  };
  const existing = { detach: vi.fn(), setViewState: vi.fn() };
  const workspace = {
    iterateAllLeaves: (visit: (leaf: typeof existing) => void) => visit(existing),
    getLeaf: vi.fn(() => existing),
  };
  const emit = vi.fn();
  async function rejects(reason: string) {
    const app = { vault, workspace } as unknown as App;
    await expect(runSynthetic(app, emit, 0)).rejects.toThrow(reason);
    expect(emit).not.toHaveBeenCalled();
    expect(existing.detach).not.toHaveBeenCalled();
    expect(existing.setViewState).not.toHaveBeenCalled();
    expect(vault.on.mock.calls.map(([event]) => event).sort()).toEqual(['create', 'delete', 'modify', 'rename']);
    expect(vault.offref).toHaveBeenCalledTimes(4);
    expect(refs.size).toBe(0);
    if (reason !== 'existing-tab') expect(workspace.getLeaf).not.toHaveBeenCalled();
  }
  return { files, root, vault, workspace, digest, refs, rejects };
}

it.each(['files', 'folders'] as const)('rejects extra root %s before reading any fixture', async kind => {
  const test = host();
  test.root[kind].push(kind === 'files' ? 'other.xml' : 'other');
  await test.rejects('unexpected-contents');
  expect(test.vault.readBinary).not.toHaveBeenCalled();
});

it('rejects extra indexed files even if absent from the root listing', async () => {
  const test = host();
  test.files.push({ ...test.files[0]!, path: 'other.xml' });
  await test.rejects('unexpected-contents');
  expect(test.vault.readBinary).not.toHaveBeenCalled();
});

it('rejects a size mismatch before reading that file', async () => {
  const test = host();
  test.files[0]!.stat.size++;
  await test.rejects('wrong-fixture');
  expect(test.vault.readBinary).not.toHaveBeenCalled();
});

it('rejects a wrong digest on the final file before opening any split', async () => {
  const test = host();
  test.files[fixtures.length - 1]!.hash = '00'.repeat(32);
  await test.rejects('wrong-hash');
  expect(test.digest).toHaveBeenCalledTimes(fixtures.length);
});

it('cancels if a vault file changes during verification', async () => {
  const test = host();
  const pending = test.rejects('interrupted');
  for (const ref of test.refs) if (ref.event === 'modify') ref.callback();
  await pending;
});

it('refuses to use or detach an existing leaf even if Obsidian returns it for a split', async () => {
  const test = host();
  await test.rejects('existing-tab');
  expect(test.digest).toHaveBeenCalledTimes(fixtures.length);
  expect(test.workspace.getLeaf).toHaveBeenCalledExactlyOnceWith('split', 'horizontal');
});
