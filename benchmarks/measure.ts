import { MemoryTrace, type Memory, type MemoryReport } from './memory';
import { EditorView } from '@codemirror/view';
import { Notice, Plugin, type App, type TFile, type WorkspaceLeaf } from 'obsidian';

// Pins independent of the test vault. Only generated files may be opened.
const xmlInputs = [
  ['Bench', 1252766, '0e160accb857344e6cb63344d9224404119f29fd2b0e44eef0d498cf7c0eb7c6'],
  ['Single', 1236767, 'd5a39645e4bcdca93fe7580cb322e76ef6949370d48db87202d374ecb890caa2'],
  ['Cdata', 5242919, '0ebd736f160dd82959b141be3900e5920275632bc4a6d43d71bd05a35e5e1a96'],
  ['Deep', 600028, 'fcdaf37f0d708089bd29b88b1e86177fcb4a4caae5f35f6c661482607b88b980'],
  ['Wide', 800028, '9b8c21740faf97ebb65fb03e4c6ceba5981d7ea20826dd70cf0a7ee3837e7b20'],
  ['Attrs', 138182, '156eba00140ad729013f6397f43a99393d80a92142c45ac2da4696e07e900227'],
  ['Escape', 1056028, 'fa446816c71c56b179e651c789f951dc48e3673e7ca52b7aae28444835de975b'],
] as const;
const jsonInputs = [
  ['Large', 1284737, 'e004fdada7c186fb08c36f0aee3bdd7572b3b40e50a908738a3402659b89d42d'],
] as const;
type Suite = 'xml' | 'json';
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
  initialAtTop: boolean;
  // Cumulative ms from Enter to synchronous return, first callback (RAF1)
  // and second callback (total). Scroll is absolute displacement in CSS px.
  find: number;
  findSync: number;
  findRAF1: number;
  findScrollPx: number;
  miss: number;
  missSync: number;
  missRAF1: number;
  missScrollPx: number;
  close: number;
  hasHighlight: boolean;
  longTasks: number;
  slowTasks: { phase: 'open' | 'settle' | 'find' | 'miss' | 'close'; duration: number }[];
  maxTask: number;
  memory?: { before: Memory; shown: Memory; searched: Memory; closed: Memory };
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

function frame() {
  // The frame timestamp supplied by the browser can precede the keystroke.
  return bounded(new Promise<number>(resolve => window.requestAnimationFrame(() => resolve(now()))));
}

async function frames() {
  const first = await frame();
  const second = await frame();
  return { first, second };
}

async function validate(app: App, suite: Suite) {
  const inputs = suite === 'json' ? jsonInputs : xmlInputs;
  const { vault } = app;
  const files = vault.getFiles();
  const root = await bounded(vault.adapter.list('/'));
  check(files.length === inputs.length && root.files.length === inputs.length &&
    root.folders.every(path => path === vault.configDir), 'unexpected-contents');
  const verified = [];
  for (const [name, size, expected] of inputs) {
    const file = files.find(f => f.path === name + '.' + suite);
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

async function measure(app: App, file: TFile, name: string, round: number, trace?: MemoryTrace): Promise<Sample> {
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
    const before = trace?.sample();
    const start = now();
    await bounded(leaf.setViewState({ type: viewType, active: true, state: { file: file.path } }));
    check(leaf.view.getViewType() === viewType, 'wrong-view');
    const root = leaf.view.containerEl;
    await waitForBody(root);
    const layout = ms(now() - start);
    await frames();
    const shownAt = now();
    const first = ms(shownAt - start);
    const shown = trace?.sample();
    await delay(90);
    const editor = EditorView.findFromDOM(root.querySelector<HTMLElement>('.cm-editor')!);
    check(editor?.state.readOnly, 'not-read-only');
    // Read the settled vertical position before opening the search bar
    // changes the layout. A single-line file can still scroll horizontally.
    const initialTop = editor.scrollDOM.scrollTop;
    const initialAtTop = initialTop <= 0;
    trace?.track(editor, editor.state.doc);
    const hasHighlight = !!root.querySelector('[data-fcv-action="highlight"]');
    const button = root.querySelector<HTMLButtonElement>('[data-fcv-action="find"]');
    const finder = root.querySelector<HTMLElement>('.fcv-find');
    const query = finder?.querySelector('input');
    check(button && finder && query, 'no-find');
    const findAt = now();
    button.click();
    const enter = async (text: string, beforeTop: number) => {
      query.value = text;
      const t = now();
      query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const sync = now() - t;
      const { first, second } = await frames();
      const scroll = Math.abs(editor.scrollDOM.scrollTop - beforeTop);
      return { sync: ms(sync), raf1: ms(first - t), total: ms(second - t), scroll };
    };
    // Reuse the pre-toolbar position to avoid forcing a layout after click.
    const hit = await enter(marker, initialTop);
    const range = editor.state.selection.main;
    check(finder.matches('[data-fcv-match="hit"]'), 'wrong-hit');
    check(editor.state.sliceDoc(range.from, range.to) === marker, 'wrong-selection');
    await delay(90);
    const missAt = now();
    const absent = await enter('FCV_MISSING_MARKER', editor.scrollDOM.scrollTop);
    check(finder.matches('[data-fcv-match="miss"]'), 'wrong-miss');
    const searched = trace?.sample();
    const end = now();
    leaf.detach();
    detached = true;
    await frames();
    const stop = now();
    const close = ms(stop - end);
    const closed = trace?.sample();
    await delay(50);
    tasks.push(...observer.takeRecords());
    // Bucket by observed start time only. No source text, stack or path.
    const slowTasks: Sample['slowTasks'] = tasks
      .filter(t => t.startTime >= start && t.startTime < stop && t.duration >= 50)
      .map(t => ({
        phase: t.startTime < shownAt ? 'open' : t.startTime < findAt ? 'settle' :
          t.startTime < missAt ? 'find' : t.startTime < end ? 'miss' : 'close',
        duration: t.duration,
      }));
    check(!root.isConnected && !workspace.getLeavesOfType(viewType).includes(leaf), 'still-open');
    return {
      event: 'sample', name, round, layout, first, initialAtTop, close, hasHighlight,
      find: hit.total, findSync: hit.sync, findRAF1: hit.raf1, findScrollPx: hit.scroll,
      miss: absent.total, missSync: absent.sync, missRAF1: absent.raf1, missScrollPx: absent.scroll,
      memory: before && shown && searched && closed ? { before, shown, searched, closed } : undefined,
      slowTasks, longTasks: slowTasks.length, maxTask: Math.max(0, ...slowTasks.map(t => t.duration)),
    };
  } finally {
    observer.disconnect();
    if (!detached) leaf.detach();
  }
}

export async function runSynthetic(
  app: App, emit: (record: Sample) => void, rounds = 20, signal?: AbortSignal,
  onMemory?: (report: MemoryReport) => void, suite: Suite = 'xml',
) {
  check(suite === 'xml' || suite === 'json', 'bad-suite');
  check(Number.isSafeInteger(rounds) && rounds >= 0 && rounds <= 100, 'bad-round-count');
  check(PerformanceObserver.supportedEntryTypes.includes('longtask'), 'missing-longtask');
  let changed = false;
  const onChange = () => { changed = true; };
  const { vault } = app;
  const refs = [
    vault.on('create', onChange), vault.on('delete', onChange),
    vault.on('modify', onChange), vault.on('rename', onChange),
  ];
  let timer: number | undefined;
  try {
    const fixtures = await validate(app, suite);
    const trace = onMemory ? new MemoryTrace() : undefined;
    if (trace) timer = window.setInterval(() => trace.sample(), 16);
    for (let round = 0; round <= rounds; round++) {
      for (const { file, name, mtime, size } of fixtures) {
        check(!signal?.aborted && !changed && document.visibilityState === 'visible', 'interrupted');
        check(file.path === name + '.' + suite && file.stat.size === size && file.stat.mtime === mtime, 'changed');
        const record = await measure(app, file, name, round, trace);
        check(!signal?.aborted && !changed && document.visibilityState === 'visible', 'interrupted');
        emit(record);
      }
    }
    // A second hash verification also reads every file. Keep it outside
    // both the peak and the natural idle window. No forced GC here.
    if (trace && onMemory) {
      window.clearInterval(timer);
      // Some released readers remain alive beyond ten seconds. Sample
      // natural reclamation before the final verification reads.
      for (let seconds = 0; seconds <= 30; seconds++) {
        if (seconds) await delay(1000);
        check(!signal?.aborted && !changed && document.visibilityState === 'visible', 'interrupted');
        if ([0, 5, 10, 20, 30].includes(seconds)) onMemory(trace.report(seconds));
      }
    }
    await validate(app, suite);
    check(!changed, 'changed');
  } finally {
    window.clearInterval(timer);
    for (const ref of refs) vault.offref(ref);
  }
}

export default class SyntheticBenchmark extends Plugin {
  private session?: AbortController;

  override onload() {
    for (const suite of ['xml', 'json'] as const) this.addCommand({
      id: suite === 'xml' ? 'run-synthetic' : 'run-synthetic-json',
      name: suite === 'xml' ? 'Run synthetic benchmark in disposable vault' :
        'Run synthetic JSON benchmark in disposable vault',
      callback: async () => {
        if (this.session) return;
        this.session = new AbortController();
        try {
          const log = (sample: Sample | MemoryReport) => console.log(JSON.stringify(sample));
          await runSynthetic(this.app, log, 20, this.session.signal, log, suite);
          new Notice('Benchmark complete. Results are in the developer console.');
        } catch {
          const expected = suite === 'xml' ? 'seven XML fixtures' : 'Large.json fixture';
          new Notice(`Benchmark stopped. Check the ${expected}, viewer and active window. Discard partial results.`);
        } finally { this.session = undefined; }
      },
    });
  }

  override onunload() { this.session?.abort(); }
}
