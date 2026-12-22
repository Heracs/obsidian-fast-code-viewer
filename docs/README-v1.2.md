# Fast Code Viewer

[![CI](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml)

Read large XML, JSON and source files inside Obsidian. Find a value near the end of a long file, copy the surrounding lines and close the tab without changing the original.

**0.1.0 is an unreleased development build for Obsidian Desktop 1.15.1 or later.** Try it in a disposable vault.

## Install a development build

Choose one way to get the plugin files.

- **GitHub Actions** — Sign in to GitHub and open a successful [CI run](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml) for a push to `main` or a manual branch run. Download the `fast-code-viewer-<SHA>` artifact within seven days and extract it. Pull requests run checks only.
- **Build locally** — With Node.js 22.18+ and npm, run `npm ci` followed by `npm run check` in the repository root. Use the files in `dist/fast-code-viewer/`.

Place the three files from the same build directly in the test vault's plugin folder.

```text
.obsidian/plugins/fast-code-viewer/
├── main.js
├── manifest.json
└── styles.css
```

Reload the test vault and enable **Fast Code Viewer** in **Settings → Community plugins**. To update, close the viewer tabs, disable the plugin and replace all three files together. Reload the vault and enable the plugin again.

## Open, find and copy

Open an XML or JSON file from the file explorer. If another plugin handles the extension, right-click the file and choose **Open in Fast Code Viewer**. The same menu opens [supported code, log, text and configuration files](../src/policy.ts).

| Task | Control |
| --- | --- |
| Search the whole file | Use **Find** or **Cmd/Ctrl+F** in the viewer. Enter a single line of literal, case-sensitive text. |
| Move between matches | **Enter** goes forward, **Shift+Enter** goes backward and **Escape** closes Find. Search wraps around. |
| Adjust the view | Toggle **Line numbers** or **Highlight** when available. Scroll horizontally on long lines. |
| Copy text | Use **Cmd/Ctrl+C** for a selection or **Copy source** for the entire file. Both preserve original line endings when sending text to the clipboard. |

## Large files and privacy

The viewer loads the full file into memory and renders lines around the viewport. Above **20 MiB**, it asks before reading. Close the tab to skip the read.

XML and JSON open as plain text above **5 MiB** or when any line exceeds **16,384 UTF-16 code units**. For larger eligible files, the viewer highlights a limited region after scrolling settles. Some text may stay uncolored. Minified files retain their original layout.

The viewer runs offline, has no editing or save action and keeps searches in the current view. Copy actions send the requested text to the system clipboard.

## Development

`npm run check` runs lint, tests, type checking and a production build, then verifies the three files and embedded licenses. Run `npm run dev` to watch the source and rebuild the root `main.js`. Run `npm run build` to refresh the installable directory.

The [synthetic XML benchmark](./benchmark-v1.0.md) includes a separate test tool, seven generated workloads and results from one desktop environment.

[Changelog](../CHANGELOG.md) · [Draft release notes](./release-notes/0.1.0-draft-v1.0.md) · [Roadmap in Chinese](./roadmap-v0.5.md)

[Code Viewer](https://community.obsidian.md/plugins/code-viewer) inspired this independent TypeScript project. Fast Code Viewer has no dependency on Code Viewer and leaves its settings alone.

[MIT license](../LICENSE). The build embeds notices for the project and bundled XML and JSON libraries.
