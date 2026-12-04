# 写概念笔记与主题画布

格式摘译自 kepano/obsidian-skills，固定版本 9c9560a870fd490b0e1a847f2c8401a50e2d931d。原文件为 plugins/obsidian/skills/obsidian-markdown/SKILL.md 和 plugins/obsidian/skills/json-canvas/SKILL.md。许可见同目录 LICENSE。

## Markdown

笔记顶部可用两行独占的三个连字符包住 YAML 属性，aliases、tags 可以是列表。库内用 [[缓存]] 指向文件，用 [[缓存|快取]] 改显示文字，用 [[缓存#失效]] 指向章节。外部资料用标准 Markdown 链接。表格前留一个空行。

## 中文正文（本项目约定）

用术语命名概念，第一段给出定义和适用条件。每次补充应增加一个机制、例子、边界或有依据的纠正。删去问候、复述问题和重复总结。保留尚未核实的条件，缺少依据时暂缓纠正。

## JSON Canvas

.canvas 是 JSON 对象。nodes 中的每个文件节点有唯一 id、type 为 file、Vault 相对路径 file，以及 x、y、width、height。edges 中每条边有唯一 id、fromNode 和 toNode，两个端点须已存在。label 表示关系，fromSide 和 toSide 可省略。追加节点时保留原坐标与原字段。

本项目只在确认写入后追加选中的节点和边。图上的学习顺序本身不能作为知识关系的依据。
