# Fast Code Viewer

**English** · [简体中文](README.zh-CN.md) · [User guide](docs/usage-v1.2.md)

[![CI](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml)

Read large XML, JSON and source files in Obsidian. Jump to an error line, find a value anywhere in the file and copy the exact text. The viewer works offline and leaves the original untouched.

**Fast Code Viewer 0.2.0** requires Obsidian Desktop 1.15.1 or later. The interface follows Obsidian's language setting and supports Simplified Chinese and English. Other languages use English. This release was tested on macOS. Windows and Linux verification is pending. Mobile is unsupported.

## Install 0.2.0

1. Open the [0.2.0 release page](https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/0.2.0). Under **Assets**, download all three files — `main.js`, `manifest.json` and `styles.css`. The source code archives are for developers.
2. In your vault, create `.obsidian/plugins/fast-code-viewer/` and place the three files directly inside it. If you already have the plugin, follow the upgrade steps below.
3. Reload the vault and enable **Fast Code Viewer** under **Settings → Community plugins**. Check that the version is `0.2.0`.

## Upgrade from an earlier build

1. Close the plugin's previews, disable **Fast Code Viewer** and back up its folder outside the vault.
2. Download all three assets from the [0.2.0 release page](https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/0.2.0). Replace only `main.js`, `manifest.json` and `styles.css` in the existing plugin folder. Keep `data.json` if present.
3. Reload the vault, enable the plugin and confirm version `0.2.0`. Check your reading settings and file associations under **Settings → Fast Code Viewer**.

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

### Install a development build

With Node.js 22.18+ and npm, run `npm ci` and then `npm run check` at the repository root. Copy all three files from `dist/fast-code-viewer/` into `.obsidian/plugins/fast-code-viewer/` in a test vault. Reload the test vault and enable the plugin.

You can also get a `fast-code-viewer-<SHA>` artifact from a successful [CI run](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml) triggered by a push to `main` or a manual branch run. Sign in and download it within seven days. Check the commit before using the extracted files.

[User guide](docs/usage-v1.2.md) · [Synthetic XML benchmark](docs/benchmark-v1.0.md) · [Changelog](CHANGELOG.md) · [0.2.0 release notes](docs/release-notes/0.2.0-v1.1.md) · [Roadmap in Chinese](docs/roadmap-v0.5.md) · [Previous README](docs/README-v1.4.md)

[Code Viewer](https://community.obsidian.md/plugins/code-viewer) inspired this independent TypeScript project. Fast Code Viewer runs independently and leaves Code Viewer's settings alone. [MIT license](LICENSE). The build embeds notices for the project and bundled libraries.

README v1.5
