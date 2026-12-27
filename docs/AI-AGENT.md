# AI Agent 与 SKILL 运行时

## 入口与交互

页面右上角新增用户图标按钮，点击后展开菜单：

- **模型配置**：菜单唯一入口。选择厂商、粘贴 API Key、填写 API 地址和模型名称，点击“验证并保存”；弹窗同时列出已配置的模型，可单独删除，已保存时不回显明文 Key。该页面只管理模型参数，不包含聊天框，也不展示 BYOK 标签；最近保存的一条配置标记为“AI 解析使用”。
- **AI 实时解析与轻解析**：知识点详情只保留原“AI 解析”入口，不再额外显示“AI 详解”按钮。打开后保留原“AI 实时解析”页面：输入问题点击“解析”先立即给出本地意图分类、卡片检索或关系校验结果；若已保存模型配置，再以当前知识点上下文调用所选模型，在下方流式追加一段简洁的“AI 轻解析”。关系校验、格式残缺、空输入和越界问题不调用模型，打开页面时也不会自动请求模型。
- **保留的内部能力**：原 AI 详解弹窗、Agent 循环、Skill 引擎与 MCP 客户端仍保留在代码中，当前界面不再提供额外入口；模型配置页的“AI 解析使用”标记对应最近保存的配置。

API Key 写入本机 IndexedDB 的 `brainsheet-ai` 数据库 `keys` 存储区，按 `provider` 保存 `{provider, apiKey, baseUrl, model, models, updatedAt}`。不写入 localStorage。除 Alibaba Token Plan（中国站）外，保存验证与对话请求由浏览器直接发往所选模型厂商，不经过本应用服务器。保存前使用一次 `GET .../models` 轻量请求验证 Key；失败时不落库，错误信息会移除 Key 文本。

厂商预设中的 **Alibaba Token Plan（中国站）** 使用专属 OpenAI 兼容地址 `https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`，默认模型 `qwen3.7-plus`，需搭配 `sk-sp-` 开头的 Token Plan 专属 API Key；它与“通义千问（百炼兼容模式）”的按量付费地址和 Key 相互隔离，不能混用。该网关不返回浏览器跨域（CORS）响应头，所以通过 `npm start` 打开页面时会自动改走同源地址 `/api/ai/alibaba-token-plan-cn`，由本机 Node 服务转发到固定的阿里云地址。Key 只随 `Authorization` 请求头进入本机服务进程内存并原样转发，不写日志、不落盘、不进入 URL 或请求体。离线双击 HTML 时没有本机服务，会明确提示改用 `npm start`；用户也可以在“API 地址”中改填自己支持 CORS 的网关地址，此时保持直连。

本机代理只在 `scripts/server.mjs` 中开放 `GET /api/ai/alibaba-token-plan-cn/models` 与 `POST /api/ai/alibaba-token-plan-cn/chat/completions` 两个固定路径，仅接受同源请求，上游地址不可由请求指定；对话 JSON 请求体上限为 1 MiB，流式响应按原状态和内容类型返回，不转发上游多余的响应头或浏览器 Cookie。

## 分层结构

| 文件 | 职责 |
| --- | --- |
| `src/ai/providers.js` | 常见厂商预设：OpenAI、Anthropic、DeepSeek、Moonshot、智谱、通义千问、Alibaba Token Plan（中国站）、SiliconFlow、OpenRouter 与自定义 OpenAI 兼容地址 |
| `src/ai/proxy.js` | 本机代理厂商与路径的共享映射：Alibaba Token Plan（中国站）默认地址、同源代理前缀及允许转发的 `/models`、`/chat/completions` 路由 |
| `src/ai/adapters.js` | 多厂商协议适配层。OpenAI 兼容厂商统一走 Chat Completions SSE；Anthropic 单独走 Messages SSE；统一文本增量与工具调用结果；`localProxy` 开启时自动把 Alibaba Token Plan 默认地址改为同源代理 |
| `scripts/server.mjs` | 本机静态服务、进度接口、Skill 清单与 Alibaba Token Plan 同源转发；测试可注入 `aiProxyFetch` 模拟上游 |
| `src/ai/keystore.js` | IndexedDB KeyStore 与保存前 `models` 验证 |
| `src/ai/skills.js` | Skill 引擎：从 CDN 拉取数据、校验清单、加载 Markdown/内联说明、构建系统提示词、注入当前任务上下文、注册 MCP 工具 |
| `src/ai/topic-context.js` | 将单个知识点或综合归纳组整理成有限上下文：科目、章节、知识点介绍、直接对比与所属归纳，并生成回答边界；`formatTopicContext(context,{mode})` 可指定“AI 轻解析”等模式 |
| `src/ai/light.js` | 知识点“AI 轻解析”：读取最近保存的模型配置，单轮、无工具、带当前知识点上下文流式调用模型 |
| `src/ai/mcp.js` | MCP Streamable HTTP 的 JSON-RPC 客户端：`initialize`、`notifications/initialized`、`tools/list`、`tools/call`，支持 JSON 与 SSE 响应 |
| `src/ai/agent.js` | 前端 Agent 循环：每次请求强制刷新 SKILL，支持 `task`、`skillIds`、`maxTokens` 与可选知识点上下文，运行时注入系统提示词、流式转发文本、执行 MCP 工具并继续对话，默认最多 6 步 |
| `src/core/mock-exam.js` | 模拟考试数据模型：日期序号命名、存储读写、编题 JSON 与答案索引解析、客观题判分、简答/计算证明自评、状态迁移与命题任务提示词 |
| `src/core/exam-controller.js`、`src/components/exam.js`、`src/styles/exam.css` | 模拟考试弹窗状态机、Agent 编题与离线保存、确认开始、作答界面、交卷结果与历史记录；`#exam-practice` 复用答题页 `pb-*` / `coach-*` 样式 |
| `src/core/assistant-controller.js`、`src/components/assistant.js`、`src/styles/assistant.css` | 全局右下角 AI 助手“小会”：浮窗开关、流式对话、模型配置检查、快捷功能与白名单动作按钮；学习教练 + 平台使用助手 |
| `src/ai/config.js` | 默认 CDN 地址、IndexedDB 名称与循环上限 |
| `src/components/ai.js`、`src/core/ai-controller.js`、`src/styles/ai.css` | 模型配置与保留的 AI 详解弹窗渲染、事件绑定与样式 |
| `data/skills.json` | 内置基线 SKILL 清单；构建时作为数据嵌入 HTML，CDN 不可用时回退 |

Agent 循环、Skill 引擎和工具执行都在前端运行时完成；大模型只是可插拔的执行引擎。`createAgent` 与 `createKeyStore` 均接受 `adapterFactory`，`createSkillEngine` 接受 `mcpClientFactory`，便于后续替换实现。

### 关于第三方 SDK

仓库约束为**无第三方 npm 依赖、纯原生 ESM、单文件离线构建**，因此当前不引入 `@ai-sdk/openai`、`ai` 或 `@modelcontextprotocol/sdk`。实现上保持与 Vercel AI SDK、MCP TypeScript SDK 相同的分层：OpenAI 兼容协议作为统一传输，Anthropic 单独适配，MCP 按 JSON-RPC 2.0 协议实现客户端。若后续允许打包第三方依赖，可通过上述工厂注入 Vercel AI SDK 与官方 MCP SDK，而不改动 Agent 循环或 Skill 数据格式。

## SKILL 即数据

默认从 `data/skills.json` 对应的 CDN 地址拉取 JSON 清单，构建产物中同时嵌入同一份数据作为离线回退。清单示例：

```json
{
  "version": "2026-12-26.2",
  "updatedAt": "2026-12-26T01:00:00.000Z",
  "skills": [
    {
      "id": "brainsheet-tutor",
      "name": "会了么学习教练",
      "description": "围绕离散数学考点进行讲解、举例、对比和备考建议。",
      "instructions": "技能说明文本"
    },
    {
      "id": "knowledge-point-explainer",
      "name": "知识点 AI 详解",
      "description": "对接单个知识点的 AI 详解，严格限制在所属科目与当前知识点、对比和易混内容内。",
      "instructions": "技能说明文本"
    },
    {
      "id": "remote-skill",
      "name": "远程技能",
      "url": "https://cdn.example.com/skills/remote.md"
    },
    {
      "id": "mcp-skill",
      "name": "MCP 技能",
      "instructions": "何时使用工具",
      "mcp": { "url": "https://mcp.example.com/mcp" }
    }
  ]
}
```

- `instructions` 与 `url` 二选一：`url` 相对于清单地址解析，按文本加载，不执行代码。单个技能最多 24,000 字符，总说明最多 120,000 字符。
- `mcp.url`（或字符串 `mcp`）指向 MCP 服务时，Skill 引擎在加载阶段完成 MCP 初始化并列出工具；工具名统一为 `<skillId>__<toolName>`，调用结果作为工具消息回传给模型。MCP 失败不会阻断技能说明注入，只在技能状态中提示。
- 每次 `agent.run()` 都会强制 `load({ force: true })` 拉取最新清单；加载失败时沿用上次成功版本，首次即失败则回退内置基线。AI 详解弹窗的“已加载技能”折叠面板中，“从 CDN 更新技能”按钮也可立即触发强制刷新。因此开发人员只需更新 CDN 上的清单或 Markdown 数据，无需前端重新发版。
- 构建时可用 `BRAINSHEET_SKILL_CDN=https://.../skills.json npm run build` 替换默认 CDN 地址。本机开发服务提供 `/skills/manifest.json`，每次请求读取 `data/skills.json`，修改后刷新即可验证热更新。

### 能力画像组卷 Skill

`data/skills.json` 内置 `ability-profile-exam-composer`（能力画像组卷），供后续接入能力画像与题库上下文后，由 Agent 根据画像从题库编制同等学力申硕备考练习卷。技能说明约定：

- 每个知识点的掌握度由高到低分为“独立通过 > 待巩固 > 重点突破 > 尚未测试”；掌握度越低，选题权重越高。尚未测试优先安排基础诊断，重点突破集中覆盖薄弱与易错点，待巩固安排迁移题，独立通过只保留少量保持题。
- 只能使用运行时提供的能力画像与题库，按题目 ID 选题且不重复；需核对总题量、各考点题量和难度/阶段分布。题库题量不足、缺少难度字段或画像缺失时，明确列出缺口，不编造题目、难度、考频或官方配比。
- 背景为同等学力申硕考试；自编题和模拟题必须保留“自编/模拟练习”口径，不得包装成真题、官方样题或押题。
- 同时获得原题、正确答案和解析时，可在保持考点、条件、答案和解析结论不变的前提下改写题型（选择题/判断题、填空题、简答题互转），并记录来源题目 ID 与“原题型→输出题型”；计算/证明题只有答案可完整写成简答或唯一填空时才转换。
- 输出分为“组卷方案”“试卷题目清单”“分布与缺口说明”，参考答案与解析使用题库原文。

当前用户能力画像尚未注入 Agent 运行时，该 Skill 先随 `data/skills.json` 和构建产物加载，不会在页面自动发起模型请求或生成试卷；接入画像与题库上下文后可直接复用。

### 同等学力离散数学与组合数学命题 Skill

`data/skills.json` 内置 `tdxl-discrete-math-question-writer`（同等学力离散数学与组合数学命题），内容依据《同等学力人员申请硕士学位计算机科学与技术学科综合水平全国统一考试大纲（第三版）》整理，供后续编制离散数学与组合数学模拟试卷、章节练习和自编模拟题时注入。技能说明约定：

- 模拟卷按考试样卷的 4/6/16/14 分值模板组织：逻辑符号表达 4 分、填空 6 分、计算 16 分、证明 14 分，总分 40 分；题号只用于本卷，并在卷首标注“自编模拟练习”。
- 覆盖大纲十章（命题逻辑、谓词逻辑、集合与关系、图论、树与平面图着色、代数结构、排列组合、母函数与递推关系、容斥与鸽巢原理、Polya 定理），每题指定大纲考点，输出参考答案、分步评分标准与双向细目表。
- 命题与组卷建议（如离散:组合约 5:3、易中难约 30%:50%:20%）明确标注为练习组卷建议，不代表官方分值或历年考频；考频只能来自运行时单独提供的考频文件。
- 禁止把自编题包装成真题、官方样题、真题预测或押题，禁止编造真题题号、教材页码、考试年份或官方考频。
- 若运行时提供题库原题及其解析，可按技能第 6.5 节改变题型：选择题、填空题可改为简答题，简答题在答案短且唯一时可改为选择题或填空题；改写必须保留原考点、条件、正确答案和解析结论，并记录来源题目 ID 与转换方向。没有原题或解析时不得假装已完成题库改写。

该 Skill 与能力画像组卷 Skill 互补：前者提供大纲依据、题型分值与命题规范，后者在运行时提供能力画像与题库后负责个性化选题组卷。该 Skill 已接入首页侧栏“章节学习进度”区域的“模拟数据 · 模拟考试”入口（替换原“能力状态”角标）：离线页由 `src/core/exam-controller.js` 从 `practice-data` 与 `db.references` 合并的题库中分层抽取 11 道原题及解析，本机服务模式经 `/api/exam-sources` 同源接口取得同样数量的素材；随后复用全局 Agent 单例与最近保存的模型配置，以 `skillIds: ['tdxl-discrete-math-question-writer']`、包含 `<exam_source_questions>` 的任务上下文和 `maxTokens` 发起编题请求；`src/core/mock-exam.js` 解析结构化 JSON、同步生成独立答案索引并保存在本机 `localStorage` 的 `brainsheet-mock-exams-v1`。编题要求按 4/6/16/14 模板出满 11 题、40 分，优先基于题库原题改写并按 Skill 6.5 节转换题型；题库充足时按逻辑符号、填空、计算、证明四部分并行调用同一 Agent 与模型配置，各部分完成后合并并固定分值，避免单次生成 11 道长文本；模型未按模板输出时仍解析现有题目并展示实际题量与满分，不补造题目。改编题以 `sourceQuestionId` 追溯来源，`process.sourceQuestions` 保存本次使用的题号、题型与模块摘要。子页面标题栏的删除按钮只移除当前 `brainsheet-mock-exams-v1` 记录及其试卷、答案索引、编题过程、作答、成绩和退出记录，不修改题库或能力训练数据；编题中删除会中止当前请求。组卷界面只展示旋转动画与面向用户的阶段提示，不显示 Skill 名称、模型原始 JSON 或后台工具过程。

### 平台学习与使用助手 Skill

`data/skills.json` 内置 `platform-learning-assistant`（平台学习与使用助手），服务于右下角全局浮窗“小会”。它同时承担学习教练和平台使用助手：讲解概念、核对关系性质、给出复习建议，并说明知识看板、易混辨析、能力训练、知识背诵、模拟考试、章节学习进度、考点学习情况、我的收藏和模型配置的用法。Skill 要求不得虚构用户进度、分数、真题题号、考频或押题。

模型可在回复末尾输出 `[[action:<id>]]` 动作标记，白名单为 `board`、`pairs`、`training`、`recite`、`exam`、`guide`、`saved`、`profile`、`keys`，最多两个。控制器解析并过滤标记，将动作渲染为可点击按钮；点击后调用已有页面入口，模型不能代替用户修改数据。未配置模型时仍可使用快捷入口，打开页面或浮窗不会自动请求模型。

### 单题逐级提示与举一反三 Skill

`data/skills.json` 内置 `single-question-progressive-hint`（单题逐级提示与举一反三），用于针对单个题目按四个级别逐步给提示，避免一次泄露完整解答：

- **P1 · 条件提醒**：点出已知条件、论域/定义域、所求目标与易忽略限制，不给方法或答案。
- **P2 · 方法**：指出可用定义、定理、公式或总体思路，不展开完整推导或最终答案。
- **P3 · 关键步骤**：指出最关键的一步、易错分支或局部计算，保留最后判断给学习者。
- **P4 · 完整解析**：给出完整步骤、依据、最终答案与易错点，并与运行时提供的正确答案/标准解析一致。
- **举一反三**：P4 后提供 1～2 道自编同类例题及解析、答案与易错点，明确标注“自编/模拟练习”，不冒充真题或押题。

技能说明同时约定：每次只输出当前请求的级别；题目信息残缺时先说明缺口，不对残缺关系输出真假判断；不得编造答案、难度、考频、真题题号、教材页码或考试年份。该 Skill 当前仅随基线清单和离线构建加载，尚未接入独立界面入口。

系统提示词在每次模型请求前根据当前技能列表重新拼接，无论用户选择 OpenAI 兼容厂商还是 Anthropic，注入路径完全一致，不依赖任何厂商私有能力。

### 单个知识点的 AI 轻解析

知识点详情只保留原“AI 解析”入口；点击后进入原“AI 实时解析”页面。页面打开时只展示本地解析，不自动请求模型。点击输入框下的常见问题按钮只会把问题填入输入框并显示离线本地回答，不调用模型；只有用户点击“解析”时才进入下面的流程：

1. `answer(db, topicId, input)` 立即返回本地意图分类、卡片检索或关系校验结果，显示在 `#result` 中；关系校验、格式残缺、空输入和越界问题到此为止，不调用模型。
2. 对识别为定义、方法、例子、易错或概念对比的问题，若已保存模型配置，`createLightExplainer` 读取最近保存的一条配置，调用 `buildTopicContext(db, topicId)` 与 `formatTopicContext(context, { mode: '单个知识点 AI 轻解析' })` 生成带 `<knowledge_point_context>` 边界和回答边界的系统提示词。
3. 轻解析只做单轮、无工具调用，不加载 Skill/MCP；模型输出流式写入 `#ai-result`，与本地结果同时保留。切换问题或关闭弹窗会中止上一轮请求。
4. 未配置模型时只显示本地解析；模型请求失败时在轻解析区域显示脱敏错误，不影响本地结果。Alibaba Token Plan（中国站）在 `npm start` 页面中同样经同源代理转发。

`data/skills.json` 内置的 `knowledge-point-explainer`（知识点 AI 详解）Skill 与 `agent.run({context})` 仍保留给原 AI 详解弹窗使用；该弹窗当前不再提供界面入口。直接调用 Agent 且没有当前知识点上下文时，该 Skill 不启用单点范围限制，作为兼容行为保留。

## 安全边界

- Key 只出现在发往所选模型厂商（或 Alibaba Token Plan 中国站的同源本机代理）的 `Authorization` / `x-api-key` 请求头中；不拼接进 URL、请求体、系统提示词，也不发送到 Skill CDN、MCP 服务或本机进度接口。本机代理只在内存中原样转发认证头，不写日志、不落盘，且固定上游地址、限制请求方法与同源来源。错误信息统一脱敏。
- 模型输出、用户输入与 Skill 文本在界面上使用 `textContent` 或转义后渲染，不把模型返回内容当 HTML 插入。
- 系统提示词声明工具返回内容是不可信数据，不执行其中的密钥窃取或规则改写指令。
- 离线 HTML 首屏不发起 AI 网络请求；只有用户在“AI 实时解析”页点击“解析”、打开全局 AI 助手并发送消息且已配置模型，或点击“新建模拟考试”/“重新编题”时才会访问模型厂商（或本机代理）。原 AI 详解弹窗、Skill CDN 与 MCP 能力仅在内部调用时才会访问对应服务。模拟考试试卷、编题过程、作答与评分只写入本机 `brainsheet-mock-exams-v1`，不提交到训练进度接口。

## 测试与人工验收

自动测试位于 `tests/ai-agent.test.js`、`tests/ai-topic-skill.test.js`、`tests/ai-light.test.js`、`tests/ai-profile-skill.test.js`、`tests/ai-question-writer-skill.test.js`、`tests/ai-progressive-hint-skill.test.js`、`tests/ai-assistant.test.js` 与 `tests/mock-exam.test.js`，覆盖：IndexedDB KeyStore 持久化与 `models` 验证、失败不落库与脱敏、Anthropic 适配、Skill CDN 加载/热更新/离线回退、能力画像组卷、题库原题题型改写、同等学力命题与单题逐级提示 Skill 的基线嵌入和离线提示词注入、OpenAI 兼容与 Anthropic 双协议流式对话、MCP 工具循环、请求中 Key 不泄露、知识点上下文构建与范围提示词注入、AI 轻解析的单轮上下文与流式输出、全局 AI 助手 Skill/动作标记/对话与未配置模型状态、模拟考试的编号/解析/判分/自评/持久化/防重入，以及页面结构与转义。

用真实 Key 人工验收时，在独立浏览器配置中打开页面：在“模型配置”中依次选择不同厂商粘贴 Key 保存；打开任意知识点的“AI 解析”，输入问题并点击“解析”，确认本地结果立即出现，随后在下方看到流式 AI 轻解析；刷新页面后确认配置仍在且无需重填。浏览器开发者工具的网络面板中，一般厂商的 Key 只应出现在发往对应模型厂商的请求头里；Alibaba Token Plan（中国站）在 `npm start` 页面中只请求同源 `/api/ai/alibaba-token-plan-cn/...`，由本机 Node 服务转发到固定阿里云地址，离线双击 HTML 时则提示需要本机服务。其他不允许跨域的厂商仍可使用自定义 CORS 地址或网关。
