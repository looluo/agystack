#!/usr/bin/env node
/**
 * Build and sync script for agystack (Google Antigravity port of cursor/plugins/pstack).
 *
 * Usage:
 *   node scripts/build.mjs                         # Build using upstream.lock.json (clones into .cache/ if absent)
 *   node scripts/build.mjs --check                 # Verify repo matches rendered output without writing
 *   node scripts/build.mjs --sync                  # Fetch upstream latest for locked commit before building
 *   node scripts/build.mjs --commit <sha> [--version <ver>]  # Update upstream.lock.json and rebuild
 */

import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCK_PATH = join(ROOT, "upstream.lock.json");
const CACHE_REPO = join(ROOT, ".cache", "cursor-plugins");
const TEMPLATES_DIR = join(ROOT, "scripts", "templates");

const ADAPTER_REL = "docs/harness/antigravity.md";
const EXCLUDED_SKILLS = new Set(["make-bot-ui"]);
const STRIP_SKILL_FM_KEYS = new Set(["icon", "color", "paths"]);
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MD_LINK_RE = /\]\(([^)\s]+)\)/g;

// Every Cursor-specific term whose presence in a skill requires the Antigravity adapter line.
const CURSOR_TERMS = [
  { key: "`Task`", re: /`Task`|\bTask (tool|subagent|call)/ },
  { key: "`AskQuestion`", re: /AskQuestion/ },
  { key: "todolist", re: /\btodo ?list\b/i },
  { key: "generalPurpose", re: /generalPurpose/ },
  { key: "poteto-agent", re: /poteto-agent/ },
  { key: "comment-sicko", re: /comment-sicko/ },
  { key: "`readonly: true`", re: /readonly: (true|false)|readonly\/Ask/ },
  { key: '`environment: "cloud"`', re: /environment: "(cloud|local)"/ },
  { key: "cloud_base_branch", re: /cloud_base_branch/ },
  { key: "`run_in_background: true`", re: /run_in_background/ },
  { key: "`resume`", re: /`resume`/ },
  { key: "`file_attachments`", re: /file_attachments/ },
  { key: "claude-", re: /\bclaude-[a-z]+-\d/ },
  { key: "grok-", re: /\bgrok-\d/ },
  { key: "gpt-", re: /\bgpt-\d/ },
  { key: "gemini-", re: /\bgemini-\d/ },
  { key: "inherit-parent", re: /inherit-parent/ },
  { key: "pstack-models.mdc", re: /pstack-models\.mdc/ },
  { key: ".cursor/skills/", re: /\.cursor\/skills/ },
  { key: "~/.cursor/plugins/", re: /\.cursor\/plugins|\.cursor-plugin/ },
  { key: ".cursor/rules/", re: /\.cursor\/rules|always-applied rule/ },
  { key: "agent-transcripts", re: /agent-transcripts|\.cursor\/projects/ },
  { key: "Cursor-only features", re: /Bugbot|Cursor [Aa]utomation|cursor\.(sh|com)\/automations|[Cc]loud [Aa]gent|built-in PR tool|cursor-team-kit/ },
];
const ROUTE_KEY = "Run another pstack skill";

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (name === ".DS_Store" || name === "node_modules") return [];
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

function gitIndexModes(repo, pathspecs) {
  const out = execFileSync("git", ["-C", repo, "ls-files", "-s", "-z", "--", ...pathspecs], { encoding: "utf8" });
  const modes = new Map();
  for (const record of out.split("\0")) {
    const m = record.match(/^(\d{6}) [0-9a-f]+ \d\t(.+)$/s);
    if (m) modes.set(m[2], m[1]);
  }
  return modes;
}

function replaceExact(text, target, replacement, label) {
  if (!text.includes(target)) {
    throw new Error(`Patch target not found for [${label}]: ${JSON.stringify(target.slice(0, 120))}`);
  }
  return text.split(target).join(replacement);
}

function replaceRegex(text, re, replacement, label) {
  if (!re.test(text)) {
    throw new Error(`Patch regex did not match for [${label}]: ${re}`);
  }
  return text.replace(re, replacement);
}

function stripCursorSkillFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
  if (!match) return text;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = match[1].split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    const keyMatch = line.match(/^([A-Za-z0-9_-]+):/);
    if (keyMatch && STRIP_SKILL_FM_KEYS.has(keyMatch[1])) continue;
    kept.push(line);
  }
  return `---${eol}${kept.join(eol)}${eol}---${match[2]}${text.slice(match[0].length)}`;
}

function ensureUpstream(lock, { sync, commitOverride }) {
  const targetCommit = commitOverride || lock.commit;
  if (!existsSync(CACHE_REPO)) {
    mkdirSync(dirname(CACHE_REPO), { recursive: true });
    execFileSync(
      "git",
      ["clone", "--filter=blob:none", "--no-checkout", "--sparse", lock.repository, CACHE_REPO],
      { stdio: "inherit" }
    );
    execFileSync("git", ["-C", CACHE_REPO, "sparse-checkout", "set", lock.subpath], { stdio: "inherit" });
    execFileSync("git", ["-C", CACHE_REPO, "checkout", targetCommit], { stdio: "inherit" });
    return;
  }
  const currentHead = execFileSync("git", ["-C", CACHE_REPO, "rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
  }).trim();
  if (sync || !currentHead.startsWith(targetCommit.slice(0, 7))) {
    let hasLocalCommit = false;
    try {
      execFileSync("git", ["-C", CACHE_REPO, "cat-file", "-e", `${targetCommit}^{commit}`], { stdio: "ignore" });
      hasLocalCommit = true;
    } catch {
      hasLocalCommit = false;
    }
    if (sync || !hasLocalCommit) {
      const fetchArgs = /^[0-9a-f]{40}$/i.test(targetCommit)
        ? ["fetch", "origin", targetCommit]
        : ["fetch", "origin"];
      execFileSync("git", ["-C", CACHE_REPO, ...fetchArgs], { stdio: "inherit" });
    }
    execFileSync("git", ["-C", CACHE_REPO, "checkout", targetCommit], { stdio: "inherit" });
  }
}

function patchPotetoAgent(text) {
  let out = replaceRegex(
    text,
    /^---\r?\n[\s\S]*?\r?\n---/,
    `---
name: poteto-agent
description: Delegate subagent for code-writing and helper tasks spawned during a /pstack:poteto-mode run. Use for delegates, not as the runner for /pstack:poteto-mode itself. Spawn a fresh poteto-agent for each new task, and resume one only in the strict cases that poteto-mode's Subagents section names. Reads the poteto-mode skill's SKILL.md in full before any work, including its inline Principles index.
mainAgent: false
subagent: true
commandExecutionPolicy: sandbox
tools:
  - read_file
  - edit_file
  - write_file
  - run_command
  - search_web
  - send_message
inheritMcp: true
inheritCustomizations: true
---`,
    "agents/poteto-agent.md frontmatter"
  );
  out = replaceExact(
    out,
    "search `~/.cursor/plugins/` for a file whose path ends in `skills/poteto-mode/SKILL.md`. If more than one file matches, use the copy whose `.cursor-plugin/plugin.json` has the highest `version`.",
    "search `~/.gemini/config/plugins/` (Windows: `%USERPROFILE%\\.gemini\\config\\plugins\\`) and `<workspace>/.agents/plugins/` for a file whose path ends in `skills/poteto-mode/SKILL.md`. If more than one file matches, use the copy whose `.antigravity-plugin/plugin.json` (or `plugin.json`) has the highest `version`.",
    "agents/poteto-agent.md plugin lookup"
  );
  out = replaceExact(
    out,
    "Navigate to a leaf `principle-*` skill whenever you apply that principle.",
    "Read any leaf `principle-*` skill paths named in your kickoff on turn 1 alongside `SKILL.md`, and navigate to any other leaf `principle-*` skill whenever you apply that principle.",
    "agents/poteto-agent.md leaf principle read"
  );
  return out;
}

function patchCommentSicko(text) {
  let out = replaceRegex(
    text,
    /^---\r?\n[\s\S]*?\r?\n---/,
    `---
name: comment-sicko
description: A deranged comment-hater that savors deletion and condemns workaround code.
mainAgent: false
subagent: true
commandExecutionPolicy: sandbox
tools:
  - read_file
  - run_command
  - send_message
inheritMcp: false
---`,
    "agents/comment-sicko.md frontmatter"
  );
  out = `${out.trimEnd()}\n\nIn Antigravity, this subagent is strictly read-only. Never edit or write files through shell commands; report exact file paths, line numbers, proposed comment deletions, \`MUST KILL\` flags, and skips so the parent \`/pstack:no-comments\` run applies accepted edits. Because MCP tools are disabled for read-only safety, gather diff scope in one shell call (such as \`git diff --unified=3\` or \`git status --short\`) and inspect candidate files with parallel \`read_file\` calls rather than repeated shell commands.\n`;
  return out;
}

function patchPotetoMode(text) {
  let out = text;
  out = replaceExact(
    out,
    "Keep the rest of the kickoff to the goal and the task, plus this file's absolute path for a `poteto-agent`.",
    "Keep the rest of the kickoff to the goal and the task, plus this file's absolute path and the 1–3 most relevant leaf `principle-*/SKILL.md` paths for a `poteto-agent` so the delegate reads them on turn 1.",
    "poteto-mode kickoff principles"
  );
  out = replaceExact(
    out,
    "- Before commit → `/deslop` from the `cursor-team-kit` plugin. Before review → **no-comments**.",
    "- Before review → **no-comments** (use **unslop** for prose; omit Cursor-only `/deslop` silently without a `Skipped` line).",
    "poteto-mode deslop line"
  );
  out = replaceExact(
    out,
    "- Shipping UI / IDE / CLI → `control-ui` or `control-cli` from `cursor-team-kit`.",
    "- Shipping UI / IDE / CLI → Antigravity built-in `/browser` or a project `verify-*` skill for UI, and terminal verification or a project `verify-*` skill for CLI.",
    "poteto-mode control-ui line"
  );
  out = replaceExact(
    out,
    "`/setup-pstack` writes `~/.cursor/rules/pstack-models.mdc`",
    "`/pstack:setup-pstack` writes `~/.gemini/config/rules/pstack-models.md` (`%USERPROFILE%\\.gemini\\config\\rules\\pstack-models.md` on Windows)",
    "poteto-mode pstack-models path"
  );
  out = replaceExact(
    out,
    "A line of `inherit-parent` or `auto` runs the role on the parent model, so omit `model` and spawn `generalPurpose`, because `poteto-agent` defaults to Opus 5.5.",
    "A line of `inherit`, `inherit-parent`, or `auto` runs the role on the parent model, so omit `Model` (or pass `inherit`) and keep `poteto-agent` (its frontmatter omits `model:` so `invoke_subagent` defaults to `inherit` while still honoring explicit `Model` tiers).",
    "poteto-mode inherit-parent sentence"
  );
  out = replaceExact(
    out,
    "Match the task to a playbook and open its steps at `playbooks/<title>.md`, with the title in kebab case. Copy its steps into the todolist tool first.",
    "Match the task to a playbook and open its steps at `playbooks/<title>.md`, with the title in kebab case. Copy its steps into the todolist tool first. When a follow-up request in the same session shifts to another playbook (such as Shipping or Worktree cleanup), open that playbook and follow its gates instead of improvising.",
    "poteto-mode same-session playbook switch"
  );
  return out;
}

function patchCreateVerificationSkill(text) {
  let out = replaceExact(
    text,
    ".cursor/skills/verify-<app>/",
    "<workspace>/.agents/skills/verify-<app>/",
    "create-verification-skill path"
  );
  out = `${out.trimEnd()}\n\nAfter generating the skill, remind Antigravity CLI (\`agy\`) users to run \`/skills reload\` (or start a new session) so the new skill registers in slash completion. Antigravity App reloads skills automatically on the next turn.\n`;
  return out;
}

function patchMaintainVerificationSkill(text) {
  let out = replaceExact(
    text,
    ".cursor/skills/verify-*/",
    "<workspace>/.agents/skills/verify-*/",
    "maintain-verification-skill path"
  );
  out = `${out.trimEnd()}\n\nWhen the verification skill changes, remind Antigravity CLI (\`agy\`) users to run \`/skills reload\`.\n`;
  return out;
}

function patchAutomateMe(text) {
  let out = text;
  out = replaceExact(
    out,
    "Drafts or revises a personal -mode skill via create-skill + unslop",
    "Drafts or revises a personal -mode skill directly under Antigravity's skills directories + unslop",
    "automate-me description"
  );
  out = replaceExact(
    out,
    "Cursor's built-in `create-skill` (authoring)",
    "direct Antigravity `SKILL.md` authoring",
    "automate-me intro"
  );
  out = replaceExact(
    out,
    "Look recursively for `.cursor/skills/**/*-mode/SKILL.md` and `~/.cursor/skills/*-mode/SKILL.md` matching the user's handle. Mode skills can live in a personal category directory (`.cursor/skills/<handle>/`), not only at the top level.",
    "Look for `<workspace>/.agents/skills/*-mode/SKILL.md` and `~/.gemini/config/skills/*-mode/SKILL.md` (Windows: `%USERPROFILE%\\.gemini\\config\\skills\\*-mode\\SKILL.md`) matching the user's handle. Antigravity scans `skills/` at 1-level depth, so mode skills must live directly at `skills/<handle>-mode/SKILL.md` (not nested in a subdirectory).",
    "automate-me step 0"
  );
  out = replaceExact(
    out,
    "Locate the active workspace's transcripts before fanning out. The system prompt names the workspace's `agent-transcripts/` directory. Use only that path. Don't glob across `~/.cursor/projects/*/`. That crosses workspace boundaries and reads private chats from unrelated projects.",
    "Locate the active workspace's transcripts before fanning out. Antigravity stores transcripts in two surface roots: App at `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl` and CLI at `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (Windows: `%USERPROFILE%\\.gemini\\...`). Because Antigravity keys folders by `<conversationId>` rather than workspace slug, filter candidates to conversations referencing the active workspace path before reading deeply. Never read private chats from unrelated projects.",
    "automate-me step 1"
  );
  out = replaceExact(
    out,
    "Use Cursor's built-in `create-skill` skill to author the skill. Placement:\n\n- Path: preserve an existing mode skill's category. For a new mode, use `.cursor/skills/<handle>/<handle>-mode/SKILL.md` when the repo has an established personal category for that handle. Otherwise default to `.cursor/skills/<handle>-mode/SKILL.md` in the project (or `~/.cursor/skills/<handle>-mode/` if the user prefers a personal skill).",
    "Author the `SKILL.md` directly following Antigravity's skill format. Placement:\n\n- Path: write to `<workspace>/.agents/skills/<handle>-mode/SKILL.md` for a project skill, or `~/.gemini/config/skills/<handle>-mode/SKILL.md` (`%USERPROFILE%\\.gemini\\config\\skills\\<handle>-mode\\SKILL.md` on Windows) for a personal skill shared across App and CLI. Keep it at 1-level depth under `skills/` and make frontmatter `name` match the directory name `<handle>-mode`.",
    "automate-me step 4 placement"
  );
  out = replaceExact(
    out,
    "follow `create-skill`'s YAML rules.",
    "follow Antigravity's `agentskills.io` YAML rules (`name`, `description`, `disable-model-invocation`).",
    "automate-me step 4 yaml"
  );
  out = replaceExact(
    out,
    "Apply the **unslop** skill and `create-skill`'s writing guidelines to every line.",
    "Apply the **unslop** skill and concise procedural writing to every line. After writing the skill, remind Antigravity CLI (`agy`) users to run `/skills reload`.",
    "automate-me step 5"
  );
  out = replaceExact(
    out,
    "A `create-skill`-style test/iterate benchmark loop isn't useful here.",
    "A formal test/iterate benchmark loop isn't useful here.",
    "automate-me evaluation"
  );
  out = replaceExact(
    out,
    "`create-skill` alone, no mining required.",
    "author the `SKILL.md` directly under `.agents/skills/` or `~/.gemini/config/skills/`, no mining required.",
    "automate-me when not to use"
  );
  return out;
}

function patchRecall(text) {
  let out = replaceExact(
    text,
    'Transcripts live at `~/.cursor/projects/<slug>/agent-transcripts/<uuid>/<uuid>.jsonl`, where `<slug>` is the workspace path with the leading slash dropped and each "/" turned into "-" (so `/Users/you/proj` becomes `Users-you-proj`). Every line is one chat message.',
    "Transcripts live in both Antigravity surfaces: App at `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl` and CLI at `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (Windows: `%USERPROFILE%\\.gemini\\antigravity\\brain\\...` and `%USERPROFILE%\\.gemini\\antigravity-cli\\brain\\...`). Every line is one JSONL record. Because Antigravity keys folders by `<conversationId>` rather than workspace slug, filter candidates to conversations referencing the active workspace path before deep reads.",
    "recall transcript path"
  );
  out = replaceExact(
    out,
    "order candidates by real modification time (`ls -t`) and never by UUID name",
    "order candidates by real modification time (`ls -t` on Unix, or PowerShell `Sort-Object LastWriteTime -Descending` / Node `fs.statSync` on Windows) and never by conversation UUID",
    "recall mtime sort"
  );
  return out;
}

function patchReflect(text) {
  let out = replaceExact(
    text,
    "Read the whole transcript.",
    "Read the whole transcript of the active conversation (`~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl` for App, or `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` for CLI; `%USERPROFILE%\\.gemini\\...` on Windows).",
    "reflect transcript path"
  );
  out = replaceExact(
    out,
    "Never edit a skill under `plugins/cache/`. Before approval, show its destination, `.cursor/skills/<skill>/` or `~/.cursor/skills/<skill>/`. After approval, copy the skill folder there and edit the copy. Never open a PR or push.",
    "Never edit an installed plugin skill directly under `~/.gemini/config/plugins/`. Before approval, show its destination: `<workspace>/.agents/skills/<skill>/` or `~/.gemini/config/skills/<skill>/` (Windows: `%USERPROFILE%\\.gemini\\config\\skills\\<skill>\\`). After approval, copy the skill folder there, edit the copy, and remind `agy` CLI users to run `/skills reload`. Never open a PR or push.",
    "reflect destination path"
  );
  return out;
}

function patchShowMeYourWork(text) {
  let out = replaceExact(
    text,
    "Use the helper `scripts/log.sh <logfile> <phase> <decision> <why> <evidence> <result>`.",
    "Use the helper `scripts/log.sh <logfile> <phase> <decision> <why> <evidence> <result>` (on Windows without bash, append the sanitized single-line TSV row via Node or PowerShell with the same tab/newline stripping and formula-prefix quoting).",
    "show-me-your-work log helper"
  );
  out = replaceExact(
    out,
    "Read this run's transcript under the active workspace's `agent-transcripts/` directory (the system prompt names the path). Don't glob across `~/.cursor/projects/*/`. That reads unrelated private chats.",
    "Read this run's transcript at `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (App) or `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (CLI) (Windows: `%USERPROFILE%\\.gemini\\...`), using the active `<conversationId>` named in the system prompt. Do not scan unrelated conversation folders.",
    "show-me-your-work transcript path"
  );
  return out;
}

function patchSessionPickup(text) {
  return replaceExact(
    text,
    "A local transcript under the active workspace's `agent-transcripts/` directory (the system prompt names the path. Do not glob across `~/.cursor/projects/*/`, that crosses workspace boundaries and reads private chats from unrelated projects)",
    "A local transcript under `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (App) or `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (CLI) (Windows: `%USERPROFILE%\\.gemini\\...`), filtered strictly to conversations for the active workspace so you never read private chats from unrelated projects",
    "session-pickup transcript path"
  );
}

function patchEvalPlaybook(text) {
  let out = replaceExact(
    text,
    "2. **Set up sanitized environments.** Per-candidate working dir with the variant in place. Plant any context an organic task would have: a project skeleton, the skills the candidate would naturally read.",
    "2. **Set up sanitized environments.** Per-candidate working dir with the variant in place. Plant any context an organic task would have: a project skeleton, the skills the candidate would naturally read. For git-backed comparative evals or dual-stack benchmarks, isolate each candidate's remote (use a separate local bare repository or strip shared `origin` refs) so a later candidate cannot inspect an earlier run's pushed branches or commits via `git branch -a` or `git log origin/...`.",
    "eval playbook remote isolation"
  );
  out = replaceExact(
    out,
    "Read each candidate's local transcript under the active workspace's `agent-transcripts/` directory (the system prompt names this path). Do not glob across `~/.cursor/projects/*/`. That crosses workspace boundaries and reads private chats from unrelated projects.",
    "Read each candidate subagent's local transcript under `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (App) or `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl` (CLI) (Windows: `%USERPROFILE%\\.gemini\\...`), scoped strictly to the candidate conversation IDs spawned for this eval.",
    "eval playbook transcript path"
  );
  return out;
}

function patchAuthoringSkillPlaybook(text) {
  return replaceExact(
    text,
    "1. Use the **create-skill** skill (Cursor's built-in for authoring SKILL.md files).",
    "1. Author `SKILL.md` directly under `<workspace>/.agents/skills/<name>/SKILL.md` or `~/.gemini/config/skills/<name>/SKILL.md` (1-level depth under `skills/`; `name` must match the folder name). Remind `agy` CLI users to run `/skills reload`.",
    "authoring-a-skill playbook"
  );
}

function patchWorktreeCleanup(text) {
  let out = text;
  out = replaceExact(
    out,
    "1. Snapshot and audit. Record `df -h /`, then run `scripts/worktree-audit.sh [-b <pr-base-ref>] [repo-path]` (principle-build-the-lever). Without `-b` it checks `MERGED` against `origin/HEAD`, so pass `-b origin/<branch>` when PRs target another branch. It reads paths from `git worktree list`, never hand-typed, since a hand-typed `myrepo-worktrees/x` misses one that lives at `.cursor/worktrees/myrepo/x` (principle-encode-lessons-in-structure).",
    "1. Snapshot and audit. Record free disk space (`df -h /` on Unix, or PowerShell `Get-PSDrive` on Windows), then run `node scripts/worktree-audit.mjs [-b <pr-base-ref>] [repo-path]` (cross-platform; or `scripts/worktree-audit.sh` on Unix) (principle-build-the-lever). Without `-b` it checks `MERGED` against `origin/HEAD`, so pass `-b origin/<branch>` when PRs target another branch. It reads paths from `git worktree list`, never hand-typed, so sibling or tool-managed worktrees are never missed (principle-encode-lessons-in-structure).",
    "worktree-cleanup step 1"
  );
  out = replaceExact(
    out,
    "Xcode `DerivedData` and `iOS DeviceSupport`, `~/Library/Application Support/Cursor` (`state.vscdb.backup`, and `snapshots/roots/<root>` where a `<root>` named for a folder you opened as a workspace balloons), package caches (pnpm, uv, brew, yarn).",
    "Xcode `DerivedData` and `iOS DeviceSupport` (macOS), and package caches (pnpm, uv, brew, yarn, npm).",
    "worktree-cleanup cursor cache removal"
  );
  return out;
}

function patchWorktreeAuditSh(text) {
  let out = replaceExact(
    text,
    `# Transcripts dir: ~/.cursor/projects/<slugified-repo-path>/agent-transcripts.
slug=$(printf '%s' "$main_wt" | sed 's#^/##; s#/#-#g')
transcripts="$HOME/.cursor/projects/$slug/agent-transcripts"`,
    `# Antigravity transcripts live under App and CLI brain directories.
transcript_roots=()
[ -d "$HOME/.gemini/antigravity/brain" ] && transcript_roots+=("$HOME/.gemini/antigravity/brain")
[ -d "$HOME/.gemini/antigravity-cli/brain" ] && transcript_roots+=("$HOME/.gemini/antigravity-cli/brain")`,
    "worktree-audit.sh transcript roots"
  );
  out = replaceExact(
    out,
    `\tif [ -d "$transcripts" ]; then
\t\tf=$(rg -l -e "\${wt}/" -e "\${wt}\\"" "$transcripts" 2>/dev/null \\
\t\t\t| xargs stat "\${stat_fmt[@]}" 2>/dev/null | sort -rn | head -1)
\t\tif [ -n "$f" ]; then last_ts=$(echo "$f" | awk '{print $1}')
\t\t\tlast=$(fmt_day "$last_ts" 2>/dev/null); fi
\tfi`,
    `\tif [ "\${#transcript_roots[@]}" -gt 0 ]; then
\t\tf=$(rg -l -g 'transcript.jsonl' -e "\${wt}/" -e "\${wt}\\"" "\${transcript_roots[@]}" 2>/dev/null \\
\t\t\t| xargs stat "\${stat_fmt[@]}" 2>/dev/null | sort -rn | head -1)
\t\tif [ -n "$f" ]; then last_ts=$(echo "$f" | awk '{print $1}')
\t\t\tlast=$(fmt_day "$last_ts" 2>/dev/null); fi
\tfi`,
    "worktree-audit.sh transcript scan"
  );
  return out;
}

function patchPotetoHelp(text) {
  let out = text;
  out = replaceExact(
    out,
    "- No `~/.cursor/rules/pstack-models.mdc` means `/setup-pstack` hasn't run for this user, so every role uses its default model.",
    "- No `~/.gemini/config/rules/pstack-models.md` (`%USERPROFILE%\\.gemini\\config\\rules\\pstack-models.md` on Windows) means `/pstack:setup-pstack` hasn't run for this user, so every role uses its default model.",
    "poteto-help rules path"
  );
  out = replaceExact(
    out,
    `1. Install with \`/add-plugin pstack\` in chat, or from Customize in the sidebar.
2. Run [\`/setup-pstack\`](../setup-pstack/SKILL.md). It asks for a reasoning budget, maps a model to each role, and writes a rule. The rule applies to new chats. Then it offers once each to generate a verification skill and a formal verification skill for the project, unless the project already has one.
3. Start a real task with \`/poteto-mode\`, a goal, and a check that can pass or fail.`,
    `1. Install with \`agy plugin install https://github.com/looluo/agystack\` (or copy the plugin into \`~/.gemini/config/plugins/pstack/\` for both Antigravity App and \`agy\` CLI).
2. Run [\`/pstack:setup-pstack\`](../setup-pstack/SKILL.md). It asks for a reasoning budget, maps Antigravity model tiers (\`pro\`, \`flash\`, \`flash_lite\`, \`inherit\`) per role, and writes \`~/.gemini/config/rules/pstack-models.md\` with \`trigger: always_on\`. Then it offers once each to generate a verification skill and a formal verification skill for the project.
3. Start a real task with \`/pstack:poteto-mode\`, a goal, and a check that can pass or fail.`,
    "poteto-help setup steps"
  );
  out = replaceExact(
    out,
    "pstack is built for Cursor, and it also installs in Claude Code with `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. There, each command takes a `pstack:` prefix, such as `/pstack:poteto-mode`. The [Claude Code adapter](../../docs/harness/claude-code.md) maps the Cursor names, and a step that needs a Cursor-only feature, such as Bugbot or Automations, is skipped with a one-line note.",
    "This Antigravity port installs as the `pstack` plugin so every command takes a `pstack:` prefix, such as `/pstack:poteto-mode`. The [Antigravity adapter](../../docs/harness/antigravity.md) maps Cursor names to Antigravity native tools (`invoke_subagent`, `ask_question`, `update_steps`, `schedule`), and any step needing a Cursor-only feature (Bugbot, Cursor Automations, `cursor-team-kit`) is skipped with a one-line note.",
    "poteto-help adapter paragraph"
  );
  out = replaceExact(
    out,
    "| Build a page whose buttons wake a Grok Bot over a webhook | [`/make-bot-ui`](../make-bot-ui/SKILL.md) |\n",
    "",
    "poteto-help remove make-bot-ui row"
  );
  return out;
}

function patchBugFixPlaybook(text) {
  let out = replaceExact(
    text,
    "Confirm the surviving *mechanism* with runtime evidence before step 3's `architect` or an `interrogate` fan-out.",
    "Confirm the surviving *mechanism* with runtime evidence before step 3's `architect` or an `interrogate` fan-out. For multi-file code tracing or large read-only exploration, delegate investigation to a `research` subagent so the main thread stays lean.",
    "bug-fix playbook investigation delegation"
  );
  out = replaceExact(
    out,
    "3. Plan the fix. If it crosses a function boundary, `architect` first. Delegate implementation to a subagent using your configured bug-fix model (default `claude-opus-5-5-xhigh-fast`) with a specific scope.",
    "3. Plan the fix. If it crosses a function boundary, `architect` first. Delegate implementation to a `poteto-agent` subagent using your configured bug-fix model (default `claude-opus-5-5-xhigh-fast`) with a specific scope. Mandatory once root cause is proven for non-trivial or multi-file fixes: delegate code edits instead of implementing in the main thread, pass `Workspace: \"share\"` when spawning `>=2` concurrent writers, and offload screenshot checks to `research` with `Model: \"flash\"`.",
    "bug-fix playbook delegation"
  );
  return out;
}

function patchFeaturePlaybook(text) {
  let out = replaceExact(
    text,
    '5. Verify on the matching surface. "Inconclusive" or wrong-surface is not a pass. Flag it.',
    '5. Verify on the matching surface. "Inconclusive" or wrong-surface is not a pass. Flag it. When delivering a local package, archive, installer, or binary to the user, launch and smoke-test the built deliverable itself on at least one changed critical path rather than relying only on source-level tests. Never treat a verification or template/lint script that exited 0 with `SKIP` (such as a missing optional dependency) as passed—run it with the dependency available or flag the gap explicitly alongside the compensating real-surface check.',
    "feature playbook deliverable gate"
  );
  out = replaceExact(
    out,
    "7. If the design is contested, `interrogate` before shipping.",
    "7. For non-trivial or multi-file changes, run one independent read-only code review via a fresh `research` subagent (distinct from the implementer and in addition to `comment-sicko`, checking edge cases, state resets, error paths, and test gaps) before shipping. If the design is contested, `interrogate` before shipping.",
    "feature playbook independent review"
  );
  return out;
}

function patchNoComments(text) {
  return replaceExact(
    text,
    '1. Spawn `Task` with `subagent_type: "comment-sicko"`. Pass the scope. Pick each subagent\'s reasoning level for the job, per the Subagents section of the **poteto-mode** skill. Do not restate its rules.',
    '1. Spawn `Task` with `subagent_type: "comment-sicko"`. Pass the scope and `Model: "flash"` (or your `swarm workers` tier from `pstack-models.md`, such as `"flash_lite"` on `small` budget; never `"pro"` or `"inherit"`). Do not restate its rules.',
    "no-comments model tier"
  );
}

function patchNoProse(text) {
  let out = replaceExact(
    text,
    "`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/**`, `.cursor/skills/**`, and architecture or spec docs",
    "`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`, `.agents/rules/**`, `.agents/skills/**`, and architecture or spec docs",
    "no-prose inventory paths"
  );
  out = replaceExact(
    out,
    "`AGENTS.md` and `CLAUDE.md`",
    "`AGENTS.md`, `GEMINI.md`, and `CLAUDE.md`",
    "no-prose root files"
  );
  return out;
}

function buildManifest(lock) {
  return (
    JSON.stringify(
      {
        $schema: "https://antigravity.google/schemas/v1/plugin.json",
        name: "pstack",
        displayName: "pstack",
        version: lock.version,
        description:
          "if you want to go fast, go deep first. pstack helps you write less, but higher quality code. rigorous agent workflows you can parallelize with confidence.",
        logo: "assets/logo.png",
        suggestedPrompts: [
          "/pstack:setup-pstack",
          "/pstack:poteto-mode reproduce and fix a bug with proof",
          "/pstack:poteto-help which skill fits my task?",
        ],
        author: {
          name: "Lauren Tan",
        },
        homepage: "https://github.com/looluo/agystack",
        repository: "https://github.com/looluo/agystack",
        license: "MIT",
        keywords: [
          "pstack",
          "poteto-mode",
          "workflow",
          "principles",
          "agent-style",
          "subagents",
          "unslop",
        ],
      },
      null,
      2
    ) + "\n"
  );
}

function render(lock) {
  const upstreamDir = join(CACHE_REPO, lock.subpath);
  const upstreamSkillsDir = join(upstreamDir, "skills");
  if (!existsSync(upstreamSkillsDir)) {
    throw new Error(`Upstream pstack not found at ${upstreamDir}`);
  }

  const allUpstreamSkills = readdirSync(upstreamSkillsDir)
    .filter((name) => !EXCLUDED_SKILLS.has(name) && existsSync(join(upstreamSkillsDir, name, "SKILL.md")))
    .sort();

  const adapterText = readFileSync(join(TEMPLATES_DIR, "antigravity.md"), "utf8");
  const setupSkillText = readFileSync(join(TEMPLATES_DIR, "setup-pstack.SKILL.md"), "utf8");
  const worktreeAuditMjsText = readFileSync(join(TEMPLATES_DIR, "worktree-audit.mjs"), "utf8");
  const readmeText = readFileSync(join(TEMPLATES_DIR, "README.md"), "utf8")
    .replaceAll("{{VERSION}}", lock.version)
    .replaceAll("{{COMMIT}}", lock.commit)
    .replaceAll("{{SKILL_COUNT}}", String(allUpstreamSkills.length));

  // Upstream's git index is the single source of truth for executable bits (stat is unreliable on Windows).
  const upstreamModes = gitIndexModes(CACHE_REPO, [lock.subpath]);
  const readEntry = (full) => {
    const upstreamPath = toPosix(relative(CACHE_REPO, full));
    const mode = upstreamModes.get(upstreamPath);
    if (!mode) throw new Error(`Upstream file not tracked in ${CACHE_REPO}: ${upstreamPath}`);
    return { bytes: readFileSync(full), executable: mode === "100755" };
  };

  const files = new Map();

  // Copy skills (excluding EXCLUDED_SKILLS), agents, assets, docs/guide, LICENSE.
  for (const skill of allUpstreamSkills) {
    for (const full of walk(join(upstreamSkillsDir, skill))) {
      const rel = toPosix(relative(upstreamDir, full));
      files.set(rel, readEntry(full));
    }
  }
  for (const full of walk(join(upstreamDir, "agents"))) {
    files.set(toPosix(relative(upstreamDir, full)), readEntry(full));
  }
  for (const full of walk(join(upstreamDir, "assets"))) {
    files.set(toPosix(relative(upstreamDir, full)), readEntry(full));
  }
  for (const full of walk(join(upstreamDir, "docs", "guide"))) {
    files.set(toPosix(relative(upstreamDir, full)), readEntry(full));
  }
  files.set("LICENSE", readEntry(join(upstreamDir, "LICENSE")));

  // Add Antigravity-native files.
  files.set(".antigravity-plugin/plugin.json", { bytes: Buffer.from(buildManifest(lock)), executable: false });
  files.set(ADAPTER_REL, { bytes: Buffer.from(adapterText), executable: false });
  files.set("README.md", { bytes: Buffer.from(readmeText), executable: false });
  files.set("skills/poteto-mode/scripts/worktree-audit.mjs", {
    bytes: Buffer.from(worktreeAuditMjsText),
    executable: true,
  });

  // Replace setup-pstack with Antigravity-native template.
  files.set("skills/setup-pstack/SKILL.md", { bytes: Buffer.from(setupSkillText), executable: false });

  // Strip non-standard Cursor frontmatter keys from every SKILL.md.
  for (const skill of allUpstreamSkills) {
    const rel = `skills/${skill}/SKILL.md`;
    const entry = files.get(rel);
    entry.bytes = Buffer.from(stripCursorSkillFrontmatter(entry.bytes.toString("utf8")));
  }

  // Apply deterministic static patches.
  const patchMap = new Map([
    ["agents/poteto-agent.md", patchPotetoAgent],
    ["agents/comment-sicko.md", patchCommentSicko],
    ["skills/poteto-mode/SKILL.md", patchPotetoMode],
    ["skills/create-verification-skill/SKILL.md", patchCreateVerificationSkill],
    ["skills/maintain-verification-skill/SKILL.md", patchMaintainVerificationSkill],
    ["skills/automate-me/SKILL.md", patchAutomateMe],
    ["skills/recall/SKILL.md", patchRecall],
    ["skills/reflect/SKILL.md", patchReflect],
    ["skills/show-me-your-work/SKILL.md", patchShowMeYourWork],
    ["skills/no-comments/SKILL.md", patchNoComments],
    ["skills/poteto-mode/playbooks/bug-fix.md", patchBugFixPlaybook],
    ["skills/poteto-mode/playbooks/feature.md", patchFeaturePlaybook],
    ["skills/poteto-mode/playbooks/session-pickup.md", patchSessionPickup],
    ["skills/poteto-mode/playbooks/eval.md", patchEvalPlaybook],
    ["skills/poteto-mode/playbooks/authoring-a-skill.md", patchAuthoringSkillPlaybook],
    ["skills/poteto-mode/playbooks/worktree-cleanup.md", patchWorktreeCleanup],
    ["skills/poteto-mode/scripts/worktree-audit.sh", patchWorktreeAuditSh],
    ["skills/poteto-help/SKILL.md", patchPotetoHelp],
    ["skills/no-prose/SKILL.md", patchNoProse],
  ]);

  for (const [rel, fn] of patchMap) {
    const entry = files.get(rel);
    if (!entry) throw new Error(`Expected file missing before patching: ${rel}`);
    entry.bytes = Buffer.from(fn(entry.bytes.toString("utf8")));
  }

  // Classify every skill for Cursor terms and inject Antigravity adapter line right below H1.
  const adapterLine =
    `In Antigravity, read [the Antigravity adapter](../../${ADAPTER_REL}) via \`read_file\` once per session ` +
    "(in parallel with the target playbook; skip if the quick map in `pstack-models.md` already covers the task) before you follow this skill. " +
    "It maps the Cursor names in pstack skills to Antigravity.";

  const problems = [];
  const usedKeys = new Map();
  let wrappedCount = 0;

  for (const skill of allUpstreamSkills) {
    const others = allUpstreamSkills.filter((n) => n !== skill).join("|");
    const routeRe = new RegExp(`the \\*\\*(?<bold>${others})\\*\\* skill|\`/(?<command>${others})\``, "g");
    const linksToSkill = (line, name) => line.includes(`(../${name}/`);
    const namesBareSkill = (line) =>
      [...line.matchAll(routeRe)].some(({ groups }) => !linksToSkill(line, groups.bold ?? groups.command));

    const found = new Set();
    for (const [rel, entry] of files) {
      if (!rel.startsWith(`skills/${skill}/`) || !rel.endsWith(".md")) continue;
      const text = entry.bytes.toString("utf8");
      for (const term of CURSOR_TERMS) {
        if (term.re.test(text)) found.add(term.key);
      }
      if (text.split(/\r?\n/).some(namesBareSkill)) found.add(ROUTE_KEY);
    }

    const skillPath = `skills/${skill}/SKILL.md`;
    const skillText = files.get(skillPath).bytes.toString("utf8");
    const fm = skillText.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
    const fmName = fm.match(/^name:(.*)$/m)?.[1].trim().replace(/^(["'])(.*)\1$/, "$2");
    if (fmName !== skill) {
      problems.push(`${skillPath} frontmatter name ${JSON.stringify(fmName ?? "")} !== directory ${skill}`);
    }
    if (!SKILL_NAME_RE.test(skill) || skill.length > 64) {
      problems.push(`skills/${skill} is not a valid kebab-case skill name <= 64 chars`);
    }

    for (const key of found) {
      usedKeys.set(key, [...(usedKeys.get(key) ?? []), skill]);
    }

    if (found.size > 0 && !skillText.includes(ADAPTER_REL)) {
      if (!/^# /m.test(skillText)) {
        problems.push(`${skillPath} uses Cursor terms (${[...found].join(", ")}) but has no H1 heading`);
      } else {
        files.get(skillPath).bytes = Buffer.from(skillText.replace(/^(# .*)\r?\n+/m, `$1\n\n${adapterLine}\n\n`));
        wrappedCount++;
      }
    } else if (skillText.includes(ADAPTER_REL)) {
      wrappedCount++;
    }
  }

  const adapterEntryLines = adapterText.split(/\r?\n/).filter((line) => /^[|#]/.test(line));
  for (const key of [...CURSOR_TERMS.map((t) => t.key), ROUTE_KEY]) {
    if (!adapterEntryLines.some((line) => line.includes(key))) {
      const skillsUsing = usedKeys.get(key) ?? [];
      const suffix = skillsUsing.length > 0 ? ` (used by: ${skillsUsing.join(", ")})` : "";
      problems.push(`${ADAPTER_REL} is missing a table row or heading for ${key}${suffix}`);
    }
  }

  // Rewrite relative links that point to excluded upstream files (e.g., automations/benny/, skills/make-bot-ui/)
  // to upstream GitHub URLs pinned to lock.commit, and verify zero dangling links.
  function hasOutputPath(target) {
    return files.has(target) || [...files.keys()].some((k) => k.startsWith(`${target}/`));
  }

  function resolveUpstreamLink(fromRel, href) {
    const clean = href.replace(/[#?].*/, "");
    if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return undefined;
    const joined = posix.join(posix.dirname(fromRel), clean).replace(/\/$/, "");
    if (joined.startsWith("..")) return undefined;
    return existsSync(join(upstreamDir, joined)) ? joined : undefined;
  }

  const githubBase = `https://github.com/cursor/plugins`;
  for (const [rel, entry] of files) {
    if (!rel.endsWith(".md")) continue;
    const updated = entry.bytes.toString("utf8").replace(MD_LINK_RE, (fullMatch, href) => {
      const target = resolveUpstreamLink(rel, href);
      if (!target || hasOutputPath(target)) return fullMatch;
      const suffixIdx = href.search(/[#?]|$/);
      const suffix = href.slice(suffixIdx);
      const kind = statSync(join(upstreamDir, target)).isDirectory() ? "tree" : "blob";
      return `](${githubBase}/${kind}/${lock.commit}/pstack/${target}${suffix})`;
    });
    entry.bytes = Buffer.from(updated);
  }

  // Verify zero remaining dangling relative links into upstream.
  for (const [rel, entry] of files) {
    if (!rel.endsWith(".md")) continue;
    for (const [, href] of entry.bytes.toString("utf8").matchAll(MD_LINK_RE)) {
      const target = resolveUpstreamLink(rel, href);
      if (target && !hasOutputPath(target)) {
        problems.push(`${rel} has unresolved relative link ${href} -> ${target}`);
      }
    }
  }

  if (problems.length > 0) {
    for (const p of problems) console.error(`FAIL ${p}`);
    process.exit(1);
  }

  return { files, skillCount: allUpstreamSkills.length, wrappedCount };
}

const MANAGED_DIRS = [".antigravity-plugin", "agents", "assets", "docs/guide", "docs/harness", "skills"];
const MANAGED_FILES = ["README.md", "LICENSE"];

function collectManagedOnDisk() {
  const onDisk = new Map();
  for (const dir of MANAGED_DIRS) {
    for (const full of walk(join(ROOT, dir))) {
      onDisk.set(toPosix(relative(ROOT, full)), readFileSync(full));
    }
  }
  for (const file of MANAGED_FILES) {
    const full = join(ROOT, file);
    if (existsSync(full)) onDisk.set(file, readFileSync(full));
  }
  return onDisk;
}

function modeMismatches(files) {
  const indexModes = gitIndexModes(ROOT, [...MANAGED_DIRS, ...MANAGED_FILES]);
  return [...files]
    .filter(([rel, { executable }]) => indexModes.has(rel) && (indexModes.get(rel) === "100755") !== executable)
    .map(([rel, { executable }]) => [rel, executable]);
}

function parseArgs(argv) {
  const opts = { check: false, sync: false, commitOverride: "", versionOverride: "" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") opts.check = true;
    else if (arg === "--sync") opts.sync = true;
    else if (arg === "--commit") opts.commitOverride = argv[++i] || "";
    else if (arg === "--version") opts.versionOverride = argv[++i] || "";
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const lock = JSON.parse(readFileSync(LOCK_PATH, "utf8"));

if (opts.commitOverride) {
  lock.commit = opts.commitOverride;
  if (opts.versionOverride) lock.version = opts.versionOverride;
}

ensureUpstream(lock, opts);
const { files, skillCount, wrappedCount } = render(lock);

if (opts.check) {
  const onDisk = collectManagedOnDisk();
  const allPaths = [...new Set([...files.keys(), ...onDisk.keys()])].sort();
  const drifted = allPaths.filter((p) => {
    const want = files.get(p);
    const have = onDisk.get(p);
    return !want || !have || !want.bytes.equals(have);
  });
  const modeDrifted = modeMismatches(files).map(([p]) => p);
  if (drifted.length > 0 || modeDrifted.length > 0) {
    for (const p of drifted.slice(0, 30)) console.error(`DRIFT ${p}`);
    for (const p of modeDrifted.slice(0, 30)) console.error(`MODE ${p}`);
    console.error(
      `Generated plugin tree is out of date (${drifted.length} content, ${modeDrifted.length} mode). Run \`node scripts/build.mjs\`.`
    );
    process.exit(1);
  }
  console.log(`OK: plugin tree is up to date (${skillCount} skills, ${files.size} managed files).`);
  process.exit(0);
}

if (opts.commitOverride) {
  writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 2) + "\n");
}

// Clean managed directories and write fresh output.
for (const dir of MANAGED_DIRS) {
  rmSync(join(ROOT, dir), { recursive: true, force: true });
}
for (const file of MANAGED_FILES) {
  rmSync(join(ROOT, file), { force: true });
}

for (const [rel, { bytes, executable }] of files) {
  const target = join(ROOT, rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
  try {
    chmodSync(target, executable ? 0o755 : 0o644);
  } catch {
    // chmod may be a no-op on Windows.
  }
}

// chmod is a no-op on Windows with core.filemode=false, so record executable bits in the index directly.
const mismatched = modeMismatches(files);
for (const [flag, want] of [["+x", true], ["-x", false]]) {
  const paths = mismatched.filter(([, executable]) => executable === want).map(([p]) => p);
  if (paths.length > 0) execFileSync("git", ["-C", ROOT, "update-index", `--chmod=${flag}`, "--", ...paths]);
}

console.log(
  `Built Antigravity pstack v${lock.version} (${lock.commit}): ${skillCount} skills (${wrappedCount} with adapter pointer), 2 agents, ${files.size} total managed files.`
);
