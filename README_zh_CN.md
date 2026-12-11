# OpenViking × Graphify 知识图谱驱动代码检索 SKILL

[English](README.md) | [简体中文](README_zh_CN.md)

**版本**：`v5.4.5 universal` · **正式 ID**：`openviking-graphify-code-retrieval` · **支持平台**：Windows / Linux / WSL
**定位**：通用型 OpenCode 代码检索与架构分析 SKILL，适用于局部符号追踪、跨文件调用链分析、陌生概念定位、子系统调研及大型仓库整体架构梳理（报告审计与产物校验为可选模式）。

OpenViking 负责源码语义索引、字面量定位与有界源码窗口读取；Graphify 提供可选的持久化代码关系图谱。本 SKILL 在二者之上构建确定性的路由、多语言静态解析与源码核验闸门，让探索聚焦核心路径，并把每一项结论落到可复核的真实仓库路径与行号上。

> **数据口径说明**：核心检索基准（五仓 `60` 场三组对照盲评 + `AC-01` + `AC-02`）使用 v5.4.4 的检索引擎（`ov.ts`、`lazy-tool-runtime.ts` 与 `5,035` 字符 `SKILL.md`）测得。v5.4.5 继承该结果。通用发行归档共 **`46` 项文件**；各版本变更记录单独维护于 [RELEASE-NOTES-V5.4.5.zh-CN.md](RELEASE-NOTES-V5.4.5.zh-CN.md)。

---

## 一、核心能力

- **懒加载与直接工具两种模式**：默认推荐 `-ToolProfile lazy`，只注册 `ov_call`，通过 `ov_describe` 子操作查询参数大幅压缩上下文；传统 `-ToolProfile retrieval` 独立暴露全部 `ov_*` 工具，并支持显式开启产物审计或预算守卫。
- **图谱导航、HTTP 直连与调用链自动收敛**：HTTP 全路径直连读取（`ov_cli_spawns = 0`）、`(mtimeMs, size)` 图谱并发缓存（`935.65 ms -> 0.264 ms`）、**2 跳入桥**（1 跳停在中间库函数时自动追到 API/CLI 入口并在 `<= 100` 行时返回完整处理函数体）、跨文件入口桥接、同级 `<= 35` 行薄封装穿透与长委托 **65+35 头尾双窗**（标明中间 `unread_range` 并附带零 I/O 同类方法索引 `buildDelegatePeerMethods`），以及 `220` 行/项 `ov_verify` 源码复核上限。
- **大仓架构梳理与脏工作区局部热覆盖**：`>= 400` 文件大仓首跳扩容至 `12` 窗 × `28` 行 / `18,000` 字符；经 `core_backbone_map` 与 `secondary_subsystems_summary` 过滤辅助噪声；在主分支与早退组件分支均零 I/O 附带长文件前 5 核心方法行号目录（`file_method_outlines`，抑制 `*Options/*Dimensions/*Capture` 等纯数据容器类）；并在本地修改 `1..10` 个源码文件且陈旧比例 `<= 25%` 时启用 `partial_overlay` 实时读硬盘最新代码。
- **多语言静态解析与只读安全守卫**：支持 Python `ast`、13 族 Tree-sitter（含 `.vue`/`.svelte` 行号掩码）、C/C++/CUDA 括号预检及无依赖正则词法回退；具备按仓隔离命名空间、`INDEX_MISSING` 与 `confirm_repository_write` 只读确认门、凭据隔离及 `CONTEXT_READY` / `PARTIAL_FINAL` 软收口机制。
- **跨平台安装、部署与分级安全卸载**：支持原生 Windows（`x64`，PowerShell 5.1 / 7+）与 Linux/WSL（`x86_64`）整机部署及仅 SKILL 安装，内置 `skill-backups/` 防撞名备份、冷启动就绪探针、零模型消耗自检及按文件哈希比对的三级安全卸载。

---

## 二、方案选型对比：为何组合 OpenViking 与 Graphify

| 方案 | 适用场景 | 核心优势 | 独立使用时的边界 |
|---|---|---|---|
| **原生 `rg` / `grep` / `read`** | 明确路径、精确行号、已知字面量、小仓单点定位 | 本地零预热、启动快、所见即所得 | 缺少跨模块关系拓扑；大仓模糊语义任务易陷入多轮盲搜 |
| **LSP 语言服务** | 单语言编辑器内跳转定义与类型推导 | 编译器/类型级精确解析 | 异构多语言仓库、未启动服务或全局架构视角受限 |
| **OpenViking** | 跨语言资源索引、行为概念向量搜索与有界窗口读取 | 凭 `ov_retrieve_concept_context` 按功能描述一步直达目标文件 | 不维护持久化调用边与社区聚类图谱 |
| **Graphify（可选）** | 跨文件调用链、子系统社区划分、中心节点排序 | 给出跨文件跳转路径与架构组件候选 | 静态边非编译器证明（尤其 `INFERRED` 边）；损坏源码易因错误恢复污染图谱 |
| **本 SKILL 控制与解析层** | 懒加载门面、只读授权、多语言 AST 与状态收敛 | 兼顾大仓省一半 Token 与高准确率，且报错极低 | 不替代运行单元测试或动态反射/派发调试 |

> **如何理解 Graphify 的 `INFERRED` 边？**：静态扫描遇到多态调用、同名方法或动态拼接时，工具只能按命名和上下文启发式猜出可能调用连线并标为 `INFERRED`。因此图谱连线**只作“往哪找”的路标**，绝不能直接当事实写进回答，必须读到对应源码行后再作结论。

---

## 三、运行架构与懒加载门面机制

```mermaid
flowchart LR
    Q["用户代码问题"] --> R["SKILL 路由器<br/>SKILL.md / ov_call"]
    R -->|"已给出明确文件、行号或窄范围字面量"| N["原生搜索与直读<br/>grep / glob / read"]
    R -->|"整体架构 / 跨文件调用链 / 陌生概念定位"| OV["OpenViking 证据层<br/>语义向量检索与有界源码窗"]
    R -->|"可选新鲜图谱快照"| GF["Graphify 关系拓扑<br/>AC-02 多语言预检与坏文件隔离"]
    R -->|"语法结构与锚点线索"| AST["本地结构解析器<br/>Python AST / 13 族 Tree-sitter / 正则回退"]
    GF --> PLAN["最小源码读取计划<br/>2 跳入桥 / 长函数头尾共览 / 核心方法目录"]
    AST --> PLAN
    PLAN --> OV
    OV --> WT["当前 Worktree 与状态闸门<br/>Git HEAD / ov_verify / partial_overlay"]
    WT --> OUT["可复核源码回答<br/>CONTEXT_READY 或 PARTIAL_FINAL + 完整路径与行号"]
```

### `lazy` 与 `retrieval` 两种工具形态
- **懒加载模式（`lazy`，实测推荐：`-ToolProfile lazy` / `OPENVIKING_TOOL_PROFILE=lazy`）**：
  - **“懒加载”的是什么？** 延迟交付的是**工具参数说明书（JSON Schema）**而非检索代码。传统 `retrieval` 模式每轮都会把全部底层工具名称和参数说明书塞进提示词，消耗大量输入 Token 并分散路由注意力。
  - **运行与一次自愈纠偏**：开启 `lazy` 后，OpenCode 只注册 **`ov_call`**，20 余项能力统一经 `ov_call({ operation: "ov_xxx", input: { ... } })` 分发。遇到不熟的参数时用 `ov_describe` 按需拉取说明书；若直接传错字段，`.strict()` 会返回 `INVALID_OPERATION_INPUT` 及完整的 `declared_operation` Schema 帮助下一轮一次改对。
  - **权限、去重与组合限制**：每笔 `ov_call` 仍按实际 `operation` 触发 OpenCode 的 `context.ask` 权限确认；`ov_retrieve_symbol_context` 会自动去重压缩重复源码片段；`lazy` 模式下不可叠加审计工具或 `OPENVIKING_AGENT_GUARDS=1`。
- **传统独立模式（`retrieval`，默认兼容）与可选守卫插件**：单独暴露每个 `ov_*` 工具，兼容旧探针或产物审计（`-EnableAuditTools`）；预算守卫插件 `openviking-budget.ts` 默认静默，仅设 `OPENVIKING_AGENT_GUARDS=1` 时启用。

---

## 四、核心工作流、授权护栏与多语言解析

### 1. 路由决策与自动桥接收敛
1. **显式图谱请求优先**：只要提问要求使用代码图谱（含“可用时使用”），一律先走 `ov_call` 检查图谱新鲜度。
2. **原生短路径直达**：已明确路径、精确行范围或窄范围局部查证时，直接走原生 `grep/glob/read`。
3. **陌生概念（`ov_retrieve_concept_context`）**：面对不带文件名和符号名的功能描述，一步串联向量语义发现、`concept-pages.ts` 分页与首批验证窗口。
4. **已知符号追踪（`ov_retrieve_symbol_context`）**：严格区分 `direction="incoming"`（`caller_inventory`）与 `direction="both"`（含下游被调与 `cross-file` 跨文件）；内置 **2 跳入桥**（1 跳停在中间库函数时自动追到 API/CLI 入口并在 `<= 100` 行时返回完整处理函数体）、**跨文件入口桥接**、**同级 `<= 35` 行薄封装穿透**、**长委托 65+35 头尾双窗** 与零 I/O 同宿主类兄弟方法索引（`buildDelegatePeerMethods`）。
5. **仓库架构探索（`ov_architecture_context`）**：常规 CLI 查询优先绑定规范主入口（如 `src/main.*`）而非压测文件；`query-shape.ts` 区分纯辅助噪声目录与次级子系统；`>= 400` 文件大仓首跳自动扩容至 **`12` 窗 × `28` 行 / `18,000` 字符**，附带零 I/O `core_backbone_map`、`secondary_subsystems_summary` 与长文件核心方法目录 `file_method_outlines`，并对少量本地改码（`1..10` 文件且 `<= 25%`）启用 `partial_overlay` 实时读盘。

### 2. 只读授权、软收口与锁外等待核验
- **按仓隔离命名空间（`ov_index_repository`）**：向后兼容复用 `viking://resources/code-source`，若属其他仓库或缺失则自动映射到独立命名空间 `viking://resources/code-sources/<slug>-<hash>`；未授权建库时返回 `INDEX_MISSING` / 需用户确认或管理员 `OPENVIKING_AUTO_INDEX=1`。
- **只读构图契约（`confirm_repository_write`）**：`inspect`/`status` 始终只读；`create`/`update` 无显式 `true` 一律拒绝写盘并退回 `graph_mode=off`。
- **软收口 `PARTIAL_FINAL` 与锁边界核验**：拿到部分核心窗口后锁止广撒网搜索，沿 `recovery_scope` 缺口清单调用 `ov_verify`（最多 8 项，每项最多 `220` 行）或局部 `read` 补实；遇到 `async with` / `try...finally` 并发锁时须读过退锁外围，确认慢操作究竟在锁内还是锁外执行。

### 3. 多语言静态解析与 AC-02 增量坏文件隔离

```mermaid
flowchart TD
    S["仓库源码文件"] --> PY{"Python (.py / .pyw)"}
    S --> TSG{"13 族 Tree-Sitter 语言及 .vue / .svelte"}
    S --> CPP{"C / C++ / CUDA"}
    S --> LEX{".proto / .sql / .graphql / .sh / .ps1 / .tf"}

    PY -->|"python_ast_map.py"| PYAST["Python ast.parse 精确 AST 与单测清单"]
    PY -->|"graphify_incremental.py"| PYERR["ast.parse 增量语法预检"]

    TSG -->|"structural_map.py (AST 优先)"| TSAST["统一 AST: 精确 line..end_line、container、去注释与字面量引用"]
    TSG -->|"graphify_incremental.py"| TSERR["root_node.has_error + ERROR/is_missing 实节点检查"]

    CPP -->|"structural_map.py"| CPPAST["tree_sitter_cpp AST + 宏报错行词法兜底"]
    CPP -->|"graphify_incremental.py"| CPPBAL["忽略注释/字面量/R-string 括号平衡检查"]

    LEX -->|"structural_map.py"| LEXOUT["无依赖正则词法候选"]
    TSG -.->|"无 tree_sitter 运行时自动回退"| LEXOUT
```

- **`structural_map.py`**：优先调用 13 族 Tree-sitter AST（涵盖 JS/TS/MTS/CTS、Rust、Go、Java、Kotlin、C#、PHP、Ruby、Swift、Scala、Lua、C/C++/CUDA 与 Vue/Svelte；其中 `_mask_sfc_to_script()` 用等行空白遮罩 HTML/CSS，保证 `<script>` 行号 100% 对齐原文件），缺失语法包自动零依赖退回正则扫描。
- **`graphify_incremental.py`（AC-02 预检隔离）**：先拦截 Python、Tree-sitter `ERROR`/`is_missing` 节点与 C/C++/CUDA 括号不配对文件并写入 `update-errors.jsonl`（防止编辑器错误恢复污染 `graph.json`），原子移除损坏/已删节点并裁剪悬空边 `dangling_links_pruned`，保证未改文件节点 ID 100% 稳定。

---

## 五、SKILL 组成说明（SKILL 本体 `29` 文件 / 通用发行包 `46` 文件）

核心检索技能包 [openviking-graphify-code-retrieval](openviking-graphify-code-retrieval/) 包含 **`29` 个独立文件**，通用跨平台发行压缩包在此基础上增加 `10` 个根目录文档/部署脚本与 `7` 个后台运行控制脚本，共计 **`46` 个归档文件**：

| 组成部分 | 文件数 | 包含路径 | 职责说明 |
|---|---:|---|---|
| **SKILL 核心规范与参考手册** | `10` | `openviking-graphify-code-retrieval/SKILL.md`（`5,035` 字符）<br>`references/{routing-boundary,platform-support,language-support,native-search,result-states,evidence-paging,retrieval-details,budget-calibration,validation-strategy}.md` | 规定原生快路径 vs `ov_call` 路由边界、4 个核心 JSON 调用模板、跨平台/多语言能力、状态机流转（`CONTEXT_READY` / `PARTIAL_FINAL`）、分页续传、预算校准与盲评验证规范。 |
| **核心引擎、传输与多语言解析** | `15` | `scripts/{ov,query-shape,lazy-tool-runtime,opencode-lazy-tools,opencode-retrieval-tools,opencode-audit-tools,ov-read-transport,concept-pages,agent-guards,openviking-budget}.ts`<br>`scripts/{python_ast_map,structural_map,graphify_incremental}.py`<br>`scripts/ov-code-context.{ps1,sh}` | 实现全部 27 项工具/门面逻辑、按仓隔离命名空间、图谱并发缓存、HTTP 直连读取传输、Python/Tree-sitter/词法 AST 解析、AC-02 坏文件隔离及可选预算守卫插件。 |
| **SKILL 安装与卸载器** | `4` | `scripts/{install,uninstall}-opencode-tools.{ps1,sh}` | 自动将旧版目录备份到 `skill-backups/`（含同秒防撞名序号），按 `lazy` 或 `retrieval` 注册工具与插件；卸载时校验哈希，保护用户修改过的文件不被误删。 |
| **根目录文档与整机部署脚本** | `10` | `LICENSE`、 `README.md`、`README_zh_CN.md`、`RELEASE-NOTES-V5.4.5.zh-CN.md`、`deploy-{windows.ps1,linux.sh}`、`verify-{windows-deployment.ps1,linux-deployment.sh}`、`uninstall-{windows.ps1,linux.sh}` | 提供 Windows / Linux 整机一键部署、零模型消耗自检、分级安全卸载、发行说明及中英文双语全景文档。 |
| **后台运行控制脚本** | `7` | `runtime/{openviking-ready,opencode-openviking,openviking-code-runtime}.{ps1,无后缀}` + `runtime/openviking-code-keepalive` | 负责 Windows/Linux 服务健康探针、凭据隔离拉起 OpenCode 以及 WSL2 后台保活控制（不写系统开机自启）。 |

---

## 六、全工具解析汇总表（共 `27` 项工具与门面）

开启推荐的 `-ToolProfile lazy` 时，OpenCode 只向模型暴露 **`ov_call`**，参数查询通过 `operation=ov_describe` 完成；传统 `retrieval` 模式（或加 `-EnableAuditTools`）则会分别暴露下面全部底层 `ov_*` 工具：

| 工具 / 操作名 | 所属分类 | 依赖底座 / 数据源 | 核心职责说明 | 实现脚本 |
|---|---|---|---|---|
| `ov_call` | 懒加载门面 | `lazy-tool-runtime.ts` + `opencode-lazy-tools.ts` | 统一调度总入口，按 `operation` 分发底层检索并执行严格参数校验与嵌套解包容错。 | `scripts/lazy-tool-runtime.ts` |
| `ov_describe` | 懒加载子操作 | `lazy-tool-runtime.ts` | 按需返回单个操作的参数结构与说明，避免每轮把全部工具说明书塞进对话。 | `scripts/lazy-tool-runtime.ts` |
| `ov_index_repository` | OpenViking | OpenViking CLI + `SOURCE_CONTEXT_META.json` | 检查源码索引归属与新鲜度，未建库时返回 `INDEX_MISSING` 确认门并支持按仓隔离建库。 | `scripts/ov.ts` |
| `ov_graph_repository` | Graphify | `graph.json` + `graphify_incremental.py` | `inspect`/`status` 始终只读；`create`/`update` 必须显式传 `confirm_repository_write=true` 并走 AC-02 预检。 | `scripts/ov.ts` |
| `ov_retrieve_concept_context` | 复合编排 | `concept-pages.ts` + OpenViking + Graphify | 针对未提名符号/文件名的行为描述，一步串联语义召回、概念缓存与首批源码窗口。 | `scripts/ov.ts` |
| `ov_continue_concept_evidence` | 编排 / 分页 | `concept-pages.ts` + `ov-read-transport.ts` | 使用概念检索返回的分页游标续读后续候选窗口，避免重复起查。 | `scripts/ov.ts` |
| `ov_begin` | 编排 / 会话 | OpenViking + Git/worktree + Graphify | 初始化会话、源码根、预算档位、图谱模式与快速启动检查（复合工具会自动调用）。 | `scripts/ov.ts` |
| `ov_budget` | 编排 / 会话 | 会话预算账本 | 返回当前会话各分类调用次数与字符预算的已用与剩余配额。 | `scripts/ov.ts` |
| `ov_finalize_evidence` | 编排 / 审计 | 会话证据账本 | 校验主题、声明、清单覆盖率与缺口状态，闭合产物模式下的证据收集。 | `scripts/ov.ts` |
| `ov_validate_report` | 编排（审计） | 已闭合会话证据 | 校验可选研究报告的路径、行号、字符长度与引用有效性。 | `scripts/ov.ts` |
| `ov_submit_report` | 编排（审计） | `finalize` + `validate` | 在 `artifact_mode=true` 下原子闭合证据并提交校验报告。 | `scripts/ov.ts` |
| `ov_status` | OpenViking | OpenViking HTTP / CLI `/health` | 查询服务健康状态与后台向量处理队列，供会话诊断使用。 | `scripts/ov.ts` |
| `ov_map` | OpenViking | OpenViking HTTP / CLI `ls` | 在根目录和预算限制内浏览源码资源树与目录概览。 | `scripts/ov.ts` |
| `ov_grep` | OpenViking | OpenViking 精确 `grep` | 精确文本检索，支持 `path` 与 `include`（及 `glob` 别名）、路径越界拦截与省略根目录复用。 | `scripts/ov.ts` |
| `ov_symbols` | OpenViking + 编排 | OpenViking 精确检索 | 批量分类符号定义、导入、使用点与测试位置，为图谱/原生分支提供输入。 | `scripts/ov.ts` |
| `ov_graph_neighbors` | Graphify | `graph.json` / `meta.json` | 按已锚定符号检索 1 跳/跨文件图谱邻居候选，由控制层校验 commit 与读窗计划。 | `scripts/ov.ts` |
| `ov_python_ast` | 本地解析 | `python_ast_map.py` (`ast.parse`) | 提取 Python 类/函数准确起止行号、导入、继承、内部调用及完整单元测试清单。 | `scripts/python_ast_map.py` |
| `ov_structural` | 本地解析 | `structural_map.py`（Tree-sitter + 词法） | 优先用 13 族 Tree-sitter（含 `.vue/.svelte` 行号掩码）解析结构区间，缺失语法包自动回退词法扫描。 | `scripts/structural_map.py` |
| `ov_find` | OpenViking | OpenViking 向量检索 | 按功能语义召回候选源码资源，需搭配窗口读取核实后方可写入结论。 | `scripts/ov.ts` |
| `ov_read_window` | OpenViking | `ov-read-transport.ts`（HTTP / CLI） | 读取单个有界规范源码窗口（最多 120 行）并自动裁剪越界行号。 | `scripts/ov-read-transport.ts` |
| `ov_read_windows` | OpenViking | `ov-read-transport.ts`（HTTP / CLI） | 批量读取最多 8 个源码窗口；处于 `partial_overlay` 时对本地脏文件自动改读实时磁盘源码。 | `scripts/ov-read-transport.ts` |
| `ov_resolve_symbol_context` | 复合编排 | `symbols` + 图谱/原生 + `read` | 在已启动会话中一次性完成开放符号解析、路线选择与必读源码窗口交付。 | `scripts/ov.ts` |
| `ov_retrieve_source_window` | 复合编排 | OpenViking `read` + Git 新鲜度 | 已知文件范围快路径，并发执行新鲜度检查与读窗；索引过期时提示改用 `ov_verify`。 | `scripts/ov.ts` |
| `ov_retrieve_symbol_context` | 复合编排 | OpenViking + 可选 Graphify | 支持查调用方/依赖、2 跳追踪上层入口、同级薄封装 65+35 头尾双窗共览与零 I/O 同类方法索引。 | `scripts/ov.ts` |
| `ov_architecture_context` | 复合编排 | Graphify 枢纽 + 工程布局 + `query-shape.ts` | 整合子工程布局、大仓首跳扩容、`core_backbone_map`、次级边界摘要及零 I/O 长文件核心方法目录。 | `scripts/ov.ts` |
| `ov_prepare_change_impact` | 复合编排 | OpenViking + 可选 Graphify | 围绕待变更符号追踪上下游影响面并返回已核实证据列表。 | `scripts/ov.ts` |
| `ov_freshness` | Git / 索引 | Git + `SOURCE_CONTEXT_META.json` | 对比当前 HEAD 与索引提交、脏改动文件列表，省略 `root` 时自动复用会话根目录。 | `scripts/ov.ts` |
| `ov_verify` | 本地复核 | 当前磁盘工作目录 | 在当前磁盘工作树批量核对精确源码范围（单条最多 220 行、单次总上限 400 行，兼容 `{path, start, end, literal}`）。 | `scripts/ov.ts` |

*(数量说明：`ov_call` 及其 `ov_describe` 子操作 + `25` 项检索/诊断工具 [`ov_index_repository` 至 `ov_verify`]；`ov_continue_concept_evidence` 为概念检索的分页续读搭档。)*

---

## 七、实测验证、盲评细则与 A/B 图表

以下评测均在严格串行、只读沙箱（禁用 `bash`/`edit`/`write`）下于 `aliyun-token-plan/deepseek-v4.1-flash-1017` 完成，覆盖 5 个真实开源仓库（`Lumen`、`rich`、`spdlog`、`agent-insight`、`jiuwenswarm`，每轮 `46` 项锁定标准要点 / `177` 处源码锚点）。

### 1. 五仓 10 题 × 3 轮全量三组对照盲评（`-ToolProfile lazy` · 同池 `90` 份匿名回答）

```mermaid
xychart-beta
    title "平均输入 Token 消耗对比（单位 k，越低越好）"
    x-axis ["全量10题 原生", "全量10题 按需加载", "全量10题 预加载", "架构5题 原生", "架构5题 按需加载", "架构5题 预加载"]
    y-axis "Input Tokens (k)" 0 --> 950
    bar [505.1, 254.7, 234.9, 908.5, 427.6, 395.3]
```

| 评测范围（3 轮均值） | 对照组 | 盲评均分（高低分差） | 平均 Input Tokens（vs 原生） | 平均工具调用 | 平均耗时（vs 原生） | 真实源码锚点 | `ov_call` 报错 |
|---|---|---:|---:|---:|---:|---:|---:|
| **全量 10 题**（满分 46） | `Native（不使用 SKILL）` | `42.00` (`91.30%`, `分差 4.0`) | `505,138` | `28.00` | `39.51s` | `487/531` (`91.71%`) | — |
| | **`v5.4.4 按需加载`** | **`43.33`** (`94.20%`, **`+1.33 > 原生`**, **`分差 0.5`**) | **`254,698` (`-49.6%`)** | `16.93` (`-39.5%`) | **`39.39s` (`-0.3%`)** | `476/531` (`89.64%`) | **`0 / 30`** |
| | **`v5.4.4 预加载`** | **`42.67`** (`92.75%`, **`+0.67 > 原生`**, **`分差 0.5`**) | **`234,861` (`-53.5%`)** | `17.70` (`-36.8%`) | **`36.06s` (`-8.7%`)** | `480/531` (`90.40%`) | **`0 / 30`** |
| **架构 5 题**（满分 25） | `Native（不使用 SKILL）` | `24.00` (`96.00%`, `分差 0.0`) | `908,496` | `46.00` | `56.99s` | `237/261` (`90.80%`) | — |
| | **`v5.4.4 按需加载`** | `23.83` (`95.33%`, `分差 0.5`) | **`427,583` (`-52.9%`)** | `27.00` | **`51.61s` (`-9.4%`)** | `212/261` (`81.23%`) | **`0 / 15`** |
| | **`v5.4.4 预加载`** | **`24.33`** (`97.33%`, **`+0.33 > 原生`**, `分差 0.5`) | **`395,344` (`-56.5%`)** | `29.00` | **`49.81s` (`-12.6%`)** | `216/261` (`82.76%`) | **`0 / 15`** |
| **局部 5 题**（满分 21） | `Native（不使用 SKILL）` | `18.00` (`85.71%`, `分差 4.0`) | `101,780` | `10.00` | **`22.04s`** | `250/270` (`92.59%`) | — |
| | **`v5.4.4 按需加载`** | **`19.50` (`92.86%`, `+1.50 > 原生`, 5 题全部领先)** | **`81,813` (`-19.6%`)** | `6.87` | `27.17s` | **`264/270` (`97.78% > 原生`)** | **`0 / 15`** |
| | **`v5.4.4 预加载`** | **`18.33` (`87.30%`, `+0.33 > 原生`, `分差 1.0`)** | **`74,377` (`-26.9%`)** | **`6.40`** | `22.32s` (`+1.3%`) | **`264/270` (`97.78% > 原生`)** | **`0 / 15`** |

- **关键结论**：按需加载（`43.33` 分）和预加载（`42.67` 分）综合得分均高于原生方式（`42.00` 分），3 轮高低分差从 `4.0` 分收窄到 **`0.5` 分**，全程 **`0 / 60` `ov_call` 报错**、架构题 **`0` 噪音窗**；`rich-architecture preload`、`agent-insight-architecture ondemand` 与 `jiuwenswarm-architecture preload` 均拿下 3 轮全满分 `[5, 5, 5]`。

#### 盲评评分细则（`46` 项 Oracle Facts）
1. **分值构成（满分 46 分）**：每道题对照预先锁定的 `oracle.json` 标准要点评分（每条 `1` 分）。局部 5 题共 `21` 分（`Lumen` 3、`rich` 3、`spdlog` 5、`agent-insight` 5、`jiuwenswarm` 5）；架构 5 题各 `5` 分共 `25` 分。
2. **三档给分（`1` / `0.5` / `0`）**：`1.0` = 机制/调用链、符号与源码行号一致；`0.5` = 覆盖主干但漏条件开关或关键行号；`0.0` = 缺失、结论错误或张冠李戴。
3. **`C1..C9` 同池匿名实查**：每题把 3 组 × 3 轮共 `9` 份答案去掉组别与版本信息随机打乱（`blind-key.json` 隔离），由只读评委核实真实源码行号后汇总均分、最低分与高低分差；资源计量按每轮 `input + cache.read` 累加、Wall Time 为端到端耗时。

### 2. AC-01 语义模糊检索配对基准（不给出文件名和符号名 · `6` 对 `12` 次）

```mermaid
xychart-beta
    title "AC-01 逐题输入 Token 对比：原生 vs SKILL（单位 k）"
    x-axis ["rich 213py", "spdlog 152cpp", "Lumen 48rs", "ai OTel 1320ts", "ai SSE 1320ts", "jiuwen A2UI 1593py"]
    y-axis "Input Tokens (k)" 0 --> 190
    bar [20.3, 63.9, 54.4, 109.0, 138.9, 176.3]
    bar [78.2, 56.2, 130.8, 76.0, 59.7, 49.4]
```

| 题目与仓库规模 | 原生 Token | SKILL Token | 节省比例 | 靶点召回与人工精确率 |
|---|---:|---:|---:|---:|
| `rich` · 宽字符折叠（`213` py） | `20.3k` | `78.2k` | 小仓首轮固定开销 | `4/4`（0 幻觉） |
| `spdlog` · 环形延迟回放（`152` c++） | `63.9k` | `56.2k` | **`-12.0%`** | `5/5`（0 幻觉） |
| `Lumen` · RAII 精度守卫（`48` rs） | `54.4k` | `130.8k` | 小仓首轮固定开销 | `4/4`（0 幻觉） |
| `agent-insight` · OTel 归档清理（`1,320` ts） | `109.0k` | `76.0k` | **`-30.3%`** | `2/2`（0 幻觉） |
| `agent-insight` · SSE 流去重（`1,320` ts） | `138.9k` | `59.7k` | **`-57.0%`** | `5/5`（0 幻觉） |
| `jiuwenswarm` · A2UI 块守卫（`1,593` py） | `176.3k` | `49.4k` | **`-72.0%`** | `4/4`（0 幻觉） |
| **合计（6 对 / 12 场）** | **`562,796`**（`59` 次调用） | **`450,313`**（`44` 次调用） | **`-20.0%`（调用 `-25.4%`）** | **`24/24 (100%, 0 幻觉)`** |

### 3. 多语言解析、脚本测试与并发微基准

- **AC-02 多语言预检与隔离**：`19/19` 语种预检全拦、`0/3,326` 实仓误报；`structural_map.py` AST 混合耗时 `138.1 ms`（词法回退 `112.3 ms`）。
- **并发读窗微基准**（单工具隔离计时）：并发检查新鲜度与读窗使 `1/2/5` 窗延迟从 `87.4 / 93.9 / 106.7 ms` 降至 `49.4 / 58.1 / 70.8 ms`（`-43.5%` / `-38.1%` / `-33.6%`）。
- **脚本与单元测试**：`test-v544-release.mjs` **`49/49 PASS`**，`8/8` PowerShell AST、`10/10` Linux 纯 LF + `bash -n` 全部通过。

---

## 八、目前问题与未来展望

### 目前存在的问题与客观边界
1. **极小仓库的固定启动开销**：在 `Lumen`（`48` 个文件）这类极小仓库的窄范围局部问题上，原生 `grep`/`read` 只需 `~14.3s` 即可读完；开启 SKILL 的首次提示词加载和编排反而会带来几秒固定耗时和额外 Token（`AC-01` 里小仓高于原生的原因也是如此），因此小仓简单查找仍应直接走原生短路径。
2. **静态图谱与动态运行时的边界**：Graphify 静态连线（尤其是启发式 `INFERRED` 边）无法直接推断动态反射、依赖注入容器、运行时插件注册或跨服务异步消息路由，仍依赖源码阅读和人工确认。
3. **脏工作区热覆盖（`partial_overlay`）的作用范围上限**：为防图谱大面积失真，热覆盖限制在 `1..10` 个脏源码文件且陈旧比例 `<= 25%`；切换大分支或大规模重构时仍会退回无图谱实时搜索，直到用户授权增量更新图谱。
4. **架构源码锚点率与单模型校准边界**：`v5.4.4` 在全局 10 题总分和局部题锚点（`97.78%`）上领先原生，但架构 5 题的机械锚点命中率（`81.23%` / `82.76%`）略低于原生翻遍全仓文件的做法（`90.80%`）——这是用少读一半以上无关行换取 `-52.9%`～`-56.5%` Token 节省时的权衡；此外当前 60 场全量数据主要基于 `deepseek-v4.1-flash-1017` 校准。
5. **宿主机环境限制**：Linux 整机一键部署（`deploy-linux.sh`）目前限定 `x86_64` 且依赖 `systemd --user` 会话（未启用 systemd 的 WSL2 会前置拦截并引导改用仅装 SKILL 的 `install-opencode-tools.sh`）；Windows 上虽然已修复 PowerShell 5.1 全部兼容问题，日常使用仍更推荐搭配微软最新的 PowerShell 7 LTS。

### 未来演进方向
1. **按需自动化的图谱与索引增量保鲜**：结合 Git Post-Commit 钩子或轻量后台队列，在用户显式开启开关后自动触发 `graphify_incremental.py` 与增量重索引，减少手动确认或跨大分支回退。
2. **多模型预算校准与跨平台扩展**：扩展适配更多主力代码大模型（Claude、GPT、Gemini、Qwen 等）的预算阈值与门面提示，并补充 Linux `arm64` 及 macOS 原生整机部署器。
3. **可选编译器级 LSP 辅助桥接**：探索与 `pyright`、`tsserver`、`rust-analyzer`、`clangd` 的轻量对接，把泛型推导、Trait 派发和多态接口从启发式 `INFERRED` 升级为编译器级精确跳转。
4. **自适应小仓短路识别**：当检测到仓库总文件数低于阈值（如 `< 100` 文件）且提问路径/符号明确时，自动以超轻单跳直读处理，消除固定启动开销。
5. **变更影响到单测靶点的精准映射**：将 `ov_python_ast` 与 `structural_map.py` 的调用图扩展到改码 Diff 自动定位最小受影响单元测试集，进一步服务编码与回归验证场景。

---

## 九、核心术语白话速查表（16 项）

| 术语 / 机制 | 一句话白话解释 | 解决什么问题 / 典型例子 |
|---|---|---|
| **`lazy` 懒加载 / `ov_call` / `ov_describe`** | 只向模型暴露 1 个统一入口 `ov_call`，各工具参数说明书等需要时再用 `ov_describe` 按需拉取 | 传统模式每轮塞 20 多份说明书太费 Token；传错参数时 `.strict()` 会返回完整 Schema 帮助一次改对 |
| **Graphify 与 `INFERRED` 边** | 离线解析代码生成的持久化关系图；`INFERRED` 是静态扫描猜出来的可能调用连线 | 负责在大仓跨文件“指路”，但非编译器证明，下结论前必须回归源码核实 |
| **OpenViking / 有界源码窗口** | 维护 `viking://` 语义索引，每次只按 `start..end` 截取相关几十到两百行 | 避免整份大文件挤爆上下文；靠自然语言功能描述也能一步找到对应文件 |
| **`worktree` / `HEAD` / `partial_overlay`** | 对比索引提交与当前硬盘代码目录是否一致；1–10 个本地改码文件直接读硬盘最新源码 | 防止刚改过代码而检索工具却还在引用旧提交里的旧行号 |
| **`PARTIAL_FINAL` / `CONTEXT_READY`** | `CONTEXT_READY` 代表证据齐备；`PARTIAL_FINAL` 表示锁止广搜、只补少数缺口 | 防止拿到部分线索后重头盲搜浪费轮次，也防止对残缺结果直接“脑补” |
| **`recovery_scope`** | 随 `PARTIAL_FINAL` 一并返回的“精确待补证缺口清单” | 列出还差哪些子系统或开关未查实，让后续 `read`/`ov_verify` 照单补齐 |
| **2 跳入桥** | 被调函数第 1 跳只命中中间库函数时，沿着图谱再追第 2 跳到达真正 API/CLI 入口 | `parseCallStats -> aggregateFleetReliability -> route.ts:11-60`（`<= 100` 行返回完整入口） |
| **薄包装委托 & 65+35 头尾双窗** | 公开函数体 `<= 35` 行只做转发时，直接带出底层实现；超过 100 行时同时给开头 65 行和结尾 35 行 | `build_graph@553 -> SymphonyGraphBuilder.build`（`259-323` 与 `500-534`，中间 `324-499` + `status@168`） |
| **零 I/O 核心方法目录** | 从内存图谱为长源码文件（`> 120` 行）直接提取高关联前 5 个核心方法行号 | 在 `rich/console.py`、`table.py` 上不读盘就能知道关键方法都在第几行 |
| **辅助路径降权 / 主入口绑定** | 压低测试、压测、文档权重；普通 CLI 架构题自动优先绑定规范主入口 `src/main.*` | 防止 `Lumen-architecture` 被性能基准文件 `*_bench.rs` 带偏 |
| **只读构图契约** | `inspect`/`status` 永远只读；创建或改写图谱必须用户显式确认 `confirm_repository_write=true` | 保证普通代码问答绝对不会偷偷向仓库写入 `graphify-out/` 文件 |
| **Tree-sitter AST vs 词法回退** | 装有 13 族语法树时精确识别函数边界；缺包环境自动退回正则扫代码 | 兼顾全语言高精度与极简部署环境的零报错可用 |
| **Vue/Svelte SFC 行号掩码** | 把 `.vue`/`.svelte` 里的 HTML 与 CSS 换成等行数空白，只保留 `<script>` 给解析器 | 既不弄晕 JS 解析器，又让输出行号与原文件 100% 一致 |
| **AC-02 多语言预检与隔离** | 更新图谱前先按语言检查语法与 C++ 括号平衡，坏文件隔离进 `update-errors.jsonl` | 防止语法损坏文件因编辑器错误恢复污染 `graph.json`（3,326 实仓文件 0 误报） |
| **悬空边清理 (`dangling_links_pruned`)** | 删掉已删文件或坏文件节点后，一并裁剪图谱里指向它们的失效孤立连线 | 保持图谱健康可查，同时未改动文件的节点 ID 100% 不变 |
| **Oracle Facts / 源码锚点** | 事先锁定的 46 条标准事实要点与 177 处期望 `文件:行号` 位置 | 消除主观评价偏差，保证“答案准不准”与“行号对不对”可量化复现 |

---

## 十、安装、配置与安全卸载

### 1. 安装方式选择

| 使用场景 | 推荐命令 | 行为与安全边界 |
|---|---|---|
| 已有 OpenViking 与 OpenCode | 运行 SKILL 安装器（推荐 `-ToolProfile lazy`） | 复制 29 个 SKILL 文件与工具；旧版自动备份至 `<config>/skill-backups/`（支持回滚） |
| 新建 Linux / WSL（`x86_64`） | `bash deploy-linux.sh` + `openviking-server init` | 部署虚拟环境、OpenCode 与用户级服务（不开机自启），保留既有 `ov.conf` 与用户模型 |
| 新建原生 Windows（`x64`） | `.\deploy-windows.ps1` + `openviking-server.exe init` | 部署本地环境与 DPAPI 加密凭据脚本，绝不修改用户 `opencode.jsonc` |

### 2. 仅安装或升级 SKILL（推荐 `lazy`）

- **Windows PowerShell**：
  ```powershell
  & .\openviking-graphify-code-retrieval\scripts\install-opencode-tools.ps1 `
    -SkillSource .\openviking-graphify-code-retrieval -ToolProfile lazy
  ```
- **Linux / WSL**：
  ```bash
  OPENVIKING_TOOL_PROFILE=lazy bash ./openviking-graphify-code-retrieval/scripts/install-opencode-tools.sh
  ```

安装后写入 `<OPENCODE_CONFIG_DIR>`（默认 `~/.config/opencode/`）：

```text
<config>/skills/openviking-graphify-code-retrieval/   # SKILL.md (5,035 chars)、references/ (9)、scripts/ (19)
<config>/tools/ov.ts                                 # lazy 入口（ov_call）或 retrieval 入口
<config>/tools/ov-read-transport.ts
<config>/tools/concept-pages.ts
<config>/tools/query-shape.ts
<config>/tools/openviking-python-ast.py
<config>/tools/openviking-structural-map.py
<config>/tools/graphify-incremental.py
<config>/plugins/openviking-budget.ts                # 默认静默；仅 OPENVIKING_AGENT_GUARDS=1 时生效
```

### 3. 可选预加载 `SKILL.md`（`opencode.jsonc`）

```jsonc
{
  "instructions": [
    "~/.config/opencode/skills/openviking-graphify-code-retrieval/SKILL.md"
  ]
}
```

- **日常默认推荐按需加载（`ondemand`）**：全量均分最高（`43.33 / 46`）、局部 5 题全部领先原生（`19.50 > 18.00`，`97.78%` 锚点）、`0/30` 报错，且不常驻占上下文。
- **高频大仓架构分析可选预加载（`preload`）**：`30/30` 首请求注入、平均最快（`36.06s -8.7%`）、最省 Tokens（`-53.5%`）、架构 5 题达 `24.33 / 25`（注意不要同时配 `permission.skill.<name>: "deny"`）。

### 4. 安全卸载

- **默认只卸 SKILL（安全保留索引、图谱、仓库、凭据、`skill-backups` 与用户改动文件）**：
  - Windows：`& .\uninstall-windows.ps1 -WhatIf` 预览后执行 `& .\uninstall-windows.ps1`
  - Linux：`bash ./uninstall-linux.sh --dry-run` 预览后执行 `bash ./uninstall-linux.sh`
- 追加 `-RemoveRuntime` / `--remove-runtime` 连同停止并删除虚拟环境与启动器；清空索引与凭据需双确认 `-PurgeData -Yes` / `--purge-data --yes`。

## 许可

本仓库采用 [MIT 许可](LICENSE)。
