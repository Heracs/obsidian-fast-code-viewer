# Fast Code Viewer

[English](README.md) · **简体中文** · [使用说明](docs/usage.zh-CN-v1.2.md)

[![CI](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml)

在 Obsidian 中只读查看大型 XML、JSON 和源代码文件。可以直接跳到报错行，在全文中查找某个值，或按原样复制一段代码。插件离线运行，不改动原文件。

**Fast Code Viewer 0.2.0** 需要 Obsidian 桌面版 1.15.1 或更高版本。界面跟随 Obsidian 的语言设置，支持简体中文和英文，其他语言使用英文。本版已在 macOS 上测试，Windows 和 Linux 尚待实机验证，暂不支持移动端。

## 安装 0.2.0

1. 打开 [0.2.0 下载页](https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/0.2.0)，在 **Assets** 下分别下载 `main.js`、`manifest.json` 和 `styles.css` 三个文件。手动安装无需下载源码压缩包。
2. 在库中创建 `.obsidian/plugins/fast-code-viewer/` 目录，将三个文件直接放入其中。已安装过此插件的用户请按下方步骤升级。
3. 重新加载当前库，在 **设置 → 第三方插件** 中启用 **Fast Code Viewer**，确认版本为 `0.2.0`。

## 从旧版升级

1. 关闭插件的预览标签页，停用 **Fast Code Viewer**，将原插件目录备份到库外。
2. 从 [0.2.0 下载页](https://github.com/Heracs/obsidian-fast-code-viewer/releases/tag/0.2.0) 下载三个附件。在原插件目录中只替换 `main.js`、`manifest.json` 和 `styles.css`，保留已有的 `data.json`。
3. 重新加载当前库，启用插件并确认版本为 `0.2.0`。在 **设置 → Fast Code Viewer** 中核对阅读设置和文件关联。

## 打开文件

直接单击 XML 或 JSON 文件。要查看 Python（`example.py`）或 Perl（`example.pl`），右键单击文件并选择**用 Fast Code Viewer 打开**。如果文件列表里找不到它，请在 **设置 → 文件与链接** 中开启**显示所有文件类型**。

想让脚本也能单击打开，可到 **设置 → Fast Code Viewer → 文件类型**，点击**关联 Python 和 Perl**，或为各个扩展名单独勾选**默认打开**。停用并重新启用插件后生效。此设置仅影响当前库内的打开方式。

如果其他插件已接管 `.xml`，对应行可能显示**冲突或注册失败**。保留**允许预览**，仍可通过右键菜单打开。其他扩展名可以继续注册。

## 支持的文件类型

52 个内置扩展名均支持预览 UTF-8 文本。**默认打开**列表示没有已保存选择时插件会尝试注册哪些类型。**语法高亮**列表示在未超限时能否着色。

| 扩展名 | 允许预览 | 默认打开 | 语法高亮 |
| --- | --- | --- | --- |
| `.xml` `.json` | 是 | 是 | 是 |
| `.py` `.pyw` | 是 | 可选 | 是 |
| `.pl` `.pm` `.perl` | 是 | 可选 | 是 |
| `.sh` `.bash` | 是 | 可选 | 是 |
| `.js` `.mjs` `.cjs` `.jsx` `.ts` `.tsx` | 是 | 可选 | 是 |
| `.yaml` `.yml` | 是 | 可选 | 是 |
| `.jsonl` `.ndjson` `.csv` `.tsv` | 是 | 可选 | 否 |
| `.ps1` `.rb` `.lua` `.html` `.css` `.vue` | 是 | 可选 | 否 |
| `.java` `.c` `.h` `.cpp` `.cc` `.cxx` `.hpp` | 是 | 可选 | 否 |
| `.cs` `.go` `.rs` `.swift` `.kt` `.kts` `.php` `.sql` | 是 | 可选 | 否 |
| `.ini` `.conf` `.cfg` `.toml` `.properties` | 是 | 可选 | 否 |
| `.log` `.out` `.trace` `.txt` `.text` | 是 | 可选 | 否 |
| 新增的自定义文本类型 | 是 | 可选 | 否 |

确认**恢复默认类型**后，插件会移除自定义类型，允许预览全部内置类型，打开所有受支持的高亮，并勾选 XML、JSON、Python 和 Perl 的默认关联。常规升级会保留既有选择。

## 阅读、复制和刷新

| 任务 | 操作 |
| --- | --- |
| 调整显示 | 在 **设置 → Fast Code Viewer** 中选择紧凑、标准（15 px × 1.4）、舒适，或自定义字号和行高。 |
| 定位 | 选择**跳转到行**并输入原文行号，或直接**跳到末尾**。工具栏的**行号**、**软换行**和**语法高亮**仅影响当前视图。 |
| 查找 | 在预览中按 **Cmd/Ctrl+F**，输入单行文本，按原文精确匹配并区分大小写。**Enter** 查找下一个，**Shift+Enter** 查找上一个，到达边界后循环。 |
| 复制 | 使用**复制选区**或**复制原文**，写入系统剪贴板时保留原始换行符。 |
| 外部编辑 | **用默认应用打开**会将原文件交给系统关联的应用，该应用可能直接运行代码。脚本、网页开发、编程语言及自定义类型会先请求确认。仅打开信任的文件。 |
| 查看保存结果 | Obsidian 通知文件变化后预览会自动更新。如果内容没有跟上，点击**刷新**，或在命令面板运行**刷新当前预览**。 |

## 大文件和隐私

查看器只渲染可见区域附近的内容，但会把整个文件读入内存。默认情况下，文件超过 **20 MiB** 时会先请求确认。文件超过 **5 MiB**，或任意一行超过 **16,384 个 UTF-16 码元**，会使用纯文本显示。以上三项上限可在插件设置中调整。软换行另有独立的 16,384 码元固定上限。较大的 XML 和 JSON 可能只在部分区域着色。压缩成单行的文件保留原始排版。

插件保存偏好设置，并在本地记录最多 64 条阅读位置，包括路径摘要、内容摘要和原文偏移量。阅读记录不保存正文、搜索词或剪贴板文本。外部应用和剪贴板工具按各自的规则处理数据。

## 开发

`npm run check` 执行代码检查、测试、类型检查、生产构建，并核验安装文件和内嵌许可声明。`npm run dev` 监听源码变化，重新生成根目录的 `main.js`。`npm run build` 更新安装目录。

### 在测试库中安装开发版

使用 Node.js 22.18+ 和 npm，在项目根目录依次运行 `npm ci` 和 `npm run check`。将 `dist/fast-code-viewer/` 下的三个文件复制到测试库的 `.obsidian/plugins/fast-code-viewer/` 目录，重新加载测试库并启用插件。

也可从推送至 `main` 或手动运行分支触发且已成功完成的 [GitHub Actions 检查](https://github.com/Heracs/obsidian-fast-code-viewer/actions/workflows/ci.yml)中获取 `fast-code-viewer-<SHA>` 构建包。请登录 GitHub，在七天内下载并解压，使用前核对所属提交。

[使用说明](docs/usage.zh-CN-v1.2.md) · [合成 XML 基准测试](docs/benchmark-v1.0.md) · [变更记录](CHANGELOG.md) · [0.2.0 发行说明（英文）](docs/release-notes/0.2.0-v1.1.md) · [开发路线图](docs/roadmap-v0.5.md) · [上一版中文 README](docs/README.zh-CN-v1.4.md)

本项目借鉴了 [Code Viewer](https://community.obsidian.md/plugins/code-viewer) 的设计思路，使用 TypeScript 独立实现，可以单独运行，保留原插件配置。采用 [MIT 许可](LICENSE)，构建包内嵌项目和所含依赖的许可声明。

README v1.5
