# pstack 移植至 Google Antigravity（App & CLI）技术规格与架构文档

- **目标上游版本**：[`cursor/plugins/pstack`](https://github.com/cursor/plugins/tree/main/pstack) `v0.15.49`（最新提交 `4d5593e`，截至 2026-11-30，含 786 个文件条目：59 个 Skill、2 个自定义 Agent、22 个 Playbook、配套脚本及自动化包）
- **参考移植基线**：[`pstack/docs/harness/claude-code.md`](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md)
- **目标运行环境**：Google Antigravity App（桌面端）与 Antigravity CLI（`agy`）双端共享同一份安装产物
- **文档日期**：2026-12-01

---

## 1. 设计目标与核心原则

1. **一套安装，双端通用**：所有插件、Skill、Agent、Rule 均落在 Antigravity App 与 `agy` CLI 共同扫描的共享路径下（`~/.gemini/config/` 或 `<workspace>/.agents/`），杜绝 CLI 独占路径与配置漂移（[Customization discovery](https://antigravity.google/docs/customization-discovery/)）。
2. **最小侵入式移植（效仿 `claude-code.md` 范式）**：不重写全部 59 个 Skill 的业务正文，而是采用 **“静态只改硬性不兼容文件 + 运行时查表映射（`docs/harness/antigravity.md`）”** 的混合架构，降低后续跟进上游 `pstack` 版本的合并成本。
3. **保留原生自定义代理架构**：Antigravity 官方已于 2026-11-30 在服务端回退了 `agy` 1.5.17 对自定义代理施加的 4 倍配额倍率，且无需更新客户端（[Issue #1890 comment](https://github.com/google-antigravity/antigravity-cli/issues/1890#issuecomment-7270213103)）。因此 `poteto-agent` 与 `comment-sicko` 保留为原生 `agents/*.md` 自定义代理，不强行扁平化进 `AGENTS.md`。
4. **优雅降级而非阻塞**：对于 Cursor 独占能力（Automations、Bugbot、Cloud Agents），沿用单行跳过声明协议（`Skipped in Antigravity: <step>. <reason>.`），确保工作流不中断（[claude-code.md](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md)）。

---

## 2. 总体架构与目录设计

### 2.1 独立生成树架构（规避根 `plugin.json` Schema 冲突）

Antigravity 允许在多平台仓库中将清单放在 `.antigravity-plugin/plugin.json` 并与 `.cursor-plugin/plugin.json` 共存（[Build plugins](https://antigravity.google/docs/build-plugins/)）。但上游 `pstack` 根目录同时存在遵循 `agent-plugins.org` Schema 的 [`pstack/plugin.json`](https://github.com/cursor/plugins/blob/main/pstack/plugin.json) 与 [`.cursor-plugin/plugin.json`](https://github.com/cursor/plugins/blob/main/pstack/.cursor-plugin/plugin.json)。

为避免根 `plugin.json` 触发 Antigravity 严格 Schema 校验冲突，移植工程应效仿上游 `scripts/generate-pstack-harness-trees.mjs`（[README.md](https://github.com/cursor/plugins/blob/main/pstack/README.md)），构建独立的输出目录树（例如 `harness/pstack/antigravity/`）：

```text
harness/pstack/antigravity/
├── .antigravity-plugin/
│   └── plugin.json                  # Antigravity 原生插件清单（移除根目录 Cursor plugin.json）
├── README.md
├── LICENSE
├── assets/
│   └── logo.png
├── docs/
│   ├── guide/                       # 上游 10 篇指南文档（本地优先读取，不联网抓取）
│   └── harness/
│       └── antigravity.md           # 运行时映射对照表（对标 claude-code.md）
├── agents/
│   ├── poteto-agent.md              # 已重写 Frontmatter（model: inherit/pro，移除 is_background）
│   └── comment-sicko.md             # 已重写 Frontmatter（只读 tools 白名单）
└── skills/                          # 1 级目录扫描深度，共 58 个保留 Skill（剔除 make-bot-ui）
    ├── poteto-mode/
    │   ├── SKILL.md                 # 剥离 icon/color，首部注入 antigravity.md 读取指引
    │   ├── worker.md
    │   ├── playbooks/               # 22 个 Playbook
    │   ├── references/              # bugbot-triage.md 等
    │   └── scripts/                 # watch-pr/, worktree-audit.sh, bootstrap.ts
    ├── setup-pstack/SKILL.md        # 改造为写 ~/.gemini/config/rules/pstack-models.md
    ├── recall/SKILL.md              # 改造为双路径扫描 App + CLI transcript.jsonl
    ├── create-verification-skill/   # 改造为写 <workspace>/.agents/skills/verify-<app>/SKILL.md
    ├── statechart/                  # 保留 TLA+ / Lean 4 脚本与测试语料
    ├── principle-*/SKILL.md         # 24 个工程原则 Skill
    └── ...                          # 其余工作流与工具 Skill
```

*注：`automations/benny/` 与 `skills/make-bot-ui/` 强依赖 `api2.cursor.sh` Webhook 与 `SendToUser`，在生成阶段剔除。*

### 2.2 双端共享安装与发现路径

Antigravity 标准化了 **Workspace（项目级）** 与 **Personal（全局级）** 两套共享作用域，供 App 与 CLI 共同读取（[Customization discovery](https://antigravity.google/docs/customization-discovery/)）：

| 资源类型 | 全局共享路径（App + CLI） | 项目共享路径（App + CLI） | 严禁使用的路径（会导致双端割裂） |
| :--- | :--- | :--- | :--- |
| **Plugin（推荐安装方式）** | `~/.gemini/config/plugins/pstack/` | `<workspace>/.agents/plugins/pstack/` | `~/.cursor/plugins/` |
| **Skills** | `~/.gemini/config/skills/<name>/SKILL.md` | `<workspace>/.agents/skills/<name>/SKILL.md` | `~/.gemini/antigravity-cli/skills/`、`~/.gemini/skills/`（仅 CLI 可见）；`~/.gemini/antigravity/skills/`（旧版 IDE） |
| **Custom Agents** | `~/.gemini/config/agents/<name>.md` | `<workspace>/.agents/agents/<name>.md` | — |
| **Modular Rules** | `~/.gemini/config/rules/*.md` | `<workspace>/.agents/rules/*.md` | `~/.cursor/rules/*.mdc` |
| **Always-on 全局规则** | `~/.gemini/config/AGENTS.md` 或 `GEMINI.md` | `<workspace>/AGENTS.md` 或 `GEMINI.md` | — |
| **Hooks（可选）** | `~/.gemini/config/hooks.json` | `<workspace>/.agents/hooks.json` | `~/.gemini/antigravity-cli/settings.json` 中的 `hooks` 键（会被静默忽略）（[Settings](https://antigravity.google/docs/settings/)） |
| **MCP Config（可选）** | `~/.gemini/config/mcp_config.json` | `<workspace>/.agents/mcp_config.json` | `.mcp.json`、`mcp.json`（插件内被忽略） |

- **安装与同步**：通过 `agy plugin install <local-path-or-github-url>` 安装至 `~/.gemini/config/plugins/`，App 与 CLI 会自动同步已安装插件（[Plugins](https://antigravity.google/docs/plugins/)）。
- **扫描深度约束**：标准目录（`skills/`、`rules/`、`agents/`）仅扫描 **1 级深度**；Skill 内部的 `scripts/`、`references/`、`playbooks/`、`examples/`、`resources/`、`assets/` 属于合法捆绑子目录（[Customization discovery](https://antigravity.google/docs/customization-discovery/)、[Agent skills](https://antigravity.google/docs/skills/)）。

---

## 3. 接口定义与配置文件 Schema

### 3.1 插件清单：`.antigravity-plugin/plugin.json`

遵循 Antigravity 插件规范（Schema：`https://antigravity.google/schemas/v1/plugin.schema.json`）（[Build plugins](https://antigravity.google/docs/build-plugins/)）：

```json
{
  "$schema": "https://antigravity.google/schemas/v1/plugin.schema.json",
  "name": "pstack",
  "displayName": "pstack",
  "version": "0.15.49",
  "description": "if you want to go fast, go deep first. pstack helps you write less, but higher quality code. rigorous agent workflows you can parallelize with confidence.",
  "author": {
    "name": "Lauren Tan"
  },
  "homepage": "https://github.com/cursor/plugins/tree/main/pstack",
  "repository": "https://github.com/cursor/plugins",
  "license": "MIT",
  "logo": "assets/logo.png",
  "keywords": [
    "pstack",
    "poteto-mode",
    "workflow",
    "principles",
    "agent-style",
    "subagents",
    "unslop"
  ]
}
```

- **命名空间规则**：以插件形式安装后，Skill 自动获得 `pstack:<skill>` 命名空间（例如 `/pstack:poteto-mode`），自定义代理为 `pstack:poteto-agent`、`pstack:comment-sicko`（[Build plugins](https://antigravity.google/docs/build-plugins/)）。
- **校验命令**：打包后必须通过 `agy plugin validate --strict <plugin-root>`（[Build plugins](https://antigravity.google/docs/build-plugins/)）。

### 3.2 Skill 规范：`skills/<name>/SKILL.md`

Antigravity 遵循 `agentskills.io` 开放标准（[Agent skills](https://antigravity.google/docs/skills/)、[Build plugins](https://antigravity.google/docs/build-plugins/)）：

| Frontmatter 字段 | 约束 | 移植处理 |
| :--- | :--- | :--- |
| `name` | 必填（插件内），1–64 字符小写 kebab-case，须与父目录名一致 | 保持原值 |
| `description` | 必填，1–1,024 字符，用于渐进式披露索引 | 保持原值 |
| `disable-model-invocation` | 可选布尔值，默认 `false`；设为 `true` 时仅允许显式 `/<name>` 调用 | 保持原值（上游 57+ 个 Skill 设为 `true`） |
| `license` / `compatibility` | 可选 | 保持原值或按需补充 |
| `icon` / `color` | Cursor 专属 UI 元数据（见于 [`poteto-mode/SKILL.md`](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/SKILL.md)） | **构建时剥离**，避免严格校验失败 |

### 3.3 自定义代理规范：`agents/<name>.md`

Antigravity 自定义代理 Frontmatter 支持字段：`name`、`description`、`mainAgent`（默认 `true`）、`subagent`（默认 `true`）、`model`（仅接受 `"inherit"`、`"flash_lite"`、`"flash"`、`"pro"`）、`tools`（内置工具白名单）、`commandExecutionPolicy`（`"off"` | `"auto"` | `"eager"` | `"sandbox"`，默认 `"sandbox"`）、`skills`、`inheritMcp`（默认 `true`）、`inheritCustomizations`（默认 `true`）（[Build plugins](https://antigravity.google/docs/build-plugins/)）。

#### `agents/poteto-agent.md` 目标定义

```yaml
---
name: poteto-agent
description: Delegate subagent for code-writing and helper tasks spawned during a /poteto-mode run. Use for delegates, not as the runner for /poteto-mode itself.
mainAgent: false
subagent: true
model: inherit
commandExecutionPolicy: sandbox
inheritMcp: true
inheritCustomizations: true
---
```

*正文改造*：将回退查找路径从 `~/.cursor/plugins/` + `.cursor-plugin/plugin.json` 改为 `~/.gemini/config/plugins/` + `.antigravity-plugin/plugin.json`（及 `<workspace>/.agents/plugins/`）。

#### `agents/comment-sicko.md` 目标定义

```yaml
---
name: comment-sicko
description: A deranged comment-hater that savors deletion and condemns workaround code.
mainAgent: false
subagent: true
model: inherit
tools:
  - read_file
  - list_dir
  - grep_search
  - find_by_name
  - run_command
---
```

*说明*：实际 `tools` 名称以当前 Antigravity 内置只读工具名为准，通过白名单排除写入工具以在底层强制只读（并在正文约束禁止通过终端命令修改代码，仅允许对注释与 `MUST KILL` 目标做审查报告）。

### 3.4 动态规则规范：`~/.gemini/config/rules/pstack-models.md`

Antigravity 模块化规则与 Claude Code 存在**关键反向差异**：Claude Code 要求 `pstack-models.md` 无 Frontmatter（[claude-code.md](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md)），而 Antigravity 会**静默丢弃缺少合法 `trigger` Frontmatter 的模块化规则**（[Rules](https://antigravity.google/docs/rules/)）。

```markdown
---
trigger: always_on
description: Per-role model and reasoning budget mapping for pstack workflows
---
# budget: large
# defaults: 3
feature, refactoring: pro
bug-fix: pro
perf-issue: pro
hillclimb: pro
judgment and prose: pro
arena runners: pro, pro, flash
arena cross-judge pool: pro
swarm workers: flash
interrogate reviewers: pro, flash
```

规则引擎硬性约束（[Rules](https://antigravity.google/docs/rules/)）：
- **必须**使用 `trigger: always_on`（禁止驼峰 `alwaysApply` / `alwaysOn`）。
- **禁止**使用 `trigger: manual`（`agy` CLI 不支持 `@<rule-name>` 手动提及）。
- 若其他规则使用 `trigger: glob`，`globs` 字段**必须**是逗号分隔字符串（例如 `"*.ts, *.tsx"`），不可用 YAML 数组。
- 单文件上限 **24 KB**（展开 `@[label](path)` 引用后计算），全局 + `always_on` 规则聚合上限 **20,000 tokens**（超限会降级为路径指针）。

### 3.5 可选生命周期 Hook 接口：`hooks.json`

`pstack` 上游未自带 Hooks，移植首期无需新增。若后续需要用确定性脚本强化 `poteto-mode` 门禁（例如提交前检查或拦截危险命令），可在 `<plugin-root>/hooks.json` 中配置（双端通用，[Hooks](https://antigravity.google/docs/hooks/)）：
- 支持事件：`SessionStart`、`PreInvocation`、`PostInvocation`、`PreToolUse`（支持工具名正则 `matcher`）、`PostToolUse`（支持 `matcher`）、`Stop`。
- 协议：仅支持 `"type": "command"`（默认超时 30s），`stdin`/`stdout` 使用 camelCase JSON；`PreToolUse` 返回 `decision`（`allow` / `auto_approve` / `deny` / `ask` / `force_ask` / `deny_unless_prior_grant`）；插件内 Hook 命令的 `cwd` 为 `<plugin-root>`，应使用相对路径（如 `./scripts/guard.mjs`）而非 `${PLUGIN_ROOT}`（[Build plugins](https://antigravity.google/docs/build-plugins/)）。
- **容错约束**：Hook 非零退出码默认 **fail open**（记录错误并放行），不可将其作为唯一安全边界（[Build plugins](https://antigravity.google/docs/build-plugins/)）。

---

## 4. 运行时映射规范（`docs/harness/antigravity.md`）

本节直接对标 [`pstack/docs/harness/claude-code.md`](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md) 的六大章节，作为插件内 `docs/harness/antigravity.md` 的完整规格。在 `poteto-mode/SKILL.md` 首部注入指令：“在 Antigravity 环境中，每个会话开始时先读取 `<pstack>/docs/harness/antigravity.md` 并按表映射。”

### 4.1 Tools（工具映射）

| Cursor 原语 | Claude Code（原表） | Antigravity（App + CLI） |
| :--- | :--- | :--- |
| `Task` | `Agent` | `invoke_subagent` |
| `AskQuestion`（含 `allow_multiple`） | `AskUserQuestion`（`-p` 模式无） | 直接在对话中以清晰选项列表用纯文本提问（App 与 CLI 均适用） |
| `todolist` 工具 | `TodoWrite` 或回复内列表 | 调用内置 `/plan` 或在回复/临时文件中维护 Markdown Checklist 并分阶段更新 |
| 调用其他 pstack skill（`/name` 或 "the **name** skill"） | `Read <pstack>/skills/<name>/SKILL.md`；告知用户时写 `/pstack:<name>` | 直接读取 `<pstack>/skills/<name>/SKILL.md` 并执行；告知用户手动触发时写 `/pstack:<name>` |
| `Grep`, `Glob` | `Bash` + `rg` | 使用内置文件/代码搜索工具，或通过终端执行 `rg` / `find` |

### 4.2 Subagent Fields（子代理参数映射）

| Cursor 字段 | Claude Code（原表） | Antigravity（App + CLI） |
| :--- | :--- | :--- |
| `subagent_type: generalPurpose` | `subagent_type: "general-purpose"` | 省略自定义代理名，使用默认内置子代理 |
| `poteto-agent`, `comment-sicko` | `pstack:poteto-agent`, `pstack:comment-sicko` | `pstack:poteto-agent`、`pstack:comment-sicko`（插件安装形态） |
| `poteto-agent.md` 中的 `model:` | 每次调用 `Agent` 时传 `model`+`effort` 覆盖 | 已静态改写为 `model: inherit`（或 `pro`），无需每次覆盖；严禁向接口透传 Cursor 模型 Slug |
| `readonly: true` | `subagent_type: "Explore"` + 禁写提示 + `git status` | 无 `readonly` 参数；使用只读自定义代理（配置 `tools` 白名单），或在 brief 中声明“禁止修改文件”并在结束后核查 `git status` |
| `readonly: false` | `general-purpose`（保留 MCP） | 保持默认（`inheritMcp: true`） |
| `environment: "cloud"` | `isolation: "worktree"` | **无内置参数**：派发前先在本地执行 `git worktree add`，并将绝对路径写入 brief |
| `environment: "local"` | 省略 | 省略 |
| `cloud_base_branch: <b>` | 指示 worker 检出 `<b>` | 创建 worktree 时直接基于 `<b>` 检出，并在 brief 中注明 |
| `run_in_background: true` | 省略（默认后台） | 省略（`invoke_subagent` 默认后台异步运行并在完成后通知） |
| `resume` | 新起 Agent 并贴入前序结果 | 新起子代理并在 brief 中贴入前序结果（或通过会话消息继续已有子代理） |
| `file_attachments` | brief 中列出路径 | brief 中直接列出文件绝对/相对路径 |

### 4.3 Models（模型映射）

| Cursor 模型写法 | Claude Code（原表） | Antigravity（App + CLI） |
| :--- | :--- | :--- |
| `claude-<family>-<version>-<effort>[-fast]`（如 `claude-opus-5-5-xhigh-fast`） | 拆分为 `model` + `effort`，去 `-fast` | 映射到 Antigravity 原生档位：`xhigh` → `pro`；`high` / `medium` → `pro` 或 `flash`；`low` → `flash_lite`（[Build plugins](https://antigravity.google/docs/build-plugins/)） |
| `gemini-4-neon-*` 或其他非 Claude Slug | 省略 `model`（用会话模型） | 对应映射为 `pro` / `flash` / `inherit` |
| `auto` 或 `inherit-parent` | 省略 `model` | 映射为 `"inherit"` |
| `~/.cursor/rules/pstack-models.mdc` | `~/.claude/rules/pstack-models.md` | `~/.gemini/config/rules/pstack-models.md`（带 `trigger: always_on`） |
| 跨厂商评审席（`/arena`、`/interrogate`、`/show-me-your-work`） | Opus + Fable + 会话模型 | 原生子代理仅限 Gemini 档位；默认降级为 `pro` + `flash` 搭配不同评审视角提示词，若需真跨厂商则通过外部 CLI/MCP 桥接 |

### 4.4 `setup-pstack`（配置向导映射）

- **Detect**：直接列出 Antigravity 可用模型档位 `pro`、`flash`、`flash_lite`、`inherit`（不依赖枚举外部 `Task` Schema）。
- **Defaults**：按预算档位（`large` / `medium` / `small`）将角色默认映射到 `pro`、`flash`、`inherit`（保留预算档位以控制 `arena`/`swarm` 的总体 Token 消耗，[01-setup.md](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/01-setup.md)）。
- **Write**：全量覆写 `~/.gemini/config/rules/pstack-models.md`，**必须**写入包含 `trigger: always_on` 的 YAML Frontmatter，不要把角色映射表写入 `AGENTS.md`。

### 4.5 Paths（路径映射）

| Cursor 路径 | Claude Code（原表） | Antigravity（App + CLI） |
| :--- | :--- | :--- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.claude/skills/`, `~/.claude/skills/` | `.agents/skills/`, `~/.gemini/config/skills/` |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `~/.claude/plugins/`, `.claude-plugin/plugin.json` | `~/.gemini/config/plugins/`, `.antigravity-plugin/plugin.json` |
| `.cursor/rules/*.mdc` | `CLAUDE.md` / `AGENTS.md` | `.agents/rules/*.md` 或 `~/.gemini/config/rules/*.md`（需 `trigger`）；`AGENTS.md` / `GEMINI.md` 作无 Frontmatter 规则 |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | 读本地 `<pstack>/<path>` | 同左，直接读插件本地副本，不联网拉取；仅向用户展示链接时给 URL |
| `~/.cursor/projects/<slug>/agent-transcripts/<uuid>/<uuid>.jsonl` | `~/.claude/projects/<slug>/<session>.jsonl` | **双路径扫描**（[Hooks](https://antigravity.google/docs/hooks/)）：App 为 `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl`；CLI 为 `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` |

### 4.6 Cursor-Only Features（独占功能降级策略）

当步骤需要 Cursor 独占能力时，在回复中输出单行 `Skipped in Antigravity: <step>. <reason>.`，随后继续下一步，不中断、不反问、不重试。

| Cursor 独占能力 | 涉及模块 | Antigravity 处理策略 |
| :--- | :--- | :--- |
| **Cursor Automations**（`benny`、`/make-bot-ui`、`update_state`、`api2.cursor.sh/automations`、`SendToUser`） | `automations/benny/`、`skills/make-bot-ui/` | 剔除/跳过；如需外部事件触发，改由 GitHub Actions / Slack Webhook 调用 `agy -p --output-format json`（[CLI commands](https://antigravity.google/docs/cli/reference/)） |
| **`/loop 1h` 定时巡检** | `autopilot-full.md`、`shipping.md` | 替换为 CLI 的 `/schedule` 或 App 的 `/automation`（[CLI commands](https://antigravity.google/docs/cli/reference/)、[Customization discovery](https://antigravity.google/docs/customization-discovery/)） |
| **Bugbot 专项分诊** | `babysit.md`、`references/bugbot-triage.md` | 按普通 GitHub PR Review Threads 用 `gh api` 逐条处理；PR 无 Bugbot 检查/评论时跳过配置与等待步骤 |
| **Cursor Cloud Agents** | `swarm`、`autopilot-full.md`、`shipping.md` | `environment: "cloud"` 映射为本地 `git worktree`；跳过云端控制台状态或专属远程机器步骤 |
| **`cursor-team-kit` 伴生插件**（`/deslop`、`control-cli`、`control-ui`） | `poteto-mode`、`shipping.md`（[README.md](https://github.com/cursor/plugins/blob/main/pstack/README.md)） | `control-ui` 替换为 Antigravity 内置 `/browser` 或 Playwright/CDP 验证 Skill；`/deslop` 单独内联移植或跳过 |
| **内置 PR 工具** | `opening-a-pr.md`、`babysit.md`、`shipping.md` | 直接使用 `gh` CLI（不算跳过，不输出 `Skipped` 行）；Cursor 内部 `origin` CLI 仅作可选回退 |

---

## 5. 必须静态改造的文件清单

除运行时查表外，以下涉及**持久化路径写入、Schema 校验或宿主机脚本**的文件必须在构建阶段或源码中直接修改：

| 文件路径 | 必须修改的具体内容 |
| :--- | :--- |
| `.antigravity-plugin/plugin.json`（新增） | 按 Antigravity v1 Schema 声明插件元数据，并从输出树中移除根 `plugin.json` 与 `.cursor-plugin/` |
| `docs/harness/antigravity.md`（新增） | 写入第 4 节完整的六张映射表与降级规则 |
| `agents/poteto-agent.md` | 重写 Frontmatter（`model: inherit`、`mainAgent: false`、`subagent: true`，删 `is_background`）；更新回退查找路径至 `~/.gemini/config/plugins/` |
| `agents/comment-sicko.md` | 重写 Frontmatter（`model: inherit`、`mainAgent: false`、`subagent: true` + 只读 `tools` 白名单） |
| `skills/poteto-mode/SKILL.md` | 剥离 Frontmatter 中的 `icon`/`color`；首部添加 `docs/harness/antigravity.md` 引导；调整 `cursor-team-kit` 引用 |
| `skills/setup-pstack/SKILL.md` | 目标路径改为 `~/.gemini/config/rules/pstack-models.md`；写入必须包含 `trigger: always_on` Frontmatter；模型检测改为 Antigravity 四档 |
| `skills/create-verification-skill/SKILL.md`、`maintain-verification-skill/SKILL.md` | 脚手架输出目录从 `.cursor/skills/verify-<app>/` 改为 `<workspace>/.agents/skills/verify-<app>/`；提示 CLI 用户执行 `/skills reload` |
| `skills/automate-me/SKILL.md` | 移除对 Cursor `/create-skill` 的调用，改为直接写入 `<workspace>/.agents/skills/` 或 `~/.gemini/config/skills/` |
| `skills/recall/SKILL.md`、`reflect/SKILL.md`、`show-me-your-work/SKILL.md` | 将会话日志扫描路径改为同时检索 `~/.gemini/antigravity/brain/` 与 `~/.gemini/antigravity-cli/brain/` 下的 `transcript.jsonl` |
| `skills/poteto-mode/playbooks/worktree-cleanup.md`、`scripts/worktree-audit.sh` | 移除或按条件跳过 `~/Library/Application Support/Cursor` 缓存与 Cursor 置顶会话检查 |
| `skills/poteto-mode/scripts/watch-pr/` | 保持 `gh` 为默认 Forge（上游存在已知 issue：[#1364](https://github.com/cursor/plugins/issues/1364) 旧运行失败触发误退出、[#1240](https://github.com/cursor/plugins/issues/1240) draft 门禁误报，移植时建议一并关注或修补） |

---

## 6. App 与 CLI 双端差异及关键约束

在设计与测试阶段必须显式覆盖以下 5 项双端行为差异：

1. **Skill 热重载差异**：Antigravity App 在每轮对话前自动重读规则与 Skill；`agy` CLI 需要执行 `/skills reload`（或开启新会话）才能刷新 `/skills` 列表与斜杠补全（[Customization discovery](https://antigravity.google/docs/customization-discovery/)）。所有会动态生成 Skill 的工作流（如 `/create-verification-skill`、`/automate-me`）必须在结束提示中提醒 CLI 用户运行 `/skills reload`。
2. **手动规则 `@` 提及不可用**：App 支持通过 `@<rule-name>` 触发 `trigger: manual` 规则，但 `agy` CLI 不支持（[Rules](https://antigravity.google/docs/rules/)）。本移植方案严禁产出 `trigger: manual` 规则。
3. **终端沙盒默认策略不同**：App 在 `Default` / `Auto` 预设下默认开启终端沙盒，而 `agy` CLI 默认关闭（`enableTerminalSandbox: false`，仅在 `auto` 模式或 `--sandbox` 下开启）（[Feature overview](https://antigravity.google/docs/features/)、[Settings](https://antigravity.google/docs/settings/)）。执行 `worktree-cleanup`、`shipping` 等涉及删除或 `git push --force-with-lease` 的操作时需保持人工确认或显式安全检查。
4. **工作流与扩展能力差异**：App 独有 `/automation`、`/migrate-workflows` 与 MCP Apps（`ui://` 交互式 iframe，v2.34.0+）；CLI 独有 `/schedule`、`/agents`、`/usage`、`/effort` 与 `-p --output-format json` 无头模式，且 MCP Apps 在 CLI 下退化为纯文本工具输出（[CLI commands](https://antigravity.google/docs/cli/reference/)、[MCP Apps](https://antigravity.google/docs/mcp-apps/)）。
5. **外部运行时依赖（与宿主无关）**：移植后仍需宿主机具备相应 CLI：`git`、`gh`（PR 流）、`bun` / `node` / `deno`（`watch-pr`、`statechart`）、`mise` + `java` + `lean`/`lake`（`statechart` 形式化验证）、`rg`（日志与代码检索）（[statechart SKILL.md](https://github.com/cursor/plugins/blob/main/pstack/skills/statechart/SKILL.md)、[package.json](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/scripts/package.json)）。

---

## 7. 实施与双端验收清单

1. **构建生成器**：编写转换脚本（或扩展 `generate-pstack-harness-trees.mjs`），从 `pstack/` 生成 `harness/pstack/antigravity/`，自动完成第 5 节的静态替换、Frontmatter 清洗与 Cursor 独占目录裁剪。
2. **静态合规校验**：
   - 运行 `agy plugin validate --strict harness/pstack/antigravity`，确认 0 Error。
   - 全局 `rg` 扫描输出目录，确认无残留的 `~/.cursor/`、`.cursor/skills/`、`.cursor-plugin/`、`claude-opus-`、`alwaysApply:` 未被 `docs/harness/antigravity.md` 覆盖或未改造的硬编码写入路径。
3. **共享安装**：执行 `agy plugin install ./harness/pstack/antigravity`，确认产物写入 `~/.gemini/config/plugins/pstack/`。
4. **CLI（`agy`）端冒烟测试**：
   - 运行 `/skills` 与 `/agents`，确认 `pstack:poteto-mode`、`pstack:poteto-agent`、`pstack:comment-sicko` 均可见。
   - 执行 `/pstack:setup-pstack`，验证 `~/.gemini/config/rules/pstack-models.md` 生成正确且含 `trigger: always_on`。
   - 执行 `/pstack:no-comments`（触发 `comment-sicko`）与 `/pstack:recall`（验证能读取 `~/.gemini/antigravity-cli/brain/` 日志）。
5. **App（桌面端）冒烟测试**：
   - 打开 `Customizations` 确认 `pstack` 插件已自动同步。
   - 触发 `/pstack:poteto-mode`，验证规则加载、子代理派发（`poteto-agent`）与 `/pstack:recall` 读取 `~/.gemini/antigravity/brain/` 日志均正常。
