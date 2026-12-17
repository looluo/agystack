# pstack in Google Antigravity (App & CLI)

pstack skills use Cursor names. In Google Antigravity (both Antigravity App and `agy` CLI), read this file via `read_file` (in parallel with the target playbook; skip on standard runs when the quick map in `pstack-models.md` already covers your steps) once per session, then map each Cursor name in a skill with the tables below. Never read `<pstack>` markdown files via `run_command` (`Get-Content`/`cat`). `<pstack>` means the installed plugin directory holding `skills/`, `agents/`, and `docs/` (globally `~/.gemini/config/plugins/pstack/` on macOS/Linux or `%USERPROFILE%\.gemini\config\plugins\pstack\` on Windows, or `<workspace>/.agents/plugins/pstack/`). If a Cursor field has no row, drop it and say so. Never pass a field or value that an Antigravity tool schema rejects.

## Tools

| Cursor | Antigravity (App + CLI) |
| --- | --- |
| `Task` | `invoke_subagent` |
| `AskQuestion` (including `allow_multiple`) | `ask_question` (map `allow_multiple` to `is_multi_select`). In headless CLI `-p` mode or if `ask_question` is unavailable, ask in plain text with a numbered option list. |
| Open a todolist, or copy steps into the todolist tool | `update_steps` (and `update_focus` for current phase status). When a list exceeds 12 items or `update_steps` is unavailable, keep a Markdown checklist in your reply or a scratch file and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | Read `<pstack>/skills/<name>/SKILL.md` directly via parallel `read_file` (never `run_command` `Get-Content`/`cat`) and follow it. When telling the user to invoke a skill themselves, write `/pstack:<name>`. |
| `Grep`, `Glob` | Use the session's built-in or fast MCP search tools (`agy-fast` / `agy-fff`) if present; otherwise run `rg` / `git ls-files` (or PowerShell `Get-ChildItem` / `Select-String` on Windows) via `run_command`. |
| `/loop <interval>` recurring patrol | Use the native `schedule` tool (`CronExpression` / `DurationSeconds`), CLI `/schedule`, or App `/automation`. |
| Built-in `create-skill` | Author `SKILL.md` directly under `<workspace>/.agents/skills/<name>/SKILL.md` (or `~/.gemini/config/skills/<name>/SKILL.md`, 1-level depth under `skills/`, with `name` matching the folder name). Remind `agy` CLI users to run `/skills reload`. |

## Subagent fields

| Cursor | Antigravity (App + CLI) |
| --- | --- |
| `subagent_type: generalPurpose` | Use the built-in `self` subagent (or `research` for read-only codebase/web exploration). |
| `poteto-agent`, `comment-sicko` | `poteto-agent`, `comment-sicko` (exact `TypeName` listed in the session `<subagents>` catalog; use `pstack:` prefix only if a surface namespaces agent names). `poteto-agent` explicitly declares `read_file`, `edit_file`, `write_file`, `run_command`, `search_web`, and `send_message` with `inheritMcp: true`. `comment-sicko` sets `inheritMcp: false` for strict read-only safety and omits frontmatter `model:` so caller `Model: "flash"` (or `swarm workers` tier) takes effect. |
| The `model:` line in `poteto-agent`'s file | Omitted from both `agents/poteto-agent.md` and `agents/comment-sicko.md` in this port, because frontmatter `model:` pins a custom subagent and overrides `invoke_subagent`'s `Model` parameter. Pass `Model` on `invoke_subagent` using Antigravity's native values (`"inherit"`, `"pro"`, `"flash"`, `"flash_lite"`), mapped via the Models table; omitting `Model` defaults to `"inherit"`. Never pass a Cursor slug (`claude-*`, `grok-*`, `gpt-*`, `gemini-4-*`). |
| `readonly: true` | No `readonly` parameter. Use `research` or a read-only custom agent (`pstack:comment-sicko`, which restricts `tools` to read-only built-ins), or state "do not modify files" in the brief and verify `git status` afterward. |
| `readonly: false` | Default (`inheritMcp: true` on `pstack:poteto-agent` and `self`). |
| `environment: "cloud"` | Pass `Workspace: "share"` (worktree-like shared git repo) or `Workspace: "branch"` (isolated clone) on `invoke_subagent` when branching off `HEAD`. **Whenever spawning `>=2` concurrent code-writing `poteto-agent` subagents in the same turn, always pass `Workspace: "share"`** even if the playbook does not mention `cloud`, to avoid shared-worktree races. When an explicit `cloud_base_branch` or manual worktree path is required (e.g. for `worktree-audit`), create a local worktree with `git worktree add <path> <base>` before spawning and pass its absolute path in the brief. |
| `environment: "local"` | Omit `Workspace` (defaults to `"inherit"`) only for a single active writer or read-only delegates. |
| `cloud_base_branch: <b>` | Create a local worktree from `<b>` (`git worktree add <path> <b>`) before spawning, or instruct the `Workspace: "share"` worker to check out `<b>` first, and state the exact branch/path in the brief. |
| `run_in_background: true` | Omit. `invoke_subagent` runs asynchronously in the background by default and wakes you when the subagent reports back. |
| `resume` | Send a follow-up to the existing subagent via `send_message` using its `conversationId` if it is still alive; otherwise spawn a fresh subagent and paste the earlier result into its brief. |
| `file_attachments` | List the absolute or workspace-relative file paths in the brief. |

## Models

Antigravity subagents accept only four native `Model` values: `"inherit"`, `"pro"`, `"flash"`, and `"flash_lite"`.

| Cursor | Antigravity (App + CLI) |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh-fast` or `claude-fable-5-2-high` | Map by effort tier: `xhigh` or `high` -> `"pro"`; `medium` -> `"flash"` (or `"pro"` for critical code/judgment); `low` -> `"flash_lite"`. Drop `-fast`. Never pass the Cursor slug. When the parent session already runs that family (such as a Claude parent for a `claude-*` slug), prefer `"inherit"`. |
| `grok-*`, `gpt-*`, or `gemini-*` (e.g. `gemini-4-neon-xhigh`) | Map to `"pro"` (`xhigh`/`high`), `"flash"` (`medium`), `"flash_lite"` (`low`), or `"inherit"`. |
| `auto` or `inherit-parent` | `"inherit"` (or omit `Model`). |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | `~/.gemini/config/rules/pstack-models.md` (`%USERPROFILE%\.gemini\config\rules\pstack-models.md` on Windows) with YAML frontmatter `trigger: always_on`. Antigravity loads `always_on` rules into every new session. If not in context, read the file. If the file or role line is missing, map the skill's default slug using the rows above. |
| Cross-vendor panels (`/pstack:arena`, `/pstack:interrogate`, `/pstack:show-me-your-work`) | Native subagents accept only `pro`, `flash`, `flash_lite`, and `inherit`. `"inherit"` runs the parent session's model, which may be non-Gemini (such as Claude), so it is the only native cross-vendor seat. Seat panels as `inherit` + `pro` + `flash` for diversity, each with a distinct adversarial review lens. When the parent is itself Gemini, the panel diversifies by tier and lens only. |
| `comment-sicko` (`/pstack:no-comments`) and screenshot inspection (`research`) | Use the `swarm workers` tier (`"flash"` by default) rather than `"pro"` or `"inherit"`. |

## setup-pstack

Antigravity discovers global modular rules in `~/.gemini/config/rules/*.md` (`%USERPROFILE%\.gemini\config\rules\*.md` on Windows) for both App and CLI, and **silently drops** rule files missing a valid `trigger` frontmatter key. Follow `skills/setup-pstack/SKILL.md` with these rules:

- **Detect:** Available subagent model values are `pro`, `flash`, `flash_lite`, and `inherit`.
- **Defaults:** Map budget levels (`large`, `medium`, `small`) across `pro`, `flash`, `flash_lite`, and `inherit`. `large` runs code and judgment roles on `inherit` (the parent model) and seats panels as `inherit` + `pro` + `flash`.
- **Write:** Overwrite `~/.gemini/config/rules/pstack-models.md` with YAML frontmatter containing `trigger: always_on` (never `alwaysApply: true` and never `trigger: manual`, because `agy` CLI does not support `@<rule>` manual mentions). Never write role lines into `AGENTS.md` or `GEMINI.md`.

## Paths

All paths below work across macOS, Linux, and Windows (`~` expands to `$HOME` on Unix and `%USERPROFILE%` on Windows).

| Cursor | Antigravity (App + CLI) |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `<workspace>/.agents/skills/`, `~/.gemini/config/skills/` (1-level depth under `skills/`). After creating or editing a skill, remind `agy` CLI users to run `/skills reload`; App reloads automatically next turn. |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `~/.gemini/config/plugins/` (or `<workspace>/.agents/plugins/`), `.antigravity-plugin/plugin.json` (or `plugin.json`). |
| `.cursor/rules/*.mdc`, always-applied rules | `<workspace>/.agents/rules/*.md` or `~/.gemini/config/rules/*.md` (must include `trigger: always_on`, `model_decision`, or `glob` with comma-separated `globs` string; never `trigger: manual`). Standalone `AGENTS.md` / `GEMINI.md` require no frontmatter. |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | Read the local copy at `<pstack>/<path>` when it exists; never fetch it over the network. Give the user the GitHub URL only when they need an external link. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | Scan both Antigravity surfaces: App `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl` and CLI `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (Windows: `%USERPROFILE%\.gemini\...`). Antigravity keys transcripts by `<conversationId>`, not workspace slug, so filter candidate transcripts by the active workspace path before reading deeply. Never cross into unrelated projects unless the user asks. |

## Cursor-only features

Antigravity has no Cursor Automations (`api2.cursor.sh/automations`, `SendToUser`, `benny`, `/make-bot-ui`), Cursor Bugbot, Cursor Cloud Agents, or `cursor-team-kit` (`/deslop`, `control-ui`, `control-cli`). When a step needs one, output a single line:

`Skipped in Antigravity: <step>. <reason>.`

Then proceed directly to the next step without stopping, asking, or retrying. When a later step depends on an artifact from the skipped step (such as a URL or key), leave a clear placeholder and name it in that line.

| Cursor | Antigravity (App + CLI) |
| --- | --- |
| Cursor Automations: routines, `update_state`, `api2.cursor.sh/automations` webhooks, `SendToUser`, `benny`, `/make-bot-ui` | Skip with the `Skipped in Antigravity:` line. For external event-driven runs, trigger `agy -p --output-format json` from GitHub Actions or a webhook runner. |
| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads; triage them with `gh api`. Skip steps that start, wait for, or configure Bugbot when the PR has no Bugbot check or comment. |
| Cursor Cloud Agents | Map `environment: "cloud"` to `invoke_subagent` `Workspace: "share"` or a local `git worktree`. Skip steps requiring a Cursor cloud dashboard or remote Cursor VM. |
| `cursor-team-kit` (`/deslop`, `control-ui`, `control-cli`) | Omit `/deslop` silently (emit no `Skipped` line; use `/pstack:unslop` for prose and `/pstack:no-comments` before review). For `control-ui`, use Antigravity's built-in `/browser` subagent or a project `verify-*` / Playwright/CDP skill. For `control-cli`, drive the CLI directly via `run_command` or a project `verify-*` skill. |
| Built-in PR tool | Use `gh` CLI (e.g., `gh pr create`, `gh pr view`, `gh api`). That is not a skip, so emit no `Skipped` line. |

## Context & delegation hygiene

- **Investigation & bug-fix delegation:** Delegate multi-file codebase tracing or large read-only exploration to a `research` subagent to keep the main thread lean. Once runtime evidence proves the root cause in `bug-fix.md`, delegate non-trivial or multi-file edits to `poteto-agent` rather than implementing them in the main thread (preserving review separation and a lean coordinator context).
- **Independent read-only review before PR:** For non-trivial or multi-file changes, run one independent read-only code review via a fresh `research` subagent (distinct from the implementer and in addition to `comment-sicko`, which only audits comments) covering edge cases, state resets, error paths, and test gaps before opening a PR.
- **Built-deliverable & skipped-check gate:** When producing a local package, archive, installer, or binary for user confirmation, launch and smoke-test the built artifact itself on at least one changed critical path—source-level tests alone do not prove the deliverable works. Never count a verification or template/lint script that exited 0 with `SKIP` (e.g., missing optional dependency) as verified; either resolve and rerun it or flag the gap explicitly alongside the compensating real-surface check.
- **Visual / screenshot offloading:** Never `read_file` batches of `.png`/`.jpg`/`.webp` verification screenshots into a long main thread; spawn `research` with `Model: "flash"` and return text-only findings. For `>4` screenshots, stitch them into `<=3` contact sheets before inspection so visual verification stays fast.
- **Leaf principle handoff:** In every `poteto-agent` kickoff brief, list the absolute paths of the 1–3 most relevant `<pstack>/skills/principle-*/SKILL.md` files so the delegate reads them in full on turn 1 alongside `worker.md` and `poteto-mode/SKILL.md`.
- **Comparative eval / benchmark isolation:** When benchmarking or comparing variants across stacks or sessions, give each arm an isolated local bare remote or stripped `origin` refs so a later session cannot see an earlier session's pushed commits via `git branch -a` or `git log origin/...`.
- **Same-session playbook switching:** When a follow-up turn in an active `/pstack:poteto-mode` session switches to a new action with its own playbook (such as `shipping.md` or `worktree-cleanup.md`), read that playbook first and follow its gates instead of running ad-hoc shell commands.
- **Main-thread context budget:** Keep the main thread under ~150k–200k tokens. When switching sub-tasks or nearing ~200k, run `/compact` or start a fresh session; after `/compact`, re-read only `poteto-mode/SKILL.md` and the active playbook if needed.

## App vs CLI notes

- **Skill hot reload:** Antigravity App re-reads skills before every turn; `agy` CLI requires `/skills reload` (or a new session) after creating/editing skills.
- **Terminal sandbox:** Antigravity App enables the terminal sandbox by default (`Default` / `Auto`), whereas `agy` CLI defaults to `enableTerminalSandbox: false`. Always pause for human confirmation before irreversible operations (`git push --force-with-lease`, destructive `worktree-cleanup`, deploys, data deletion).
- **MCP Apps:** Interactive `ui://` views render in Antigravity App and fall back to plain text in `agy` CLI.
