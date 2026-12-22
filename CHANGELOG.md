# Changelog

## Unreleased

The current development target is [0.1.0](docs/release-notes/0.1.0-draft-v1.0.md).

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
