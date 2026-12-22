# Fast Code Viewer

**Version 0.1.0 · Development build · Obsidian Desktop 1.15.1 or later**

Read large XML, JSON and source files inside Obsidian. Search the whole document, copy a selection or switch off syntax highlighting without changing the file. The plugin runs locally and has no editing or save action.

## Install the development build

1. From a checkout of the project, use Node.js 22.18 or later and npm. In the repository root, run

   ```sh
   npm ci
   npm run check
   ```

2. Create a disposable test vault. Copy the entire `dist/fast-code-viewer/` directory into its `.obsidian/plugins/` directory. The installed files should be laid out as follows.

   ```text
   .obsidian/plugins/fast-code-viewer/
   ├── main.js
   ├── manifest.json
   └── styles.css
   ```

3. Reload the test vault. In **Settings → Community plugins**, allow community plugins in that vault and enable **Fast Code Viewer**.
4. Open an XML or JSON file from the file explorer. If another plugin handles the extension, right-click the file and choose **Open in Fast Code Viewer**. That command also works with [supported text, code, log and configuration files](../src/policy.ts).

To try a newer build, close reader tabs, disable the plugin, replace those three files as a set, reload and enable it again. To remove the test build, disable it and remove only its `fast-code-viewer` folder from the test vault.

## Read and navigate

| Action | How it works |
| --- | --- |
| Find text | Click **Find** or press **Cmd/Ctrl+F** inside the reader. Search is case-sensitive and matches literal text on one line. **Enter** and **Shift+Enter** move forward and backward with wraparound. **Escape** closes the search field. |
| Read a long line | Scroll horizontally. Use **Line numbers** to hide or show the gutter. |
| Change colors | Toggle **Highlight** when available. The change applies to the current view. |
| Copy | Select text and use **Cmd/Ctrl+C**, or choose **Copy source** for the full file. The reader supplies the original line endings to the clipboard. Other applications may normalize them when pasting. |

## Limits to expect

The reader loads the whole file into memory and renders the lines around the viewport. Above **20 MiB**, it asks before reading. Use **Open anyway** to proceed or close the tab to skip the read.

Only XML and JSON receive syntax highlighting. Files larger than **5 MiB**, or with any line longer than **16,384 UTF-16 code units**, open as plain text. In larger eligible documents the reader colors a limited region after scrolling settles. Some constructs may remain uncolored. Use a dedicated validator for syntax checks.

The viewer shows the raw text, including minified single lines. Folding, formatting and tree navigation are described in the [roadmap](./roadmap-v0.5.md).

## Try a reproducible example

From the repository root, run

```sh
node benchmarks/generate.ts
```

The [generator](../benchmarks/generate.ts) creates seven synthetic XML files in `tests/fixtures/generated/` and prints sizes, line counts, longest lines and SHA-256 checksums. Existing files with different contents are left untouched and stop generation.

Copy `Bench.xml` and `Single.xml` into the test vault. Open the 16,000-line file, search for `FCV_END_MARKER` and toggle **Highlight**. Repeat the search in the single-line file, which opens in plain text. See the [benchmark method and results](./benchmark-v1.0.md) for the full set of workloads.

## Privacy and project scope

The viewer reads the selected file through Obsidian. It does not require a network connection, account or external service. Search stays in the current view. Copy actions pass the requested text to the system clipboard. The synthetic benchmark helper is an optional developer tool distributed separately from the viewer.

[Code Viewer](https://community.obsidian.md/plugins/code-viewer) inspired the idea of previewing source files in a vault. Fast Code Viewer is a separate TypeScript project focused on read-only navigation, bounded highlighting and large-file testing. It does not require Code Viewer or import its settings.

## Development and license

`npm run check` runs ESLint, Vitest, TypeScript and a production build, then verifies the distribution files and embedded licenses. Run `node esbuild.config.mjs --verify` for a read-only check of a built package. Unit tests use jsdom and a mock of the Obsidian API. `npm run dev` watches the source and updates the root `main.js`. Run `npm run build` to refresh the installable directory.

[MIT license](../LICENSE). The build includes notices for the bundled XML and JSON language packages.
