# API 与工具契约

除项目列表外，路径均以 `/api/projects/{id}/` 开头。网页的 token 由当前项目、存档代次和配置标识生成。所有网页 POST 使用最近一次响应的 token。

| 方法与路径 | 请求字段 | 结果 |
| --- | --- | --- |
| GET /api/projects | 无 | 项目列表或各配置的错误。 |
| GET state | 无 | 状态、可用动作、提示状态、证据、活动统计与 token。 |
| POST action | token、id | 执行当前允许的演示动作，清除旧提示，返回新视图。 |
| POST reset | token | 重置当前项目进度，保留活动历史。 |
| POST hint | token，及 level 和可选 text，或 more=true | 保存待查看提示或空结果。more 请求从当前已查看提示推进到同主题下一个可用级别。 |
| POST review | token、decision（reveal 或 dismiss） | 查看或跳过待处理提示，返回更新后的视图。 |
| POST feedback | token、rating（helpful 或 unhelpful） | 给当前已查看的提示评价一次，记录事件并返回更新后的视图。 |
| POST engine-hint | revision、level、state、可选 text | 返回 hint、mode、revision、projectVersion。hint 可为 null。 |

上表中的 POST 使用 JSON 对象，请求体上限 8192 字节，问题最多 300 字，level 为 1、2 或 3。引擎提交完整的项目状态字段和正整数 revision。请求来自本机；浏览器 Origin 存在时必须匹配服务地址。

400 表示输入无效，403 表示来源不允许，404 表示项目或路由不存在，405 表示方法错误，409 表示状态冲突、配置变更或当前动作不可用，413 表示请求超限，415 表示请求类型错误，422 表示项目配置校验失败。模型并行槽位（2 个）占满时立即走规则。网页遇到 409 先刷新状态。引擎重试前重新采样，并在使用响应时再次核对 revision。

引擎请求只读取传入快照。模型只参与选择符合上限的候选 ID，网页进度由显式演示动作处理。

## UE 试玩报告接口

- GET /api/projects/escape/playtests 按开始时间和 ID 降序返回全部会话摘要，网页每 20 场分页。
- GET /api/projects/escape/playtests/{id} 读取报告。
- POST /api/projects/escape/playtests 接收 UTF-8 JSON，最大 256 KiB。会话含 id、startedAt、map、build、automated、truncated 和按时间排序的 events。事件含相对毫秒数 at、kind、statue/door/plate 的 state，以及适用的 detail 或 level。

### 复现卡与版本对比

- GET /api/projects/escape/playtests/{id}/reproduction 获取复现证据与已保存的复验状态。
- POST /api/projects/escape/playtests/{id}/reproduction 保存 notes、status、revision 和可选 retestId。verified 需要另一场同关卡、标有构建且未截断的记录。备注与关联在同一事务内写入。新建 revision 为 0，旧修订写入返回 409。
- POST /api/projects/escape/playtests/{id}/classification 设置 buildLabel。空字符串清除标签，原始 UE 构建信息继续保留。
- GET /api/projects/escape/playtests/comparison 读取全量，按地图、来源、构建、批次、规则版本分组。先排除未标记，再排除其余截断记录。total = excluded + 各组 count 之和。每组 ids 提供下钻，issues 为按阶段去重的会话 ID，reached 为观察到各状态的会话数。
- GET /api/projects/escape/playtests/{id}/control 返回同地图、规则版本、构建及来源下最近一场有入槽至开门、未截断且不含复核信号的其他报告。无匹配返回 null。
- GET /api/projects/escape/playtests/{id}/related 按 PRD 8.5 复查相似案例。返回最多 5 条，包含 id、target、notes、startedAt、build、result。结果为 recurring、advanced 或 unknown。

### v0.6 兼容扩展

- engine-hint 新增 trace，含 policy、reason、candidates、selected。选择原因包括 ranked、empty、validated、abstain、invalid、timeout、busy 和 unavailable。网页 proposal 仅在查看后返回 trace。模型决策等待预算 350 毫秒。
- 会话可选字段 batchId、buildId、ruleVersion、attemptId 均为去除首尾空格的非空字符串，输入至多 80 字符。已写入 buildId 的原始记录不允许手工覆盖，返回 409。缺失字段不影响旧记录导入。每个文件仍只表示一场记录。
- 新增事件 kind 为 exit_crossed。end.detail 增加 quit、load 和 restart。明确越过出口优先产生 completed，否则按三种明确结束原因判断。仅 manual 或 level_exit 时 outcome 为 unknown。500 条及 256 KiB 限制保持不变。
- 报告的 hintReview 记录 at、id、level、stage、target、result 和推进时的 elapsed（毫秒）。advanced、expired、unknown 分别表示 60 秒内推进、超窗和观察不足。时间基于原始相对毫秒数。


## 玩家大厅与游戏状态

- 项目列表可返回 lobby 展示摘要。游戏状态的 lobby 包含匹配当前状态的 stage、finish 和可选 moves，供试玩界面渲染。缺少 lobby 的老项目仍可用。
- POST /api/projects/{id}/player-action 使用该游戏的 token 和动作 ID，拒绝 developerOnly 动作。原 action 路径继续供本机调试。状态变化会让旧提示失效。
- GET /covers/{id}.png 从项目的封面目录读取 PNG。封面 ID 遵循项目键名格式。

## v0.7 自适应辅助与自动试玩

- POST hint 可传 `adaptive: true`。仍要求 level 为 1、2 或 3（或 more=true），候选遵循状态、主题、剧透上限。`alternate: true` 可在已查看提示的同级合法候选中换一个方向。已查看提示的 trace.adaptive 返回选择依据 reason（state、intent、memory、alternate、empty）与 considered 候选 ID。
- 配置 hints 新增可选 `adaptiveOnly`（仅供自适应浏览器提示使用）和 `keywords`（最多 12 个用于问题相关性排序的关键词）。原有引擎提示及离线表仍使用原候选。
- GET state 与浏览器状态变更响应新增 memory 摘要。POST forget-memory 使用当前 token 清除本项目的记忆和提示草稿，保留试玩事件与世界状态。历史记忆从升级后的交互开始累计；配置变化会清除旧提示的个别评价，但保留累计统计。
- POST autoplay 接收 persona（strategist、novice 或 explorer）、runs（1–20，默认 6）、seed（0–4294967295，默认 42）、maxSteps（1–60，默认 30）。无须玩家 token，因为它只计算独立模拟，不读取或改变玩家状态。返回批次统计、最短成功步数、覆盖率、缺少一级提示的非终局状态和逐步状态轨迹。失败结局来自游戏规则，deadEnd 表示没有可用动作，stepLimit 表示达到步数限制，incomplete 表示图搜索上限影响判断。相同配置和参数得到相同结果。
