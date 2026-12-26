# Fast Code Viewer

**English** · [简体中文](README.zh-CN-v1.4.md) · [User guide](usage-v1.1.md)

[![CI](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml)

Read large XML, JSON and source files in Obsidian. Jump to an error line, find a value anywhere in the file and copy the exact text. The viewer works offline and leaves the original untouched.

**0.2.0 release candidate, unreleased.** Requires Obsidian Desktop 1.15.1 or later. Mobile is unsupported. The interface follows Obsidian's language, with Simplified Chinese and an English fallback.

## Install a development build

1. With Node.js 22.18+ and npm, run `npm ci` and then `npm run check` at the repository root. Take the three files from `dist/fast-code-viewer/`.
2. Copy `main.js`, `manifest.json` and `styles.css` directly into `.obsidian/plugins/fast-code-viewer/` inside a disposable vault. Use one build for all three files.
3. Reload the test vault and enable **Fast Code Viewer** under **Settings → Community plugins**.

If the desired commit has a successful [CI run](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml) from a push to `main` or a manual branch run, you can use its `fast-code-viewer-<SHA>` artifact in step 2. Sign in and extract it within seven days. Check the commit because older builds have fewer features.

## Upgrade from an earlier build

Close previews in your test vault, disable the plugin and back up its folder. Replace only the three files above and keep `data.json` if present. Reload the test vault and enable the plugin. Confirm that the version is `0.2.0`, then check your previous settings and file associations.

## Open a file

Click an XML or JSON file. To read Python (`example.py`) or Perl (`example.pl`), right-click it and choose **Open in Fast Code Viewer**. If the file is hidden, enable **Show all file types** in **Settings → Files and links**.

Under **Settings → Fast Code Viewer → File types**, choose **Enable Python and Perl** or select **Default open** for individual extensions. Disable and re-enable the plugin to apply changes. This affects clicks in this vault only.

If another plugin handles `.xml`, the row may show **Conflict or registration failure**. Keep **Preview** on and use the right-click menu. Other extensions can still register.

## Supported file types

All 52 built-in extensions support UTF-8 text preview. **Default open** shows what the plugin tries to register without saved choices. **Highlight** indicates support within the configured limits.

| Extensions | Preview | Default open | Highlight |
| --- | --- | --- | --- |
| `.xml` `.json` | Yes | Yes | Yes |
| `.py` `.pyw` | Yes | Opt in | Yes |
| `.pl` `.pm` `.perl` | Yes | Opt in | Yes |
| `.sh` `.bash` | Yes | Opt in | Yes |
| `.js` `.mjs` `.cjs` `.jsx` `.ts` `.tsx` | Yes | Opt in | Yes |
| `.yaml` `.yml` | Yes | Opt in | Yes |
| `.jsonl` `.ndjson` `.csv` `.tsv` | Yes | Opt in | No |
| `.ps1` `.rb` `.lua` `.html` `.css` `.vue` | Yes | Opt in | No |
| `.java` `.c` `.h` `.cpp` `.cc` `.cxx` `.hpp` | Yes | Opt in | No |
| `.cs` `.go` `.rs` `.swift` `.kt` `.kts` `.php` `.sql` | Yes | Opt in | No |
| `.ini` `.conf` `.cfg` `.toml` `.properties` | Yes | Opt in | No |
| `.log` `.out` `.trace` `.txt` `.text` | Yes | Opt in | No |
| Custom text extension after adding it | Yes | Opt in | No |

**Reset file types** removes custom types, enables all built-in previews and available highlighting, and selects XML, JSON, Python and Perl for default opening. Existing choices survive an ordinary upgrade.

## Read, copy and refresh

| Task | How |
| --- | --- |
| Change the text size | Under **Settings → Fast Code Viewer**, choose **Compact**, **Standard** (15 px × 1.4) or **Comfortable**, or set a custom size and line height. |
| Navigate | Use **Go to line** and enter a source line number, or **Go to end**. Toggle **Line numbers**, **Wrap** or **Highlight** for this view. |
| Find | Press **Cmd/Ctrl+F** in the preview. Search for single-line, case-sensitive literal text. **Enter** and **Shift+Enter** move forward and back, wrapping at the ends. |
| Copy | Use **Copy selection** or **Copy source**. Both send original line endings to the system clipboard. |
| Edit elsewhere | **Open in default app** sends the original file to the system's associated app, which may execute code. Script, web, programming and custom types prompt first. Open only trusted files. |
| See saved changes | The preview follows file changes reported by Obsidian. Click **Refresh** or run **Refresh current preview** from the command palette if it falls behind. |

## Limits and privacy

The viewer renders the area around the viewport but reads the entire file into memory. By default it asks before reading **over 20 MiB**. Files over **5 MiB** or with a line longer than **16,384 UTF-16 code units** open as plain text. Adjust these limits in plugin settings. Wrapping has a separate, fixed 16,384-unit limit. Large XML and JSON files may have partial highlighting. Minified files keep their original layout.

The viewer stores preferences and up to 64 local reading positions with path and content fingerprints. It does not save file contents, search terms or clipboard text in its history. External apps and clipboard tools have their own data policies.

## Development

`npm run check` runs lint, tests, type checking, a production build and checks on the installable files and embedded notices. `npm run dev` watches the source and rebuilds the root `main.js`. `npm run build` refreshes the installable directory.

[User guide](usage-v1.1.md) · [Synthetic XML benchmark](benchmark-v1.0.md) · [Changelog](../CHANGELOG.md) · [0.2.0 draft notes](release-notes/0.2.0-draft-v1.0.md) · [Roadmap in Chinese](roadmap-v0.5.md) · [Previous README](README-v1.3.md)

[Code Viewer](https://community.obsidian.md/plugins/code-viewer) inspired this independent TypeScript project. Fast Code Viewer runs independently and leaves Code Viewer's settings alone. [MIT license](../LICENSE). The build embeds notices for the project and bundled libraries.

README v1.4
