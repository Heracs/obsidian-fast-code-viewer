# Fast Code Viewer

An offline, read-only file viewer for Obsidian Desktop. This repository contains a **0.1.0 development build**. The project is under development and has no stable release yet.

## Read a file

Open an XML or JSON file from the file explorer. If another plugin handles that extension, use **Open in Fast Code Viewer** in the file's context menu. The same menu works with supported text, code, log and configuration files. The [extension policy](src/policy.ts) lists the current formats.

- Use **Find** or press Cmd/Ctrl+F with focus in the viewer. Enter and Shift+Enter navigate forward and backward with wraparound. Search matches single-line, case-sensitive literal text.
- Use **Line numbers** to toggle the gutter. Long lines scroll horizontally.
- Copy a selection normally or use **Copy source** for the entire original text. Source selections preserve mixed line endings. The viewer has no save action.

The viewer asks before reading files larger than 20 MiB. Confirming loads the entire file into memory. XML and JSON highlighting falls back to plain text above 5 MiB or when any line exceeds 16,384 UTF-16 code units. These are initial trial limits. Structured previews, folding and tree navigation are planned separately in the [roadmap](docs/roadmap-v0.5.md).

## Develop and test

Use Node.js 22.18+ on a supported even-numbered release and npm. From the repository root run

```sh
npm ci
npm run check
```

The check runs ESLint, Vitest, TypeScript and an esbuild production build. The tests exercise CodeMirror in jsdom and use a mock for Obsidian's host API. Use `npm test`, `npm run lint`, `npm run typecheck` or `npm run build` for individual checks. `npm run dev` watches the TypeScript entry point and updates the root `main.js`. Rebuild to refresh the installable directory.

To try the development build, use a disposable vault on Obsidian Desktop 1.15.1 or newer. Copy the entire `dist/fast-code-viewer/` folder into the test vault's `.obsidian/plugins/` directory. Reload the test vault and enable **Fast Code Viewer**. The plugin folder should contain `main.js`, `manifest.json` and `styles.css`.

Check a multiline XML file, a single-line JSON file and a plain text file. Find a marker on the last line, verify selection copying, close the view and compare the source files with their original contents. Keep private vaults and generated large fixtures out of Git.

## License

[MIT](LICENSE). The build includes notices for the bundled XML and JSON language packages.
