# Changelog

## [0.2.0](https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/0.2.0)

[Release notes](docs/release-notes/0.2.0-v1.1.md) · [English guide](docs/usage-v1.2.md) · [简体中文使用说明](docs/usage.zh-CN-v1.2.md)

### Added

- Preview 52 built-in text extensions and add custom plain-text extensions. Search and filter file types, manage associations in batches and inspect registration conflicts.
- Use offline syntax highlighting for 17 extensions, including Python, Perl, JavaScript, TypeScript, Shell and YAML. Choose highlighting independently of default opening.
- Choose a reading preset or custom font size and line height. Wrap lines, jump to a source line or the end, copy a selection and resume reading unchanged files.
- Open the original in the system default app. Follow external saves, refresh manually and see when a preview has become stale.
- Use the viewer and its settings in English or Simplified Chinese.

### Changed

- Configure the automatic reading and highlighting limits. Cancel a large read before loading the source or retry later.
- Reject suspected binary data and unsupported encodings before rendering. Preserve the original text of readable files even if the contents do not match the extension.
- Keep saved association choices during upgrades. With no saved list the plugin still requests XML and JSON only.

### Development

- Added synthetic JSON workloads, memory observations and language-independent search checks. Automated tests compare both README support tables with the file type registry.

## [0.1.0](https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/v0.1.0) · Pre-release

[Draft release notes](docs/release-notes/0.1.0-draft-v1.0.md) · [Original changelog](docs/CHANGELOG-v1.0.md)

### Added

- Read-only source viewing on Obsidian Desktop with line numbers, horizontal scrolling and rendering near the viewport.
- Automatic XML and JSON file associations when available, plus **Open in Fast Code Viewer** for supported files even when another plugin handles the extension.
- Optional XML and JSON highlighting with plain-text fallback for large files and long lines.
- Case-sensitive, single-line search across the full file with forward and backward navigation.
- Selection and full-source copying that preserves mixed line endings.
- Confirmation before reading files larger than 20 MiB.

### Development

- Added a [reproducible XML benchmark](docs/benchmark-v1.0.md) with seven synthetic workloads for isolated desktop testing.
- Added automated checks for read-only behavior, file switching, packaging and embedded license notices. GitHub Actions builds temporary test artifacts for pushes to `main` and manual branch runs.
