---
name: setup-pstack
description: Configure which models pstack uses per role and at what reasoning budget. Detects Antigravity model tiers and writes an always-on rule that overrides the skill defaults. Use for /pstack:setup-pstack, /setup-pstack, "configure pstack models", "pstack budget", or changing pstack's model choices.
---

# Setup pstack

In Antigravity, read [the Antigravity adapter](../../docs/harness/antigravity.md) via `read_file` once per session (in parallel with the target playbook; skip if the quick map in `pstack-models.md` already covers the task) before you follow this skill. It maps the Cursor names in pstack skills to Antigravity.

Write `~/.gemini/config/rules/pstack-models.md` (`%USERPROFILE%\.gemini\config\rules\pstack-models.md` on Windows), an `always_on` Antigravity rule that sets pstack's subagent model tier per role across both Antigravity App and `agy` CLI.

## Steps

### 1. Detect available model tiers

Antigravity subagents (`invoke_subagent` `Model` parameter; custom `agents/*.md` files omit frontmatter `model:` so caller routing takes effect) accept four native values:

- `pro` — highest capability / deepest reasoning tier
- `flash` — fast, balanced tier
- `flash_lite` — lightest, cheapest tier for trivial or high-volume tasks
- `inherit` — runs the role on the parent session's active model, which may be a non-Gemini model (such as Claude); it is the only way to seat a cross-vendor reviewer

Never write Cursor model slugs (`claude-*`, `grok-*`, `gpt-*`, `gemini-4-*`) into `pstack-models.md`.

### 2. Load current state

The default role-to-model mapping is the rule shape shown in step 5 below. If `~/.gemini/config/rules/pstack-models.md` already exists, read it and treat its `# budget` line and its role values as the current choices. Otherwise start from the `large` defaults in step 5. Drop any retired role name not listed in step 5 (such as `hardest tasks`, `architect runners`, `reflect tooling`, or `why investigators`).

If an existing rule still contains legacy Cursor slugs (such as `claude-*`, `grok-*`, `gpt-*`, `gemini-4-*`) or legacy aliases (`inherit-parent`, `auto`), migrate them using the Models table in `docs/harness/antigravity.md` (`xhigh`/`high` -> `pro`, `medium` -> `flash`, `low` -> `flash_lite`, `inherit-parent`/`auto` -> `inherit`) and tell the user which entries you migrated.

### 3. Budget, map, and confirm

**(a) Ask for a budget.** Use `ask_question` (or a numbered plain-text list in headless `-p` mode). Offer these three options with these exact labels, and name the current budget when the rule records one. With no existing rule, note that `large` matches the default configuration:

- `large — maximum rigor (parent model for code/judgment, inherit + pro + flash panels)`
- `medium — balanced (pro for hard code/judgment, inherit + flash panels)`
- `small — lean budget (flash-first, flash_lite for routine workers)`

**(b) Apply it.** Map each role according to the selected budget (preserving explicit `inherit` overrides on a re-run unless the user changes them):

| Role | `large` | `medium` | `small` |
| --- | --- | --- | --- |
| `feature, refactoring` | `inherit` | `pro` | `flash` |
| `bug-fix` | `inherit` | `pro` | `flash` |
| `perf-issue` | `inherit` | `pro` | `flash` |
| `hillclimb` | `inherit` | `pro` | `flash` |
| `judgment and prose` | `inherit` | `pro` | `flash` |
| `arena runners` | `inherit, pro, flash` | `inherit, flash` | `flash, flash` |
| `arena cross-judge pool` | `pro` | `pro` | `flash` |
| `swarm workers` | `flash` | `flash` | `flash_lite` |
| `interrogate reviewers` | `inherit, pro` | `inherit, flash` | `flash, flash_lite` |

**(c) Show the roles and confirm.** Show every role with its mapped tier (and list any retired lines dropped or legacy slugs migrated in step 2). Ask via `ask_question` whether to accept as-is or adjust specific roles using `pro`, `flash`, `flash_lite`, or `inherit`. For panel roles (`arena runners`, `interrogate reviewers`), the value is a comma-separated list whose length sets the subagent fan-out count. `arena cross-judge pool` sets the preferred judge tier. `swarm workers` is the default tier for fan-out workers unless a race assigns another model per arm.

### 4. Validate

Every value written must be one of `pro`, `flash`, `flash_lite`, or `inherit`. If any entry is invalid, stop and ask again.

### 5. Write the rule

Create the `~/.gemini/config/rules/` directory if needed and overwrite `~/.gemini/config/rules/pstack-models.md` (`%USERPROFILE%\.gemini\config\rules\pstack-models.md` on Windows) completely so re-runs stay idempotent.

**Mandatory Antigravity rule constraints:**
- Must include YAML frontmatter with `trigger: always_on` (Antigravity silently drops modular rules without a valid `trigger`).
- Never use `alwaysApply: true` or `trigger: manual` (`agy` CLI does not support `@<rule>` manual mentions).
- Never put role lines into `AGENTS.md` or `GEMINI.md`.

Shape:

```markdown
---
trigger: always_on
description: Per-role model and reasoning budget mapping for pstack workflows
---
# Antigravity quick map (read docs/harness/antigravity.md only for edge cases or Cursor-only steps):
# Tools: Task->invoke_subagent | AskQuestion->ask_question | todolist->update_steps/update_focus | /loop->schedule
# Reads: always read <pstack>/**/*.md via parallel read_file (never run_command Get-Content/cat)
# Subagents: poteto-agent/comment-sicko; omit run_in_background; >=2 concurrent writers -> Workspace: "share"
# Models: only inherit | pro | flash | flash_lite (never Cursor slugs); comment-sicko & screenshot research -> flash
# Hygiene: delegate multi-file tracing to research and bug-fix edits to poteto-agent; offload PNG checks to research(flash); list 1-3 principle-* paths in kickoffs
# Gates: follow-up shifts action -> open its playbook (e.g. worktree-cleanup/shipping); non-trivial PR -> 1 read-only research review beyond comment-sicko; local pkg -> smoke-test built artifact; never pass SKIPped checks silently
#
# pstack model configuration for Google Antigravity. One line per role. Delete a line to fall back to the skill default.
# Valid tiers: pro, flash, flash_lite, inherit.
# defaults: 3
# budget: large
feature, refactoring: inherit
bug-fix: inherit
perf-issue: inherit
hillclimb: inherit
judgment and prose: inherit
arena runners: inherit, pro, flash
arena cross-judge pool: pro
swarm workers: flash
interrogate reviewers: inherit, pro
```

### 6. Confirm

Tell the user the exact path written (`~/.gemini/config/rules/pstack-models.md` / Windows equivalent) and note that Antigravity App picks it up on the next turn while `agy` CLI applies it to new sessions (or after restarting the session). Re-running `/pstack:setup-pstack` updates it.

### 7. Offer a verification skill (optional)

Check whether the project has a scripted way to drive the real app for proof (a `<workspace>/.agents/skills/verify-*` skill or an existing harness). If not, offer once: "Want a project-local verification skill so agents can drive the app the way a user does and prove changes work? I can generate one with `/pstack:create-verification-skill`." On yes, follow `../create-verification-skill/SKILL.md`. On no, move on without pushing.

### 8. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill (a project skill that runs a model checker, proof assistant, or verifier against the code). If not, offer once: "Want a formal verification skill so agents can prove a key property of your code holds in every case in scope, not only the cases tests reach? I can generate one with `/pstack:create-formal-verification-skill`." On yes, follow `../create-formal-verification-skill/SKILL.md`. On no, move on without pushing.
