# Fast Code Viewer user guide

**English** · [简体中文](usage.zh-CN-v1.2.md) · [Installation and file types](../README.md)

Guide v1.2 for Fast Code Viewer `0.2.0` on desktop. The plugin uses Obsidian's interface language, with English as the fallback. Follow these steps in a test vault.

## Install or upgrade

Download `main.js`, `manifest.json` and `styles.css` under **Assets** on the [0.2.0 release page](https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/0.2.0). For a new installation, place them directly in `.obsidian/plugins/fast-code-viewer/` in your vault. To upgrade, close previews, disable the plugin and back up its folder outside the vault. Replace only those three files in the existing folder and keep `data.json` if present. Reload the vault and enable the plugin.

## Check the upgrade

1. Confirm that Fast Code Viewer shows `0.2.0` under **Settings → Community plugins**. If an old version appears, check the installation folder, verify that all three files are from the same build and reload the vault.
2. Check the reading preset, limits and file types under **Settings → Fast Code Viewer**. The plugin reuses valid preferences from `data.json` if present. On first use or without a saved association list, it requests XML and JSON only.
3. Test both clicking and right-clicking a sample file. If registration failed, use the status table below. Avoid **Reset file types** during the check because it removes custom types and also selects Python and Perl.

## Find a value and copy its line

Create a new file called `example.py` in the test vault. Use a text editor to save these three lines as UTF-8.

```python
region = "west"
timeout = 30
retry_timeout = 60
```

1. Right-click `example.py` in Obsidian's file explorer and choose **Open in Fast Code Viewer**. If the file is missing, turn on **Settings → Files and links → Show all file types**. If only the menu item is missing, check **Preview** for `.py` under **Settings → Fast Code Viewer → File types**.
2. Choose **Go to line**, type `1` and press **Enter** to start at the top. Click **Find** or press **Cmd+F** on macOS or **Ctrl+F** on Windows or Linux with the preview focused. Enter `timeout` and press **Enter**. The first match is on line 2. Press **Enter** again for line 3 and **Shift+Enter** to go back. Forward search starts at the cursor or the end of the selection. It wraps around and includes text outside the visible area.
3. Try `TIMEOUT`. **No match** means that exact string was absent. Find accepts single-line, case-sensitive text and treats punctuation literally.
4. Press **Escape** to close Find. Select the full line `timeout = 30` and click **Copy selection**. Searching alone selects only the matching text. With the source focused you can also use **Cmd/Ctrl+C**.
5. For the entire file use **Copy source**. The plugin sends the original line endings to the clipboard and excludes displayed line numbers and soft wraps.

## Choose what a click opens

In **Settings → Fast Code Viewer → File types**, each extension has three controls.

| Control | What it changes |
| --- | --- |
| Preview | Allows manual viewing. Turning it off clears the extension's default opening and highlighting choices. Check both again if you later restore preview. |
| Default open | Requests that Obsidian open this type in the viewer in this vault. Disable and re-enable the plugin to apply or release an association. |
| Highlight | Sets the initial coloring preference for eligible files. The toolbar switch affects the current preview only. |

**Example.** To open Python on click but keep Perl manual, search for `Python` and click **Associate matches**. Search for `Perl` and use **Unassociate matches** if needed. Both operations skip types with preview off. To associate both languages together, use **Enable Python and Perl**. This shortcut covers `.py`, `.pyw`, `.pl`, `.pm` and `.perl` regardless of the search filter.

After re-enabling the plugin, check the row for each extension.

| Status | Next step |
| --- | --- |
| Registered | Click a file to open it here. |
| Not selected | Right-click for a one-off preview. |
| Re-enable the plugin to apply | Disable and enable Fast Code Viewer under **Community plugins**. |
| Conflict or registration failure | Another handler may own the extension. For example, keep `.xml` with that handler and use **Open in Fast Code Viewer** when needed. Clear **Default open** if you want to stop requesting it. |

**Add a text format.** Enter `.story` in the custom extension field and click **Add text type**. It starts as manual plain text. You can opt in to default opening. Enter a single suffix without a path or wildcard. Built-in, reserved and known binary extensions are blocked.

**Reset carefully.** Without saved choices, the viewer requests `.xml` and `.json` only. Confirming **Reset file types** removes custom types, restores all built-in previews and available highlighting, and selects XML, JSON, Python and Perl for default opening. Reading preferences stay intact. To keep only XML and JSON associated, clear the extra choices before re-enabling the plugin.

## Read long files

- **Go to line** takes an original line number starting at 1. Press **Enter** to jump or **Escape** to cancel. **Go to end** goes to the end of the last line. Both actions are available in the command palette with a preview active.
- **Line numbers** and **Wrap** change the current view. Long lines initially scroll horizontally. Wrapping does not reformat compressed XML or JSON, change line numbers or insert newlines.
- In **Settings → Fast Code Viewer**, choose **Compact** (14 px × 1.4), **Standard** (15 px × 1.4) or **Comfortable** (16 px × 1.5). You can also set an integer size of 12–24 px and a line height of 1.2–2.0 with up to two decimal places. Changes apply to text and line numbers in open previews. The viewer uses Obsidian's monospace font with local fallbacks.
- Reopen an unchanged file to resume near the saved position. A changed file or unavailable position may take you back to the start.

## Decide whether to load a large file

| Limit | Default | Allowed values | When exceeded |
| --- | --- | --- | --- |
| Automatic reading | 20 MiB | 1–256 MiB | Confirm before reading the entire file. |
| Highlighting | 5 MiB | 1–32 MiB | Read as plain text. |
| Longest line for highlighting | 16,384 UTF-16 units | 1–65,536 | One long line turns off highlighting for the file. |
| Longest line for wrapping | 16,384 UTF-16 units | Fixed | Use horizontal scrolling. |

Change the first three limits in plugin settings and reopen the file. Higher limits can increase memory use or delay scrolling. At the reading prompt, **Open anyway** loads the whole file into memory. **Cancel** skips the read. Use **Retry** later, or choose **Open in default app** at the prompt to pass the original file to another app.

A 6 MiB JSON file opens directly as plain text at the default limits. A 21 MiB file asks first. Even small files can exceed the line limit. Highlighting can catch up after a jump, and large XML or JSON files may only show color in parts of the visible area.

## Edit elsewhere and check the result

1. Check your operating system's default app for the extension. **Open in default app** hands it the original file. The app may run scripts and may not be an editor. Change the system association if you want a different app.
2. Only open trusted files. Scripts, web files, programming languages and custom types ask for confirmation. Choose **Cancel** if unsure. Other types such as XML and JSON may open directly.
3. Save changes in the external app. The preview updates when Obsidian reports a change. If needed, click **Refresh** or run **Refresh current preview** from the command palette.
4. If the preview is marked out of date, check the original and choose **Retry** before relying on the displayed text. After a rename, check that the new suffix is supported. If a file disappears, Obsidian may close the tab or the viewer may report a missing file.

## Understand a warning

- **Binary data or unsupported encoding.** Check the real file format and encoding. Use a UTF-8 text copy for testing. Changing a filename to `.xml` does not convert the bytes.
- **Unexpected text under a familiar extension.** Valid UTF-8 text can appear even if the contents are malformed JSON or XML. Highlighting uses the extension and does not validate syntax or run the code.
- **Privacy.** The plugin works offline. It stores preferences and up to 64 reading positions locally, using fingerprints of paths and contents plus offsets. It keeps search terms in the view. Copying sends text to the system clipboard, and opening externally gives another app access to the original.
