# pstack for Google Antigravity (`agystack`)

Google Antigravity (App & `agy` CLI) port of [`cursor/plugins/pstack`](https://github.com/cursor/plugins/tree/main/pstack) `v{{VERSION}}` (upstream commit `{{COMMIT}}`), originally authored by [Lauren Tan (`poteto`)](https://x.com/poteto).

> *if you want to go fast, go deep first. pstack helps you write less, but higher quality code. rigorous agent workflows you can parallelize with confidence.*

This repository is a standalone Antigravity plugin (`name: "pstack"`, namespace `/pstack:*`) designed for **one install, shared across Antigravity App and `agy` CLI**, using a minimal-invasive build pipeline + runtime adapter ([`docs/harness/antigravity.md`](./docs/harness/antigravity.md)) so tracking upstream `pstack` releases stays low-friction.

## Install

### Antigravity CLI (`agy`) — Recommended

```bash
agy plugin install https://github.com/looluo/agystack
```

Or from a local clone:

```bash
git clone https://github.com/looluo/agystack
cd agystack
agy plugin validate --strict .
agy plugin install .
```

### Local install without `agy` CLI (Windows / macOS / Linux)

```bash
node scripts/install-local.mjs
```

This installs the clean plugin payload into `~/.gemini/config/plugins/pstack/` (`%USERPROFILE%\.gemini\config\plugins\pstack\` on Windows), which is automatically discovered by both **Antigravity App** and **`agy` CLI**.

## Get started

1. Run **`/pstack:setup-pstack`** to choose your reasoning budget (`large` / `medium` / `small`) and write `~/.gemini/config/rules/pstack-models.md` (with `trigger: always_on`).
2. Start rigorous work with **`/pstack:poteto-mode`** followed by your goal and verification bar.
3. Stuck or unsure which skill fits? Run **`/pstack:poteto-help`**.

New to pstack? Read the local [pstack guide](./docs/guide/README.md) and the [Antigravity runtime adapter](./docs/harness/antigravity.md).

## What's adapted for Antigravity

- **Native plugin manifest**: [`.antigravity-plugin/plugin.json`](./.antigravity-plugin/plugin.json) conforms to `https://antigravity.google/schemas/v1/plugin.json` (Cursor's root `plugin.json` and `.cursor-plugin/` are removed).
- **Native custom subagents**:
  - `pstack:poteto-agent` ([`agents/poteto-agent.md`](./agents/poteto-agent.md)): `mainAgent: false`, `subagent: true`, `commandExecutionPolicy: sandbox`, omitting frontmatter `model:` so `invoke_subagent` `Model` routing works per role, and resolving plugin files under `~/.gemini/config/plugins/` and `<workspace>/.agents/plugins/`.
  - `pstack:comment-sicko` ([`agents/comment-sicko.md`](./agents/comment-sicko.md)): read-only comment reviewer (`tools: [read_file, run_command, send_message]`, `inheritMcp: false`, omitting frontmatter `model:` so `Model: "flash"` / `swarm workers` routing takes effect).
- **Native Antigravity tool mapping** ([`docs/harness/antigravity.md`](./docs/harness/antigravity.md)):
  - `Task` → `invoke_subagent` (with `Workspace: "share"` / `"branch"` or local `git worktree add` for custom base branches)
  - `AskQuestion` → `ask_question` (plain-text fallback in headless `-p` mode)
  - `todolist` → `update_steps` / `update_focus`
  - `/loop` → `schedule` tool, CLI `/schedule`, or App `/automation`
- **Cross-platform (Windows + macOS + Linux)**:
  - Dual-path transcript discovery across Antigravity App (`~/.gemini/antigravity/brain/`) and CLI (`~/.gemini/antigravity-cli/brain/`).
  - Zero-dependency `skills/poteto-mode/scripts/worktree-audit.mjs` alongside `worktree-audit.sh`.
- **Graceful skips for Cursor-only features**:
  - `automations/benny/` and `skills/make-bot-ui/` (Cursor Automations / `api2.cursor.sh`) are omitted.
  - `cursor-team-kit` (`/deslop` is omitted silently with no `Skipped` line; `control-ui` / `control-cli` route to Antigravity `/browser`, terminal verification, or project `verify-*` skills), while Bugbot and Cursor Cloud Agent steps gracefully emit `Skipped in Antigravity: <step>. <reason>.` or route to Antigravity equivalents (`gh` CLI, `invoke_subagent`).
- **App vs CLI notes**:
  - Antigravity App reloads newly created/edited skills automatically on the next turn; `agy` CLI users should run `/skills reload` after workflows like `/pstack:create-verification-skill` or `/pstack:automate-me`.

## Included components

- **{{SKILL_COUNT}} Skills** under [`skills/`](./skills/) (22 playbooks in `poteto-mode`, 24 engineering principle skills, plus workflow skills such as `arena`, `swarm`, `interrogate`, `architect`, `tdd`, `recall`, `reflect`, `show-me-your-work`, `statechart`, `unslop`, `no-prose`, `technical-writing`, and more).
- **2 Custom Subagents** under [`agents/`](./agents/): `poteto-agent` and `comment-sicko`.
- **10+ Guide & Harness Docs** under [`docs/guide/`](./docs/guide/) and [`docs/harness/antigravity.md`](./docs/harness/antigravity.md).

## Syncing upstream `cursor/plugins/pstack`

Upstream source is tracked in [`upstream.lock.json`](./upstream.lock.json) (not vendored into Git). To rebuild or update to a newer upstream commit:

```bash
# Rebuild from pinned commit in upstream.lock.json
node scripts/build.mjs

# Fetch a newer upstream commit and rebuild
node scripts/build.mjs --commit <sha> --version <semver>

# Verify generated output is up to date and passes strict validation
npm run check
```

## License

MIT — see [`LICENSE`](./LICENSE). Upstream `pstack` is Copyright © Lauren Tan / Cursor Plugins contributors under the MIT License.
