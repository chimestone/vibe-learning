# Vibe Learning

在浏览器里写一句想学的东西，AI 用文字和 SVG 图解回答。读到不懂的地方，可以选中原文继续问；想留下知识时，再把选中的概念和关系整理进 Obsidian。

本仓库基于 [Tasihi89/vibe-learning](https://github.com/Tasihi89/vibe-learning)，加入 Windows 启动支持、Obsidian 笔记与 Canvas 归档、网页笔记引用，以及共用主题样式。问答后端使用本机 Claude Code 的登录和额度，页面与正式笔记以中文为主。

## 可以怎样学

- **看图理解。** 回答配有 SVG 图解，过程类内容可以逐步翻阅。
- **选段追问。** 选中回答里的文字提出问题，追问显示在备注卡中，也能展开成独立页面。
- **复述检查。** 用自己的话解释，AI 对照并画出你的理解；图解可以收藏到首页的“思维模型”。
- **整理知识。** 按主题收集问答，由 AI 提议概念、补充和关系，用户修改、遴选并确认写入。
- **引用旧笔记。** 开启检索后，回答可以采用已有笔记的片段。在网页点击“依据”看引用时的原文，点击“当前全文”看目前版本。

![首页与学习项目，上游演示截图](docs/images/home.png)

![逐步图解，上游演示截图](docs/images/step.png)

以上为上游演示截图。当前页面包含新增的整理入口，配色跟随系统浅色或深色模式。

## Windows 安装与启动

准备 Node.js 18 或以上版本，以及已安装、可用的 Claude Code。需要登录时，在终端运行 `claude auth login`。安装脚本使用现有的 Node.js 和 Claude Code。

下载本仓库后，在 PowerShell 中进入项目目录，运行

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

安装完成后会在项目目录生成 **Vibe Learning.lnk** 和 **Start Vibe Learning.ps1**。双击快捷方式即可打开网页，服务在后台运行。默认地址为 [http://127.0.0.1:4178/](http://127.0.0.1:4178/)。

可选安装参数

```powershell
# 同时生成桌面快捷方式
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -DesktopShortcut

# 只生成启动入口
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -NoOpen
```

Windows 安装脚本默认将学习记录放在本项目的 `data/` 下。需要沿用其他位置时，在安装前设置绝对路径

```powershell
$env:VIBE_LEARNING_HOME = 'D:\LearningData\vibe-learning'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

启动入口会记住所选数据目录。安装脚本不会自动把项目注册到全局 skill 目录。

### 调试、停止与配置

在默认 Windows 安装目录中，可用以下命令前台查看日志

```powershell
$env:VIBE_LEARNING_HOME = Join-Path $PWD 'data'
node serve.mjs run
```

停止该数据目录对应的服务

```powershell
$env:VIBE_LEARNING_HOME = Join-Path $PWD 'data'
node serve.mjs stop
```

如果启动时指定过数据目录或端口，调试和停止时使用同样的配置。直接运行 `node serve.mjs` 时，未设置数据目录会使用用户目录下的 `~/.vibe-learning/`。

| 环境变量 | 用途 |
|---|---|
| `VIBE_LEARNING_HOME` | 应用学习数据目录 |
| `VIBE_LEARNING_PORT` | 本机端口，默认为 `4178` |
| `VIBE_LEARNING_CLAUDE` | Claude 可执行文件的完整路径 |
| `VIBE_LEARNING_EFFORT` | 思考强度，默认 `high` |
| `CHROME` | 页面检查使用的 Chrome 或 Edge 路径 |

安装前设置的端口、Claude 路径和思考强度会写入启动入口。默认请求 Opus 档位，沿用本机 Claude Code 的模型映射和计费配置。回答耗时取决于模型、资料检索和问题复杂度。

## 从问答到笔记

1. 在首页输入问题，点发送按钮或按 Enter 开始学习。输入框旁的“换行”和 Shift+Enter 都可以插入新行。
2. 在回答中选中不懂的文字，点“问 Claude”继续追问。目录和地图用于回到之前的页面。
3. 要保存知识时，在学习页打开“整理”，展开“笔记库设置”，填写已有 Obsidian Vault 的绝对路径并确认绑定。
4. 勾选“将本主题纳入整理”。已有问答与之后的追问都会成为候选。点“分析”获得建议，再修改意图、正文、目标笔记及画布关系。
5. 勾选本页要写入的条目，点“预览本页选中项”检查目标和差异，最后点“确认写入”。

辅助理解可以补充到已有笔记；新概念可以新建或复用笔记。画布只加入用户选中的概念与关系。后续追问仍须单独审阅和确认。

遇到冲突时，按页面显示的文件状态重新预览。执行中断后，可对未完成的计划继续写入；已成功写入又被手工修改的文件会进入冲突处理。

### Vault 中的三个目录

```text
<Obsidian Vault>/
└── vibe-learning/
    ├── notes/       概念 Markdown 笔记
    ├── canvases/    主题 Canvas，文件节点引用概念笔记
    └── assets/      用户选中并随笔记保存的附件
```

不同主题可以引用同一份概念笔记。应用使用稳定身份和 Vault 内相对路径定位笔记与画布文件。

### 在网页核对旧笔记

在笔记库设置中开启“提问时检索笔记”，应用会在专用的 `vibe-learning/notes/` 内寻找相关片段。相关片段可能随提问发送给当前模型服务。

回答采用了有效来源时，正文旁会显示“依据”按钮。历史原文以独立快照保存，原笔记改写或移走后仍可回看；“当前全文”入口显示现在的内容或不可用状态。快照保存在应用数据目录，问答记录只保留引用映射。

## 数据与迁移

| 位置 | 保存的内容 |
|---|---|
| 应用数据目录 | 学习项目、完整问答、资料、审阅决定、写入计划和引用快照 |
| Vault 的 `vibe-learning/` | 正式笔记、Canvas 和附件 |
| 项目代码目录 | 页面、服务、格式规则、安装脚本和测试 |

完整迁移需要同时复制应用数据目录和 Vault。在新位置配置 `VIBE_LEARNING_HOME`，并在网页重新绑定 Vault。只复制 Vault 时，可以在 Obsidian 中阅读正式知识；网页的完整问答历史和引用快照需要应用数据。

学习数据、测试产物和本机启动入口已列入 `.gitignore`。自行提交文件前仍应检查暂存内容。

## 当前状态与已知问题

Windows 下已完成归档并发、写入恢复、关系审阅、历史引用和长术语图形的自动化复验，仓库测试共 11 项通过。实体触屏和操作系统中文输入法候选窗仍待人工核验。Mac 沿用上游启动支持，本分支新增功能的实测主要在 Windows 上完成。

当前仍有两处导航问题

- 未发送的选段备注草稿，在进入整理页再返回后可能丢失。进入整理前先发送需要保留的追问。
- 在新标签页打开整理时，“返回学习页”可能没有效果。可以回到原来的学习标签。

这两项列入后续修复。偶发 Windows `EPERM` 的原始原因仍未确认；已有测试覆盖模拟写入失败及恢复。

## Mac 使用

本分支保留上游的 Mac 安装脚本与应用入口。`install.sh` 默认下载上游仓库；要安装当前分支的本地副本，在本仓库目录运行

```bash
VIBE_LEARNING_SOURCE="$PWD" bash install.sh
```

安装脚本使用 `rsync --delete` 同步到安装目标。若目标中有自己的代码改动，先备份后再执行。默认安装目录为 `~/.claude/skills/vibe-learning/`，学习数据目录为 `~/.vibe-learning/`。安装完成后可以打开 Vibe Learning 应用，或在 Claude Code 中使用 `/vibe-learning`。

## 开发与验证

修改前阅读 [AGENTS.md](AGENTS.md)，数据格式见 [schema.md](schema.md)。项目使用 Node.js 内置模块和本地 `vendor/` 页面库。

```powershell
# 归档、并发恢复与 Windows 服务集成测试
npm test

# 独立浏览器测试，使用临时数据与 Vault
node test/personal-learning-browser.mjs

# 检查一份学习项目，包含四档窗口和既有交互
node check.mjs <学习项目目录>
```

页面测试需要本机 Chrome 或 Edge。`e2e.mjs` 会实际调用 Claude，消耗模型额度，使用隔离数据目录运行。

| 文件 | 职责 |
|---|---|
| `serve.mjs` | 本机 HTTP 服务与 Claude 调用 |
| `archive.mjs` | 归档、跨进程提交、笔记检索与引用快照 |
| `home.html`、`template.html`、`archive.html` | 首页、学习页和整理页 |
| `theme.css` | 页面共用主题 |
| `answer-spec.md`、`topic-spec.md` | 回答与开题规则 |
| `docs/obsidian/` | 内置的 Obsidian 格式摘译及许可 |
| `docs/personal-learning-spec.zh-CN.md` | 功能规格与后续补充规格入口 |

服务监听 `127.0.0.1`。学习问答模型默认可读当前学习项目和配置的资料路径，可写项目的 `files/`，可上网查资料；归档由程序根据用户批准写入 Vault。更广的本机读取权限可通过数据目录的设置开启。问答与所用资料会经过当前配置的模型服务，使用前确认自己的 Claude Code 配置。

当前后端使用 Claude Code。接入其他命令行模型需要适配服务调用、工具权限和回答格式。

## 来源与许可

本项目采用 [MIT 许可](LICENSE)。原始项目由 [Tasihi89](https://github.com/Tasihi89/vibe-learning) 开发，本分支位于 [chimestone/vibe-learning](https://github.com/chimestone/vibe-learning)。页面依赖的许可见 [vendor/README.md](vendor/README.md)，内置 Obsidian 格式摘译的来源版本和许可见 [docs/obsidian/](docs/obsidian/)。
