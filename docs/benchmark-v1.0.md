# Synthetic XML benchmark v1.0

Fast Code Viewer 0.1.0 · Obsidian Desktop 1.15.1 · 2026-12-22

This test measures opening a read-only view, finding a marker near the end, searching for a missing string and closing the view. All seven files are generated locally. [Installation and controls](./README-v1.1.md) · [Generator](../benchmarks/generate.ts) · [Measurement code](../benchmarks/measure.ts)

## Reproduce the run

Use a new, disposable desktop vault. Keep the plugin, the benchmark helper and all generated files out of your regular vault.

1. At the project root with Node.js 22.18+ and npm, run

   ```sh
   npm ci
   npm run check
   node benchmarks/generate.ts
   node benchmarks/build-probe.mjs
   ```

2. Copy the seven XML files from `tests/fixtures/generated/` directly to the empty vault root. Only these files and the vault configuration directory should exist. Do not copy the containing folder. A new vault may contain a welcome note or an extra directory. Use an empty test vault before proceeding.
3. Copy `dist/fast-code-viewer/` and `.runtime/fcv-benchmark/` into the test vault's `.obsidian/plugins/` directory. Reload the vault and enable both community plugins. The second directory is a local development tool, separate from the release assets.
4. Use a single window, the default light theme and one empty tab. Open the developer console in a separate window. Run **Run synthetic benchmark in disposable vault** from the command palette. Keep the window visible, avoid other activity and wait for the completion notice. The helper verifies file names, sizes and SHA-256 digests before measuring. A changed fixture or an interrupted run invalidates the batch.
5. Save the 147 console JSON records with `event` equal to `sample`. Round 0 is the first opening of each file after validation, with the OS cache already warm. Rounds 1 through 20 repeat the same seven inputs in sequence. Group by name, exclude round 0, sort each column and use the mean of ranks 10 and 11 for the median and rank 19 for P95. Disable both plugins when finished.

If `npm run check` reports an unexpected distribution file, inspect the local output before rebuilding. The release check compares all three assets with an in-memory production build and verifies bundled license notices. You can repeat it with `node esbuild.config.mjs --verify`.

## Workloads and measurements

Bench contains 15,998 item elements across 16,000 lines including its envelope. Single removes its line feeds. Cdata has a 5 MiB text payload in one CDATA section. Deep nests 20,000 layers under a root. Wide has 100,000 children. Attrs places 8,192 attributes on one element. Escape includes 128,000 entity and numeric references. Inputs are ASCII and end without a trailing line break.

Measurements below use the default light theme, a 1024 × 800 window, Apple M1 Pro and macOS 26.7.3. The test used an isolated profile, core plugins off, background throttling disabled and no other community plugins except the viewer and test instrumentation. A local harness invoked the same benchmark command and collected numeric records. It did not edit the release plugin.

Each measurement uses a new horizontal split to preserve existing tabs. The timer starts at the explicit view change. **First** ends after a text row has layout height and two animation frames have elapsed. **Find** and **Miss** start at the search field's Enter event and end after two frames. The helper verifies the selected marker and the no-match message. **Close** starts at leaf detachment and ends after two frames. These are responsiveness proxies. None measures full-file syntax analysis or guarantees physical display timing.

## Observed results

Times in milliseconds. The first column of timings covers round 0. All other timing columns cover 20 repeat openings per file. The last column counts repeat rounds with at least one main-thread task lasting 50 ms or more from opening through the second frame after closing.

| File | Bytes | Initial first | First median | First P95 | Worst first | Find P95 | Miss P95 | Close P95 | Long-task rounds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bench | 1,252,766 | 41.9 | 33.4 | 34 | 34.1 | 24.4 | 25 | 33.6 | 0/20 |
| Single | 1,236,767 | 33.4 | 33.35 | 49.5 | 76.9 | 9.2 | 9.6 | 34.3 | 0/20 |
| Cdata | 5,242,919 | 120.1 | 33.35 | 49.2 | 50.2 | 24 | 9.6 | 34.2 | 0/20 |
| Deep | 600,028 | 33.4 | 33.3 | 33.8 | 33.9 | 25.3 | 25.1 | 34.3 | 0/20 |
| Wide | 800,028 | 33.5 | 33.35 | 34.1 | 37.4 | 9.5 | 9.3 | 34.2 | 0/20 |
| Attrs | 138,182 | 33.3 | 33.3 | 33.9 | 33.9 | 14.8 | 25.4 | 34.8 | 2/20 |
| Escape | 1,056,028 | 50.3 | 33.3 | 33.9 | 33.9 | 9 | 9.8 | 33.9 | 0/20 |

All 147 openings passed the read-only, selection, missing-query and detachment checks. Across the 140 repeat openings the observer reported 2 long tasks. The largest recorded task lasted 52 ms.

Single and Cdata use plain text automatically due to long lines. The other inputs offer the Highlight toggle. Its presence does not guarantee full syntax coverage. The viewer reads the whole source into memory. These results describe this machine and build only. Long tasks include the application and the test harness. A different window, theme or plugin mix can change timings.
