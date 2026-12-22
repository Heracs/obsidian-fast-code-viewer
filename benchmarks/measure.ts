import { EditorView } from '@codemirror/view';
import { Notice, Plugin, type App, type TFile, type WorkspaceLeaf } from 'obsidian';

// Pins independent of the test vault. Only generated files may be opened.
const inputs = [
  ['Bench', 1252766, '0e160accb857344e6cb63344d9224404119f29fd2b0e44eef0d498cf7c0eb7c6'],
  ['Single', 1236767, 'd5a39645e4bcdca93fe7580cb322e76ef6949370d48db87202d374ecb890caa2'],
  ['Cdata', 5242919, '0ebd736f160dd82959b141be3900e5920275632bc4a6d43d71bd05a35e5e1a96'],
  ['Deep', 600028, 'fcdaf37f0d708089bd29b88b1e86177fcb4a4caae5f35f6c661482607b88b980'],
  ['Wide', 800028, '9b8c21740faf97ebb65fb03e4c6ceba5981d7ea20826dd70cf0a7ee3837e7b20'],
  ['Attrs', 138182, '156eba00140ad729013f6397f43a99393d80a92142c45ac2da4696e07e900227'],
  ['Escape', 1056028, 'fa446816c71c56b179e651c789f951dc48e3673e7ca52b7aae28444835de975b'],
] as const;
const marker = 'FCV_END_MARKER';
const viewType = 'fast-code-viewer';
const now = () => performance.now();
const ms = (t: number) => Math.round(t * 10) / 10;
const delay = (t: number) => new Promise<void>(resolve => window.setTimeout(resolve, t));

export interface Sample {
  event: 'sample';
  name: string;
  round: number;
  layout: number;
  first: number;
  find: number;
  miss: number;
  close: number;
  hasHighlight: boolean;
  longTasks: number;
  maxTask: number;
}

function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}

async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: number | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('timeout')), 8000);
  });
  try { return await Promise.race([promise, limit]); }
  finally { window.clearTimeout(timer); }
}

async function frames() {
  for (let i = 0; i < 2; i++) {
    await bounded(new Promise<number>(resolve => window.requestAnimationFrame(resolve)));
  }
}

async function validate(app: App) {
  const { vault } = app;
  const files = vault.getFiles();
  const root = await bounded(vault.adapter.list('/'));
  check(files.length === inputs.length && root.files.length === inputs.length &&
    root.folders.every(path => path === vault.configDir), 'unexpected-contents');
  const verified = [];
  for (const [name, size, expected] of inputs) {
    const file = files.find(f => f.path === name + '.xml');
    check(file && root.files.includes(file.path) && file.stat.size === size, 'wrong-fixture');
    const bytes = await bounded(vault.readBinary(file));
    const hash = await bounded(crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    check(hex === expected, 'wrong-hash');
    verified.push({ name, file, mtime: file.stat.mtime, size });
  }
  return verified;
}

async function waitForBody(root: HTMLElement) {
  const selector = '.fcv-view .cm-content .cm-line';
  let observer: MutationObserver | undefined;
  try {
    if (!root.querySelector(selector)) {
      await bounded(new Promise<void>(resolve => {
        observer = new MutationObserver(() => {
          if (root.querySelector(selector)) resolve();
        });
        observer.observe(root, { childList: true, subtree: true });
      }));
    }
  } finally { observer?.disconnect(); }
  check(root.querySelector(selector)?.getBoundingClientRect().height, 'no-layout');
}

async function measure(app: App, file: TFile, name: string, round: number): Promise<Sample> {
  const { workspace } = app;
  const previous = new Set<WorkspaceLeaf>();
  workspace.iterateAllLeaves(leaf => { previous.add(leaf); });
  // Obsidian may reuse the existing empty tab in a fresh vault. A split
  // exercises a new leaf without detaching an existing tab.
  const leaf = workspace.getLeaf('split', 'horizontal');
  check(!previous.has(leaf), 'existing-tab');
  const tasks: PerformanceEntry[] = [];
  const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
  let detached = false;
  try {
    observer.observe({ type: 'longtask' });
    await frames();
    const start = now();
    await bounded(leaf.setViewState({ type: viewType, active: true, state: { file: file.path } }));
    check(leaf.view.getViewType() === viewType, 'wrong-view');
    const root = leaf.view.containerEl;
    await waitForBody(root);
    const layout = ms(now() - start);
    await frames();
    const first = ms(now() - start);
    await delay(90);
    const editor = EditorView.findFromDOM(root.querySelector<HTMLElement>('.cm-editor')!);
    check(editor?.state.readOnly, 'not-read-only');
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.fcv-toolbar button'));
    const hasHighlight = buttons.some(b => b.textContent === 'Highlight');
    const button = buttons.find(b => b.textContent === 'Find');
    const query = root.querySelector<HTMLInputElement>('.fcv-find input');
    check(button && query, 'no-find');
    button.click();
    const enter = async (text: string) => {
      query.value = text;
      const t = now();
      query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await frames();
      return ms(now() - t);
    };
    const find = await enter(marker);
    const range = editor.state.selection.main;
    check(editor.state.sliceDoc(range.from, range.to) === marker, 'wrong-selection');
    await delay(90);
    const miss = await enter('FCV_MISSING_MARKER');
    check(root.querySelector('.fcv-toolbar [role=status]')?.textContent === 'No match', 'wrong-miss');
    const end = now();
    leaf.detach();
    detached = true;
    await frames();
    const stop = now();
    const close = ms(stop - end);
    await delay(50);
    tasks.push(...observer.takeRecords());
    const durations = tasks.filter(t => t.startTime >= start && t.startTime < stop).map(t => t.duration);
    check(!root.isConnected && !workspace.getLeavesOfType(viewType).includes(leaf), 'still-open');
    return {
      event: 'sample', name, round, layout, first, find, miss, close, hasHighlight,
      longTasks: durations.length, maxTask: Math.max(0, ...durations),
    };
  } finally {
    observer.disconnect();
    if (!detached) leaf.detach();
  }
}

export async function runSynthetic(
  app: App, emit: (record: Sample) => void, rounds = 20, signal?: AbortSignal,
) {
  check(Number.isSafeInteger(rounds) && rounds >= 0 && rounds <= 100, 'bad-round-count');
  check(PerformanceObserver.supportedEntryTypes.includes('longtask'), 'missing-longtask');
  let changed = false;
  const onChange = () => { changed = true; };
  const { vault } = app;
  const refs = [
    vault.on('create', onChange), vault.on('delete', onChange),
    vault.on('modify', onChange), vault.on('rename', onChange),
  ];
  try {
    const fixtures = await validate(app);
    for (let round = 0; round <= rounds; round++) {
      for (const { file, name, mtime, size } of fixtures) {
        check(!signal?.aborted && !changed && document.visibilityState === 'visible', 'interrupted');
        check(file.path === name + '.xml' && file.stat.size === size && file.stat.mtime === mtime, 'changed');
        const record = await measure(app, file, name, round);
        check(!signal?.aborted && !changed && document.visibilityState === 'visible', 'interrupted');
        emit(record);
      }
    }
    await validate(app);
    check(!changed, 'changed');
  } finally {
    for (const ref of refs) vault.offref(ref);
  }
}

export default class SyntheticBenchmark extends Plugin {
  private session?: AbortController;

  override onload() {
    this.addCommand({
      id: 'run-synthetic',
      name: 'Run synthetic benchmark in disposable vault',
      callback: async () => {
        if (this.session) return;
        this.session = new AbortController();
        try {
          await runSynthetic(this.app, sample => console.log(JSON.stringify(sample)), 20, this.session.signal);
          new Notice('Benchmark complete. Results are in the developer console.');
        } catch {
          new Notice('Benchmark stopped. Check the seven fixtures, viewer and active window. Discard partial results.');
        } finally { this.session = undefined; }
      },
    });
  }

  override onunload() { this.session?.abort(); }
}
