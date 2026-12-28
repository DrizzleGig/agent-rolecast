# agent-rolecast

简体中文 · [English](./README.en.md) · [Windows 下载](https://github.com/DrizzleGig/agent-rolecast/releases/download/v0.23.0/agent-rolecast-0.23.0-win.zip) · [npm](https://www.npmjs.com/package/agent-rolecast/v/0.23.0) · [视频演示](https://www.bilibili.com/video/BV11ESczXEuJ/)

**给 Codex 和 DSH 用的本地分工面板。** 逐项核对谁来做、用哪个模型、能读写什么、预计消耗多少。确认和启动分开操作，收到结果后可以按原运行号查回执和用量。可独立使用，无需安装 agent-beat。

## v0.23.0 正式版 · 返工闭环与持续验收

从项目验收发起返工，在原变更集和身份任务之间切换。对比返工稿后逐块采纳，重新核对失败项与过期检查，汇总轮次预算和最终验收记录。每次派遣、写入、检查和回滚均独立授权。脚本以本机用户权限运行，请先核对目录及命令。[操作指南与实测范围](./docs/P23.zh-CN.md)

## v0.22.0 · 多文件变更集与项目验收

在 **交付成果** 中新建变更集，逐文件核对和采纳差异块。应用前核对全组，保存原文并复读校验。**项目验收** 支持分别确认构建、测试与质量检查，记录验收决定、导出报告，按失败位置交给原身份返工。写入、命令和返工分别确认。检查脚本拥有本机用户权限，模拟面板也会实际写入并运行用户确认的脚本，请只在可信项目操作。[操作指南与实测范围](./docs/P22.zh-CN.md)

## v0.21.0 · 应用成果与交接

在 **交付成果** 中逐项对比并应用到项目文本文件。每个文件单独确认，写入前保留原稿，复读后可从 **写入记录** 核对并回滚。**重新交接** 可以把选中版本或摘录交给下一位身份，确认后只建立独立待审任务。执行仍需另外核准和启动。**备份与恢复** 支持加密下载原件、修订和写入前副本。[操作步骤、验证范围与限制](./docs/P21.zh-CN.md)

## v0.20.0 · 交付成果中心

从任务工作台打开 **交付成果**，可预览交付正文和暂存文本文件，检索当前项目与宿主的历史稿件。基于验收原件修改副本，比较差异后单独确认本地重新交付。选中多个身份的成果后可调整顺序，核对文件内容，再下载 TXT、Markdown 或 JSON。修订保存在本机，未另行加密，不会改写原验收或自动派遣。[操作与验证范围](./docs/P20.zh-CN.md)

## v0.19.0 · 任务工作台

输入目标预览本地推荐。保存草稿后，工作台按当前许可和交付状态提示下一步，支持独立核对、启动、验收，以及可选的记忆整理。已有任务时可从 **＋ 新任务** 开始。[工作台使用指南与实测](./docs/P19.zh-CN.md)

## v0.18.0 正式版 · 智能记忆推荐与治理

智能规划会提示当前步骤有几条相关记忆。打开 **项目记忆** 查看推荐理由、到期提醒、冲突对照和敏感提示。任务全部验收后，可以在本机提取记忆建议。所有推荐默认未选中，提取建议经编辑确认后才保存。[使用指南与双宿主验收](./docs/P18.zh-CN.md)

## v0.17.0 正式版 · 项目记忆

从 **智能规划 → 项目记忆** 保存项目背景、常用身份、交付偏好和历史决策。每次选择要交给哪个步骤，再核对引用原文和可能接收交付正文的下游身份。本地记忆按项目和宿主隔离，不会自动加入新任务或提供给规划顾问。[使用指南与双宿主验收](./docs/P17.zh-CN.md)

## v0.16.0 正式版 · 对话式规划

打开 **智能规划**，回答面板提出的问题，或直接说“去掉运营，让文案作者多写两个版本，预算改为 1 万”。先看分工和用量的变化，再决定是否采用。默认使用免费的本地规则。真实宿主另有 **模型建议**，可核对发送内容、单独设置规划预算，并按次授权。正式任务仍需独立批准和启动。[操作指南与双宿主实测](./docs/P16.zh-CN.md)

## v0.15.0 正式版 · 智能分工规划

输入“检查代码、整理更新日志、撰写宣传文案，最后统一审核”，点 **智能规划**。先由工程师检查，再并行起草更新日志和文案，最后交给审阅员。每一步可以改人、改交接方式、选本机能力、补充验收标准。预览在本地试算用量，确认后只创建待审草稿。批准、启动和自动推进仍需单独操作。[使用说明与双宿主实测](./docs/P15.zh-CN.md)

## v0.14.0 · 团队学习与智能优化

打开 **学习中心**，分别查看人工评价、身份表现、优化建议与同一团队的版本差异。验收后可以选择“可直接用”“需修改”或“不适用”，也可以撤回。积累同类成稿评价后，分工面板会列出可选团队与样本数。点击才会采用建议。优化从未保存的副本开始，始终保留原团队和许可。[使用方法与验证记录](./docs/P14.zh-CN.md)

## v0.13.0 · 智能团队调度

“写一句文案”优先交给文案作者。“先写文案再核查事实并定稿”会推荐文案创作团队。创建草稿后，先核对并批准分工，再选择 **设置自动推进**，限定步骤、启动次数、并发和时长。可单独授权符合规则的中间稿自动交接，最终稿始终由你验收。在 **团队效果** 中查看首轮通过、驳回和实际用量。[调度说明与双宿主验证](./docs/P13.zh-CN.md)

## v0.12.0 · 团队运行与协作控制台

在 **团队工作流** 中选择 **并行策划团队**，让初稿和事实核查同时进行，再由主笔汇总。控制台展示成员进度和等待原因。驳回后可以指定上游返工，先查看影响范围，再重新批准。支持导出 JSON，在其他项目导入并重新指定本地成员。参见[控制台指南与双宿主验证](./docs/P12.zh-CN.md)。

## v0.11.0 正式版 · 团队工作流库

打开 **团队工作流**，选用产品开发、文案创作、代码审查或文档交付团队。也可以从空白开始，或把已有身份的多步流程另存为团队。保存后，输入匹配词即可复用整套分工。每次仍需独立核对任务、材料和权限。见[使用指南和双宿主实测](./docs/P11.zh-CN.md)。

本版支持 Codex `0.180.0-alpha.5.1` 的真实派遣。

## v0.10.0 正式版 · 多身份协作

在源码目录运行 `npm run build` 和 `npm run panel`。打开 **身份工作室 → 工作流程**，为每步指定执行身份。例如让策略编辑确认受众、品牌主笔写稿，再点 **加审阅**。各步按自己身份的模型、档位、插件、Skill 和交付标准工作。上一步验收后，下一步只接收你勾选的正文。见[多身份协作指南与双宿主测试](./docs/P10.zh-CN.md)。

## 身份工作室

在源码目录运行 `npm run build` 后，用 `npm run panel` 在本机体验。打开 **身份工作室**，从模板或空白身份开始。为“品牌主笔”保存匹配词、宿主模型和思考档位、插件与 Skill、工作步骤和交稿规则。以后输入“为墨页写一句产品标语”，就能直接选中对应的项目身份，逐步确认和验收。详见[工作室使用说明与双宿主记录](./docs/P9.zh-CN.md)。

## 身份与本机能力

在源码目录运行 `npm run build`，再用 `npm run panel:codex` 或 `npm run panel:dsh` 打开对应宿主。输入“给写作工具写一段首页文案”，面板会推荐 **文案作者** 并锁定模型和思考档位。点 **匹配本机能力** 预览来自宿主、本机和项目的 Skill 及可用插件，按需保存为此身份的默认选择。下次直接描述任务即可带入。真实执行可能消耗额度。仅体验界面可用 `npm run panel`。

Skill 的正文进入受管工作单，检查插件能由模型实际调用。确认前可以逐一核对，验收时会比对必需插件检查过的正文与最终稿。支持插件附带的 Skill 和声明式本地检查接口，其他工具及外部操作不随身份开放。

参见 [身份与插件、Skill 联动及双宿主验证](./docs/P8.zh-CN.md) 和 [身份、并发及交付约定](./docs/P7.14.zh-CN.md)。

## 改了一项，哪几项要重新确认？

五项任务都已确认。现在把 **T3 写 README** 的思考档位从 `low` 调到 `medium`。**T5 发布前核包**要接收这份文档，也需要重新确认。**T4 写社区公告**只用 T2 的工程结果，原许可仍然有效。

![本地示例的交接图。调整 T3 后，T3 和 T5 要重新确认，T1、T2、T4 保留许可。](./.github/media/rolecast-zh.gif)

## 快速试用

需要 **Node.js 24 或更新版本**。在空目录运行以下命令，首次使用会从 npm 官方源下载软件包。

```sh
npx --yes --registry=https://registry.npmjs.org agent-rolecast@0.23.0 panel --open
```

Windows 也可下载 [v0.23.0 压缩包](https://github.com/DrizzleGig/agent-rolecast/releases/download/v0.23.0/agent-rolecast-0.23.0-win.zip)，完整解压后双击 `Rolecast.cmd`。使用期间保留终端，请勿分享本机配对链接。

1. 在默认模拟面板选 **Codex → 打开示例分工**。
2. 点 **全选可确认项 → 核对所选分工 → 仅确认**。此时五项都已确认，尚未启动。
3. 在 T3 点 **调整**，将「指定思考档位」改为 `medium`，点 **预览差异**。
4. 检查失效许可为 T3、T5，保留许可为 T1、T2、T4。点 **保存新版本**，核对各项状态。

默认示例不连接模型。选择真实 Codex 或 DSH 入口并批准、启动任务后，可能消耗账户额度。想试中断后的查回流程，请看[确认和恢复](#先体验确认和恢复)。

## 从 Codex 或 MCP 客户端提交草稿

[Codex 接入指南](./docs/P3.zh-CN.md)介绍了如何通过 Codex App Server 启动受管工作线程。只需从对话提交分工草稿时，可用本机 stdio MCP 服务。将下面的路径换成已有项目的绝对路径，Windows 可用 `D:\MyProject`。

```sh
npx --yes --registry=https://registry.npmjs.org agent-rolecast@0.23.0 mcp --project "/absolute/path/to/project"
```

- `rolecast_prepare` 把草稿放进绑定项目的收件箱，返回草稿编号和分工建议。
- `rolecast_status` 按编号查询面板最近一次查看时的摘要。打开面板前会显示 `awaiting-panel`。

这两个工具都不能批准、启动或重试任务。执行前请在本机面板核对。遇到不符合预期的交接，可以[提交脱敏复现步骤](https://github.com/DrizzleGig/agent-rolecast/issues)，请勿附上配对链接或原始账本。

如果这个示例能帮你核对分工，欢迎给仓库点个 Star，方便下次找到它。

## 升级前请读

升级前请备份账本，关闭旧面板，先按原运行号核对未决任务。旧工作单 1 至 11 保留原约定。绑定插件和 Skill 的工作单采用格式 12，回退前请先核对兼容性。

## v0.7.13

[验收、写入恢复和离线首判](./docs/P7.13.zh-CN.md)说明了哪些条件已经核对、哪些仍待核实，以及写入后如何只读查回。新建的“必须回应”或“要求独立实测通过”任务使用工作单格式 10。v0.7.12 无法接管这些工作单。新原表使用 v7，可读取 v1 至 v6。源码在安装开发依赖后用 `npm run build` 构建。

## v0.7.12

[验收条件、实测和回包恢复](./docs/P7.12.zh-CN.md)支持按检查对象和单位核对计数、指定预期结论、单独要求验收人实测通过。可在本机面板导入[逐条检查示例](./examples/strict-records.json)。旧客户端不能接管采用这些约定的任务。评测 v6 将禁用、误点、理由不符和最终结果分开。

## v0.7.11

[逐条验收、补交再授权与双宿主离线评测](./docs/P7.11.zh-CN.md)支持分别约定必须提供的记录、必须回应的缺口和仅提示的来源。可导入[逐条记录示例](./examples/records.json)试用。新约定须明确采用，旧编号检查保持原义。补交需要单独授权，保存交接后可以接着核对原选项。

## 离线练习与验收

Windows 用户可双击 [Codex 练习](./Rolecast-Practice-Codex.cmd) 或 [DSH 练习](./Rolecast-Practice-DSH.cmd)。两者使用独立的内存账本和模拟回执，不连接模型或读取真实宿主配置。保留终端直到练习结束，保存结果后按 Ctrl+C 关闭。

```powershell
node bin/agent-rolecast.mjs evaluate --panel codex --open
node bin/agent-rolecast.mjs evaluate --panel dsh --open
```

结果页可下载脱敏原表、复制或保存文本汇总。在结果页选回原表才能确认与本次记录一致。重开页面可在首页查看一至两份旧表。默认导出 v7，兼容 v1 至 v6，含 [v0.7.10](./docs/P7.10.zh-CN.md) 的旧表。可单练独立首判、连续补交、混排首判、补交再确认、保存交接、接续下一项或原号对账。手选默认沿用已验收的匹配设置，也可让每道正式手选题从相同的热身设置开始。保留每项重填和 [P7.7 原版](./docs/P7.7.zh-CN.md)。支持读回旧表和 [P7.8 双宿主对照](./docs/P7.8.zh-CN.md)。

核对分工时可以把编号建议设为必需或仅提示。已批准的必需编号缺失会阻止验收。**编号检查只核对文字。** “未附 723”或照抄清单也可能命中编号，验收前请逐条核对原文与实际证据。按当前任务核对原稿，在缺件旁预览补证影响，也可在核对窗口修正交接范围。遇到中断，按原运行号核对 Codex 线程用量或 DSH 请求名额。单项低风险文案可选“快速核对 · 试用”，另有独立离线对照。详见[补证和交接](./docs/P7.9.zh-CN.md#补证和交接)。

P7.6 支持[分工快速核对、恢复推荐和分段练习评测](./docs/P7.6.zh-CN.md)。核对页会把有变更、交接、预算或能力提示的任务放在前面。点“调整分工 → 恢复推荐”可撤掉当前任务在当前宿主手动指定的模型和档位。预览后再保存，受影响的分工须单独确认。

P7.5 增加了[跨方案汇总、真人离线练习和升级回退预演](./docs/P7.5.zh-CN.md)。在面板顶部选择“跨方案汇总”核对重建与共用开销，或选择“升级与回退”检查许可和未决运行。回退预演只生成独立副本，保留原账本。备份包含敏感内容，务必存放于私有目录。

Windows 可双击 [Rolecast-Evaluation.cmd](./Rolecast-Evaluation.cmd) 开始 Codex 或 DSH 离线练习。练习使用虚构材料，点击开始才计时，手动导出才保存。旧版 v2 表继续可选。扩展表另含见题情况和纠正分类，漏段、重叠、中断或次序异常时不计算用时差。源码已构建时可运行以下命令。

```powershell
node bin/agent-rolecast.mjs evaluate --open
node bin/agent-rolecast.mjs ledger --help
node bin/agent-rolecast.mjs compare --help
```

P7.4 起可通过“使用统计 → 核对整份交付”查看单方案统计。一个方案按一个目标统计，失败与返工计入消耗。原有逐项报表继续提供。详见 [P7.4 计时、离线对照与回放说明](./docs/P7.4.zh-CN.md)。

```powershell
node bin/agent-rolecast.mjs compare examples/trials-v2.json
```

## 功能

**0.0.1-p7.3 · 分工确认与入口恢复**　双击 [Rolecast.cmd](./Rolecast.cmd) 可离线体验。建议先打开五项示例，把推荐倾向切换到“优先节费”，只在 T4 采用推荐并预览。也可导入[分工核对示例](./examples/decisions.json)。详见 [P7.2 与 P7.3 使用和升级说明](./docs/P7.3.zh-CN.md)。

- 对照默认使用当前分工。逐项采纳保留全局偏好，重新核对受影响的下游和合计预算。保存对照、保存变更、确认和启动各自独立。
- 确认前查看实际权限、预装材料、费用和等待。需要运行回归时，可改成提交测试草稿或安排验收人独立实测。证据审阅可启用严格分段。
- 入口绑定变化后保留原账本。待相关运行都有明确终态后，在原方案选择待办重建草稿，重新提交上游摘要并核对独立预算。

**P7.0 与 P7.1 · 接收权限与预算预留**　双击 [Rolecast.cmd](./Rolecast.cmd) 进入本地模拟，导入 [交接范围示例](./examples/handoff-scope.json)。详见 [P7.0 与 P7.1 使用及升级说明](./docs/P7.1.zh-CN.md)。

- 路径重叠只安排等待。打开“上下文与交接”，从明确依赖的任务中勾选允许接收的成果。可以全部取消，保留等待和验收。接收范围变化后需要重审。
- 预计用量和放行预留分别显示。少于 3 份可比验收时沿用本次材料的规划估算。自动预留至少覆盖规划上沿，手填值偏低时提醒核对。实际用量仍可能超出预留。
- 已有方案保留原记录。旧许可存在隐式交接或预留不足时先停止，按页面提示重新核对。可能已发的尝试继续按原号对账。

**P6.4 与 P6.5 · 故障诊断、分级实现、线程复用与计时**　导入 [故障与实现示例](./examples/engineering.json) 或 [交接示例](./examples/handoff.json)。见 [P6.4 与 P6.5 使用指南和回放报告](./docs/P6.5.zh-CN.md) 及 [30 轮数据](./docs/evidence/p65-replay.json)。

- 对尚未执行的工程任务选“拆为诊断和实现”。故障诊断需人工验收才能继续实现。代码向量可核对中断、重复、零增量、负数、乱序、跨 ID 与顺序。可要求另附独立测试记录。退回后先看原因和新增预算，模型变更或再次启动需要重新确认。
- 默认独立交接。已验收摘要可按行选取，两种宿主都支持。仅在 Codex 符合条件时，可先确认保留首轮，再批准沿用一次。继承的上下文可能计费。DSH 继续使用独立会话逐次检查。
- “人工时间”支持按任务记录操作、返工、验收和补录。使用统计分开列出模型等待、再次派遣和交接字节。计时默认关闭。

**方案对照、交付检查和费用时间推荐**　打开本地面板，导入 [三步示例](./examples/p6.json)，选择“对比分工方案”。为每项选人设、模型与档位，比较推荐相对自己的预计费用和历史等待。先保存对照，随后可单独预览应用。保存对照不启动任务。见 [P6 操作指南与离线回归](./docs/P6.zh-CN.md) 和 [30 轮核验数据](./docs/evidence/p6-replay.json)。

- 在工作室的人设卡或任务中展开“本地交付规范”。粘贴样例即可试验。硬性规则失败时阻止验收，原稿和消耗保留。不会自动修稿、发布或重新发起请求。
- 选择平衡、优先速度、优先节费或优先质量。速度偏好不会开启 Fast。需要计价时请在预算中填入自己的适用费率。没有可靠样本时等待合计显示未知。
- 持有原始实验归档时可从源码运行 `npm run test:p6` 复验。30 轮旧实验用于核对代码行为，未计入用户的个人历史。

**预算与使用统计**　运行 `npm run doctor` 检查本机安装。打开分工面板，选择“设置预算与费率”，先看各项估算、过往验收、可用次数和暂停原因，再核对所选任务。验收后在“使用统计”对照批准时的估算和实际回报。详见 [P5 操作、计量与验收说明](./docs/P5.zh-CN.md) 和 [本地联调记录](./docs/evidence/p5-budget.json)。

- Codex 和 DSH 均可硬限本方案的模型任务启动次数。仅受管 DSH 可限制首次、工具续步与重试的合计请求数。
- Token 和金额可选“提示并继续”或“暂停新调用”。超线可能发生在单次请求内。费用按自己填写的费率估算，套餐、积分、API 币种分开核算。
- 同类历史只产生可选建议。换模型、改档或改动生效的预算后，需要重新确认受影响的任务。已验收的结果与原价记录保留。

**真实 DSH 子任务**　构建后双击 [Rolecast-DSH.cmd](./Rolecast-DSH.cmd)，或运行 `npm run panel:dsh`。独立配置仅允许 Flash。先导入或新建任务，核对人设、模型、档位、材料和请求上限，再决定是否启动。可选的 DSH Web 右侧栏只收草稿和显示进度。详见 [P4 使用指南和故障实验](./docs/P4.zh-CN.md)。

| 受管入口 | 首次请求 | 工具续步与自动重试 |
| --- | --- | --- |
| DSH 0.3.0-rc.3、0.3.0-rc.4 独立 spawn | 准备、流调用和 DeepSeek Messages 出站前核对 | 逐次重新核对。每项默认最多放行 4 次，默认不自动重试 |
| Codex 独立工作线程 | 核对线程回执与工作轮提交参数 | 普通登录入口无法在每次出站前强制核对。发现重路由后请求中断 |

[DSH 账号短测](./docs/evidence/p4-live.json)只放行一次 Flash / low，收到 OK。响应声明 Flash，服务端实际思考档位未知。[故障测试](./docs/evidence/p4-dsh.json)使用真实 DSH 与本机接收端。已放行但没有可靠回执的任务只对账，不自动重发。

**真实 Codex 工作线程**　Windows 构建后双击 [Rolecast-Codex.cmd](./Rolecast-Codex.cmd)，或使用 `npm run panel:codex`。本机已有 ChatGPT 登录时可发现 Codex 目录。批准并启动后可能消耗账号额度。使用 [P3 使用指南](./docs/P3.zh-CN.md) 了解能力、安装可选的 Skill、MCP 和钩子，或查看 [本机一次真实短测](./docs/evidence/p3-live.json)。

- 受管线程逐项核对原生模型、思考档位、入口与速度。默认不同意自动换模，不沿用主线程。服务端未提供的执行证据始终标为未知。
- 默认只发送明确确认的分工、文件材料和前序摘要。显式选择沿用时会继承首轮上下文。工作线程不使用终端，不直接改项目文件。可验收并另存代码、测试和文档草稿。清单核验在本地完成，不自动发布。
- 模拟许可与真实许可独立。重复导入同一份真实草稿会回到原计划。切换到另一个宿主时，用同一份任务草稿重新映射并单独确认。

**P2 本地模拟入口**　用独立面板核对每项分工，改选后只重审受影响的任务及下游。中断后优先找回原回执。P2 只运行本地模拟，不连接 Codex、DSH 或模型服务，不执行清单、发布操作或付费请求。

## 先体验确认和恢复

Windows 可在构建后双击 [Rolecast.cmd](./Rolecast.cmd)，也可运行 `npm run panel`。打开的是本机一次性配对链接，请勿分享。使用其他项目时，在终端运行 `node bin/agent-rolecast.mjs panel --open --project "项目路径"`。

1. 选择 Codex 或 DSH，打开示例分工，或导入离线工作室的 `rolecast-draft.json`。
2. 点“全选可确认项 → 核对所选分工 → 仅确认”。把 T3 的档位从 low 调到 medium，查看 T3、T5 失去许可的原因。T1、T2、T4 保留原许可。DSH 示例可改为 high。
3. 选择“收到结果后漏记账”，启动 T1。关闭面板和服务后重新打开，点“仅对账”找回原结果。验收后 T2 才能启动。
4. 打开“确认历史”和“运行与用量”，查看批准的组合、实际模拟回执和用量。一次派遣可能包含多次请求。详见 [P2 操作与恢复说明](./docs/P2.zh-CN.md)。

**离线人设工作室**　运行 `npm run build` 构建源码后，打开 `dist/studio.html`。页面无需服务、账号或 API 密钥。浏览器中的人设副本随本次草稿保存，关闭前请导出。需要长期复用与版本历史时使用 CLI。

## 两分钟看懂推荐

1. 选择示例中的 T3，查看为何整理已验证的 README 优先试用 Sol Low。点击“设置人设”，把 Codex 档位锁定为 High，DSH 锁定为 Low，保存并分配给 T3。
2. 在任务详情中把 Codex 改选为 Low。冲突时该行不再有推荐路线，依赖它的核包任务等待。把本项恢复为自动推荐，再切换到 DSH 看同一角色的另一套设置。
3. 将最低要求改为“每次出站前强制核对”。P0 没有验证任何生产入口具备这项能力，两个宿主都不会排入相应智能体候选。
4. “导出草稿”保存可继续编辑的输入。“导出分工”保存当前宿主的推荐、理由、限制和证据引用。两份文件都不能作为用户批准。

## 命令行

使用 Node.js 24 或更高版本，以下命令在源码目录运行。

```powershell
npm ci --ignore-scripts
npm run build
npm run panel
# 关闭面板服务后，以下命令可单独使用
node bin/agent-rolecast.mjs demo
node bin/agent-rolecast.mjs recommend "把已验证的命令整理成 README" --role editor
node bin/agent-rolecast.mjs plan examples/plugin.json --host both --json
node bin/agent-rolecast.mjs role create personal/doc --from editor --name "安装编辑" --save
node bin/agent-rolecast.mjs role edit personal/doc@1 --host codex --lock-effort high --save
node bin/agent-rolecast.mjs role history personal/doc
node bin/agent-rolecast.mjs plan examples/p6.json --host both
node bin/agent-rolecast.mjs role create personal/community --from outreach --delivery examples/notice-rule.json
# 检查自己准备的三行文本
node bin/agent-rolecast.mjs verify-delivery examples/notice-rule.json 公告.txt
```

[人设与规划指南](./docs/P1.zh-CN.md)包含导入格式、任务字段、目录收窄、独立锁定、冲突处理和包使用说明。另有 [同一目标的两套安排](./examples/plugin.json)、[材料冲突](./examples/reading-group.json)、[锁定冲突](./examples/conflict.json) 和 [可导入的人设卡](./examples/editor.md)。

## 保障边界

P1 根据固定版本的本机实验证据与离线模型目录生成建议。当前账号的模型、价格和钩子状态均未在线探测。默认不自动推荐 Max，不替换用户锁定的模型或档位。P1 不启动智能体、不执行脚本、不更改宿主配置，也不会代表用户批准分工或对外发布。

[双宿主实验报告](./docs/P0.zh-CN.md)记录授权前检查与执行后证据的区别。[Codex 现场记录](./docs/evidence/p0-codex.json)和 [DSH 现场记录](./docs/evidence/p0-dsh.json)保留在源码仓库。P0 的 `check` 命令和根包 API 保持可用。

## 本地验证

```powershell
npm test
npm run format:check
npm run test:studio
npm run test:panel
npm run test:p6
npm run test:p65
npm run test:p71
npm run test:p73
npm run test:p74
npm run test:p75
npm run test:p76
npm run test:p77
npm run test:p78
npm run test:p79
npm run test:p710
npm run test:p711
npm run test:p712
npm run test:p713
npm run test:p713:faults
# 需要 P6.0、P6.5、P7.1、P7.3 和 P7.4 的旧包，路径见 P7.5 说明
npm run test:p75:upgrade
# 另需 .p75 中的旧包，验证新版导出的兼容表
npm run test:p76:upgrade
# 另需 .p76 中的原包
npm run test:p77:upgrade
# 另需 .p77 中的原包
npm run test:p78:upgrade
# 另需 .p78 中的原包
npm run test:p79:upgrade
# 另需 .p79 中的原包
npm run test:p710:upgrade
# 另需 releases 中对应的 v0.7.10 和 v0.7.11 正式包
npm run test:p711:upgrade
npm run test:p712:upgrade
# 另需 releases/0.7.12 中的正式 TGZ
npm run test:p713:upgrade
# 需要未公开的实验归档
npm run test:p74:replay
# 需要 releases/0.0.1-p7.3 下的公开 .tgz 包
npm run test:p74:upgrade
# 分别需要 .p65 和 .p71 下的冻结旧预览包
npm run test:p71:upgrade
npm run test:p73:upgrade
# 已安装两个宿主时验证本机回环收件和验收
npm run test:p6:hosts
npm run test:p65:hosts
npm run test:p71:hosts
npm run test:p73:hosts
npm run test:p711:hosts
npm run test:p712:hosts
npm run test:p713:hosts
# 需已安装受测版本的 Codex，只访问本地测试接收端
npm run test:codex
# 需已安装受测版本的 DSH 与 Chrome，也只访问本地模型接收端
npm run test:dsh
npm run test:budget
# 再验证本地装卸与联用，需 .p6 下的 0.0.1-p6.0 预览包，联用检查另需相邻的 agent-beat 源码
npm run test:preview
npm pack --dry-run
```

浏览器测试默认用本机 Chrome，可用 `BROWSER_BIN` 指定 Chromium 可执行文件。另可按 [P0 复现说明](./docs/P0.zh-CN.md#五复现与审计)运行 `npm run p0` 等实验。它们使用真实宿主进程与本地模拟服务，Codex 正向实验在隔离目录使用单次钩子信任参数。请勿将实验选项复制到日常会话。

公开包和源码不含原始实验归档或真实账户配置。缺少归档时 `npm test` 跳过对应的原文回放，`test:p6` 和 `test:p65` 的专项回放需要另备归档。当前许可为 `UNLICENSED`。
