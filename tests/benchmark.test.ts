import type { App } from 'obsidian';
import { EditorView } from '@codemirror/view';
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

function host(suite: 'xml' | 'json' = 'xml') {
  const files = fixtures.map(([name, size, hash]) => ({
    path: name + '.xml', stat: { size: Number(size), mtime: 1 }, hash: String(hash),
  }));
  if (suite === 'json') files.splice(0, files.length, {
    path: 'Large.json', stat: { size: 1284737, mtime: 1 },
    hash: 'e004fdada7c186fb08c36f0aee3bdd7572b3b40e50a908738a3402659b89d42d',
  });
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
  async function rejects(reason: string, selected = suite) {
    const app = { vault, workspace } as unknown as App;
    await expect(runSynthetic(app, emit, 0, undefined, undefined, selected)).rejects.toThrow(reason);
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

it.each(['xml', 'json'] as const)('rejects the other suite before reading any file in %s mode', async suite => {
  const test = host(suite);
  await test.rejects('unexpected-contents', suite === 'xml' ? 'json' : 'xml');
  expect(test.vault.readBinary).not.toHaveBeenCalled();
});

it('rejects a modified JSON fixture even if its size and name still match', async () => {
  const test = host('json');
  test.files[0]!.hash = '00'.repeat(32);
  await test.rejects('wrong-hash');
  expect(test.digest).toHaveBeenCalledTimes(1);
});

it.each(['xml', 'json'] as const)('tracks sync search, both frames, scroll distance and idle memory in %s mode', async suite => {
  const { workspace, vault, refs, digest } = host(suite);
  const emit = vi.fn();
  const report = vi.fn();
  let taskStart = 0;
  let clock = 0;
  let frame = 0;
  let scrollOnSecondFrame: (() => void) | undefined;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
    const second = ++frame % 2 === 0;
    clock += second ? 13 : 7;
    if (second) {
      scrollOnSecondFrame?.();
      scrollOnSecondFrame = undefined;
    }
    callback(clock - 8); // A frame timestamp can precede dispatch of the key.
    return 1;
  });
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = ['longtask'];
    observe() {}
    takeRecords() { return [{ startTime: taskStart, duration: 63 }, { startTime: taskStart, duration: 49 }]; }
    disconnect() {}
  });

  const root = document.createElement('div');
  root.innerHTML = '<div class="fcv-view"><div class="cm-editor cm-content"><div class="cm-line"></div></div>' +
    '<div class="fcv-toolbar"><button data-fcv-action="find">查找</button>' +
    '<button data-fcv-action="highlight">语法高亮</button><span role="status"></span></div>' +
    '<div class="fcv-find"><input></div></div>';
  const scroller = root.querySelector<HTMLElement>('.cm-editor')!;
  const line = root.querySelector<HTMLElement>('.cm-line')!;
  vi.spyOn(line, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 50, 21));
  const input = root.querySelector('input')!;
  const status = root.querySelector<HTMLElement>('[role=status]')!;
  const marker = 'FCV_END_MARKER';
  root.querySelector('button')!.onclick = () => { scroller.scrollTop = 0; };
  input.onkeydown = () => {
    const hit = input.value === marker;
    if (hit) taskStart = clock;
    clock += hit ? 3 : 1;
    scrollOnSecondFrame = () => { scroller.scrollTop = hit ? 75 : 72; };
    input.parentElement!.dataset.fcvMatch = hit ? 'hit' : 'miss';
    status.textContent = hit ? '第 1 行' : '没有匹配项';
  };
  vi.spyOn(EditorView, 'findFromDOM').mockReturnValue({
    scrollDOM: scroller,
    state: { doc: {}, readOnly: true, selection: { main: { from: 0, to: marker.length } }, sliceDoc: () => marker },
  } as unknown as EditorView);
  const app = { vault, workspace: {
    ...workspace,
    getLeavesOfType: () => [],
    getLeaf: () => ({
      view: { getViewType: () => 'fast-code-viewer', containerEl: root },
      setViewState: async () => { scroller.scrollTop = emit.mock.calls.length ? 123 : 0; },
      detach: () => root.remove(),
    }),
  } } as unknown as App;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const pending = suite === 'xml' ? runSynthetic(app, emit, 0, undefined, report) :
      runSynthetic(app, emit, 20, undefined, report, 'json');
    await vi.runAllTimersAsync();
    await pending;
    expect(report.mock.calls.map(([r]) => r.elapsedSeconds)).toEqual([0, 5, 10, 20, 30]);
    expect(emit).toHaveBeenCalledTimes(suite === 'xml' ? fixtures.length : 21);
    expect(digest).toHaveBeenCalledTimes(suite === 'xml' ? 2 * fixtures.length : 2);
    emit.mock.calls.forEach(([sample], i) => {
      if (suite === 'json') expect(sample).toMatchObject({ name: 'Large', round: i });
      expect(sample.slowTasks).toEqual([{ phase: 'find', duration: 63 }]);
      expect(sample).toMatchObject({
        longTasks: 1, maxTask: 63, initialAtTop: !i, hasHighlight: true,
        findSync: 3, findRAF1: 10, find: 23, findScrollPx: i ? 48 : 75,
        missSync: 1, missRAF1: 8, miss: 21, missScrollPx: 3,
      });
      expect(JSON.stringify(sample)).not.toMatch(/FCV_|scrollTop|\.xml|\.json/);
    });
    expect(refs.size).toBe(0);
  } finally { vi.useRealTimers(); }
});
