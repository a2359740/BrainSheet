# 模块架构与迁移说明

## 两个入口

开发时使用 Node.js 24 执行 `npm start`。本地服务响应看板、首页、测试页和两个进度接口，刷新时重新读取页面源码、样式与知识库。练习题库在启动时读取，同一份数据用于页面和提交校验。修改练习、构建脚本或 Node 已加载模块后重启服务。交付时执行 `npm run build`，将所有运行内容写入单一 HTML。两个入口复用 scripts/build.mjs 的 buildPage。

训练由 `core/coach.js` 处理操作，`core/progress.js` 根据协议选择同源 HTTP 或离线存储。两者共用 `core/attempts.js` 的规则。仅 `scripts/progress.mjs` 引用 Node 内置 SQLite。题库随 HTML 发放，因此页面只控制答案的展示时机，不提供考试保密能力。详见[训练协议](INTERFACE.md#coach)。

## 本轮接入顺序

A 在入口绑定 C 的九题，注入 D 的 `grade`、`getHint` 和 `buildProfile`。首次加载预读进度，首页显示已提交数。B 可沿用 `paintCoach(state)` 构建完整视图。E 的 `src/core/priority.js` 已接入首页，详见[并行开发约定](COACH-PARALLEL.md#contract)和[接线示例](COACH-PARALLEL.md#integration)。

## AI Agent 与 Skill 运行时

顶栏用户菜单仅提供“模型配置”入口（配置页没有聊天框），知识点详情只保留原“AI 解析”入口，不再额外显示“AI 详解”按钮；打开后保留原“AI 实时解析”页面，本地解析结果立即显示，已配置模型时再由 `src/ai/light.js` 以当前知识点上下文流式追加轻量 AI 解析。`src/ai/` 中，`providers.js`、`adapters.js` 负责多厂商协议适配（OpenAI Chat Completions 兼容统一协议 + Anthropic 单独适配），`keystore.js` 只使用 IndexedDB 存取 Key 并在保存前请求 models 列表验证，`skills.js` 从 CDN 拉取 Skill 数据并运行时注入，`topic-context.js` 把当前知识点的科目、章节、介绍、直接对比和所属归纳整理为受限上下文，`mcp.js` 以 JSON-RPC 2.0 客户端连接 MCP 工具服务，`agent.js` 负责原 AI 详解弹窗的前端 Agent 循环（当前界面不再提供额外入口）。Alibaba Token Plan（中国站）网关不支持浏览器跨域，`src/ai/proxy.js` 共享固定目标映射，`npm start` 页面会嵌入 `localProxy:true`，适配器自动把该厂商默认地址改走同源 `/api/ai/alibaba-token-plan-cn`，由 `scripts/server.mjs` 只转发 `/models` 与 `/chat/completions`；离线 HTML 不启用代理，也不影响其他厂商直连。`src/core/ai-controller.js` 仅处理模型配置与保留的 AI 详解弹窗交互，`src/components/ai.js` 与 `src/styles/ai.css` 负责界面。首页侧栏“章节学习进度”区域的“模拟数据 · 模拟考试”入口（原“能力状态”角标）由 `src/core/exam-controller.js` 复用全局 Agent 与模型配置：离线页从 `practice-data` 与 `db.references` 抽取题库原题，本机服务模式通过同源 `/api/exam-sources` 获取，再通过 `tdxl-discrete-math-question-writer` SKILL 编题；题库充足时按四个题型部分并行调用 Agent，合并后再解析与保存；`src/core/mock-exam.js` 管理解析、答案索引、判分、自评与本机 `brainsheet-mock-exams-v1` 存储，`src/components/exam.js` 与 `src/styles/exam.css` 渲染弹窗、作答页和成绩页，作答页复用 `pb-*` / `coach-*` 样式。右下角全局 AI 助手“小会”由 `src/core/assistant-controller.js` 复用同一 Agent 与模型配置，通过 `platform-learning-assistant` Skill 提供学习教练与平台使用说明，并将白名单动作标记转换为平台入口按钮，不读写训练进度；仓库仍保持零第三方 npm 依赖与单文件离线构建；CDN 不可用时使用构建时嵌入的 `data/skills.json` 数据。详见 [AI Agent 与 SKILL 运行时](AI-AGENT.md)。

## 原看板模块

| V1 文件 | V2 路径 | 责任 |
| --- | --- | --- |
| app.js 中的事件和定时器 | src/core/app.js、board.js、storage.js | A 组装应用、处理状态、恢复收藏 |
| index.html 和 app.js 中的 HTML | src/components/shell.html、dashboard.js、cards.js、heat.js、dialog.js | B 维护页面以及弹窗 |
| style.css 与 art.js | src/styles/、src/components/icons.js、diagrams.js | B 控制章节配色、图解与断点 |
| data.js | data/knowledge/、data/pairs.json、data/exams/、src/content/catalog.js | C 维护内容、引用校验、考频排序 |
| qa.js | src/ai/samples.js、classifier.js、answer.js、relations.js | D 识别意图、检索资料和检查关系 |
| check.cjs、CSV 模板 | tests/、.github/workflows/ | E 自动回归、试用与验收 |

## 从一次点击看模块边界

```mermaid
flowchart TD
  A["点击反对称性年份格"] --> B["核心读取考点 ID 与年份"]
  B --> C["弹窗展示定义和模拟题数"]
  C --> D["输入问题或关系集合"]
  D --> E{"输入格式"}
  E -->|自然语言| F["意图分类与卡片检索"]
  E -->|关系集合| G["校验语法与逐对判断"]
  F --> H["以文本展示结果"]
  G --> H
```

- app.js 负责把依赖连接起来。board.js 只管理状态，支持注入可重复的随机数函数。storage.js 只读写收藏，不记录提问。
- B 的组件接收 db、状态和回调。弹窗调用注入的 ask，渲染层不依赖模型实现。C 和 D 不访问 document，也不写定时器。
- C 维护考点、章节、配对和年份。按稳定 ID 建索引。legacyId 仅用于旧收藏转换和同分排序。更改标题或移动记录不再错配图解。
- D 返回纯对象。关系判定先校验完整格式，再求反例。分类器不产生真假结论。E 从公开接口发起测试。
- 章节色、SVG 图解和自动化检查只属于各自的模块。新增章节需 C 注册数据，B 补充配色和图标，E 更新范围断言。

## 构建约束

构建器将 src 中所有 .js 文件登记到 import map，使用与 package.json 的 imports 相同的 `#app/…` 名称。模块源编码成 data URL，样式按指定顺序合并，JSON 嵌入不可执行的数据块。浏览器需支持 ES 模块、import map 和 dialog。使用相对路径导入会破坏独立模块的解析，测试会检查依赖。不要把服务器代码、内部资料或令牌放入 src。

## 升级与回退

《会了么》优先读取 brainsheet-v2。若没有新记录，则依次尝试旧版 V2 的字符串收藏和 V1 的数字收藏。第一次修改收藏后只写新键。旧版记录保留，空数组代表用户主动清空。跨域或更换本地文件路径不会自动搬迁数据。回退时使用上一个通过验收的 HTML，或从目标提交重新构建。回退不会自动把 V2 收藏反向同步到 V1。
