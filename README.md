# Game Hint Agent Platform

可复用的多游戏提示 Agent。每个项目通过 JSON 定义游戏状态、证据、提示和浏览器演示动作。SQLite 按项目保存进度、提示草稿和操作记录。

## 现场展示

双击 Start-Design-Demo.cmd，打开本机的玩家游戏大厅。大厅提供雕像密室、温室调度和星火回合。在右上角进入开发者后台可展示 46 场模拟试玩、反馈证据和版本复验。正常试玩数据使用独立的工作区。查看 [展示路线与设计说明](docs/design-studio.md)。

## 打开工作台

Windows 双击 **Start-Platform.cmd**。也可以在项目目录用 Node.js 22.13 或更新版本运行：

```powershell
node platform/server.mjs
```

打开 [本地工作台](http://127.0.0.1:8789/)。从「试玩会话」导入 UE 记录或打开诊断报告，从「玩家提示」切换密室与温室演示。报告可下载，也可保存一张带证据的复现卡。跨构建对比使用报告页填写的项目版本标签。

- [试玩指南与 UE 诊断](docs/playtest_guide.md)
- [项目配置、数据库和游戏引擎接入](platform/README.md)
- [项目文档](docs/milestone.md) · [产品需求（PRD）](docs/PRD.md)
- [MIT 许可证](LICENSE)

运行 `node --test` 验证项目切换、存档恢复、提示约束和配置更新。

## v0.6 试玩诊断

在「试玩会话」导入已有记录，打开「诊断报告」逐帧检查快照。保存项目构建标签后可查找同版本开门对照，再从「复现卡」关联第二场记录。回到其他相似报告点击「查找相似复验记录」。在「版本对比」按地图、来源、批次与规则查看全量统计，展开卡点可直达会话。

运行 `node --test` 验证平台。运行 `node platform/compile-hints.mjs escape escape-hints.json` 导出离线提示表。输出文件若已存在，请指定新的文件名。UE 端加载尚待集成。细节见 [PRD](docs/PRD.md) 与 [接口契约](docs/contracts.md)。

## 玩家大厅与新游戏接入

[大厅演示与游戏配置](docs/player-lobby.md) 说明如何用 JSON 注册新游戏、配置封面、撰写随状态变化的提示和确认对局结局。
