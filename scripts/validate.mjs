#!/usr/bin/env node
/**
 * Validation suite for agystack. The official loader (`agy plugin validate --strict`) owns the
 * manifest, skill, and agent schemas; this script adds the port-specific checks the loader cannot know:
 * forbidden Cursor paths, agent tool policy, Cursor residue in patched files, adapter pointers, and links.
 */

import { execFileSync, execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const errors = [];

function fail(msg) {
  errors.push(msg);
}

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

// Top-level scalar keys and `- item` lists only; enough for the agent tool-policy checks below.
function parseSimpleFrontmatter(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return null;
  const fields = new Map();
  let currentKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    const item = line.match(/^\s+-\s+(.+)$/);
    if (kv) {
      currentKey = kv[1];
      fields.set(currentKey, kv[2].trim() === "" ? [] : kv[2].trim().replace(/^(["'])(.*)\1$/, "$2"));
    } else if (item && Array.isArray(fields.get(currentKey))) {
      fields.get(currentKey).push(item[1].trim().replace(/^(["'])(.*)\1$/, "$2"));
    }
  }
  return fields;
}

// 1. Official loader check. The shell resolves agy, agy.exe, or an agy.cmd shim; target `.` avoids quoting ROOT.
function runAgyValidate() {
  try {
    return execSync("agy plugin validate --strict .", { cwd: ROOT, encoding: "utf8", stdio: "pipe" });
  } catch (e) {
    if (e.status === 127 || /is not recognized|not found/i.test(String(e.stderr))) {
      fail("agy CLI not found on PATH. Install Antigravity CLI (agy >= 1.5.25) so `agy plugin validate --strict .` can run.");
    } else {
      fail(`agy plugin validate --strict failed:\n${e.stdout ?? ""}${e.stderr ?? ""}`.trimEnd());
    }
    return "";
  }
}
const agyOutput = runAgyValidate();

// 2. Forbidden/shadowed root files & excluded Cursor directories.
const forbiddenPaths = [
  "plugin.json",
  ".cursor-plugin",
  "automations",
  "skills/make-bot-ui",
  "AGENTS.md",
  "GEMINI.md",
  ".mcp.json",
  "mcp.json",
];
for (const rel of forbiddenPaths) {
  if (existsSync(join(ROOT, rel))) {
    fail(`Forbidden or shadowed path exists in plugin root: ${rel}`);
  }
}

// 3. Agent tool policy: poteto-agent can write, comment-sicko stays read-only.
const agentFiles = readdirSync(join(ROOT, "agents")).filter((n) => n.endsWith(".md")).sort();
for (const file of agentFiles) {
  const text = readFileSync(join(ROOT, "agents", file), "utf8");
  const fm = parseSimpleFrontmatter(text) ?? new Map();
  const stem = file.replace(/\.md$/, "");
  if (/claude-|grok-|gpt-|is_background|~\/\.cursor\/plugins/i.test(text)) {
    fail(`agents/${file} still contains Cursor-only slug/field/path`);
  }
  const declaredTools = fm.get("tools");
  if (!Array.isArray(declaredTools) || declaredTools.length === 0) {
    fail(`agents/${file} must explicitly declare a non-empty tools list`);
  } else if (stem === "poteto-agent") {
    for (const reqTool of ["read_file", "edit_file", "write_file", "run_command"]) {
      if (!declaredTools.includes(reqTool)) {
        fail(`agents/poteto-agent.md must explicitly include ${reqTool} in tools`);
      }
    }
  } else if (stem === "comment-sicko") {
    for (const forbiddenTool of ["edit_file", "write_file"]) {
      if (declaredTools.includes(forbiddenTool)) {
        fail(`agents/comment-sicko.md must stay read-only and omit ${forbiddenTool}`);
      }
    }
    if (fm.get("inheritMcp") !== "false") {
      fail("agents/comment-sicko.md must set inheritMcp: false so it cannot inherit write-capable MCP tools");
    }
  }
}

// 4. Audit statically patched files for zero unpatched Cursor write paths.
const strictNoCursorPaths = [
  "agents/poteto-agent.md",
  "agents/comment-sicko.md",
  "skills/setup-pstack/SKILL.md",
  "skills/create-verification-skill/SKILL.md",
  "skills/maintain-verification-skill/SKILL.md",
  "skills/automate-me/SKILL.md",
  "skills/recall/SKILL.md",
  "skills/reflect/SKILL.md",
  "skills/show-me-your-work/SKILL.md",
  "skills/poteto-mode/playbooks/worktree-cleanup.md",
  "skills/poteto-mode/playbooks/session-pickup.md",
  "skills/poteto-mode/playbooks/eval.md",
  "skills/poteto-mode/playbooks/authoring-a-skill.md",
  "skills/poteto-mode/scripts/worktree-audit.sh",
  "skills/poteto-mode/scripts/worktree-audit.mjs",
  "skills/poteto-help/SKILL.md",
  "skills/no-prose/SKILL.md",
];
const forbiddenInPatched = [
  /~\/\.cursor\//,
  /\.cursor\/skills\//,
  /\.cursor-plugin\//,
  /^alwaysApply:/m,
  /Application Support\/Cursor/,
  /agent-transcripts/,
  /\.cursor\/projects\//,
];
for (const rel of strictNoCursorPaths) {
  const full = join(ROOT, rel);
  if (!existsSync(full)) {
    fail(`Missing patched file: ${rel}`);
    continue;
  }
  const text = readFileSync(full, "utf8");
  for (const re of forbiddenInPatched) {
    if (re.test(text)) {
      fail(`Patched file ${rel} still matches forbidden Cursor pattern ${re}`);
    }
  }
}

// 5. Every skill referencing Cursor terms points to docs/harness/antigravity.md,
//    and no skill markdown contains YAML frontmatter alwaysApply:.
const skillsRoot = join(ROOT, "skills");
const skillDirs = readdirSync(skillsRoot).filter((n) => statSync(join(skillsRoot, n)).isDirectory()).sort();
const cursorReferenceRe =
  /~\/\.cursor\/|\.cursor\/skills\/|\.cursor-plugin\/|pstack-models\.mdc|AskQuestion|generalPurpose|agent-transcripts|\bclaude-[a-z]+-\d|\bgrok-\d|\bgpt-\d/;
for (const dir of skillDirs) {
  const skillMd = join(skillsRoot, dir, "SKILL.md");
  if (!existsSync(skillMd)) {
    fail(`skills/${dir} is missing SKILL.md`);
    continue;
  }
  let referencesCursor = false;
  for (const full of walk(join(skillsRoot, dir)).filter((f) => f.endsWith(".md"))) {
    const t = readFileSync(full, "utf8");
    if (/^alwaysApply:/m.test(t)) {
      fail(`Disallowed YAML key alwaysApply: in ${toPosix(relative(ROOT, full))}`);
    }
    if (cursorReferenceRe.test(t)) referencesCursor = true;
  }
  if (referencesCursor && !readFileSync(skillMd, "utf8").includes("docs/harness/antigravity.md")) {
    fail(`skills/${dir}/SKILL.md references Cursor primitives without linking docs/harness/antigravity.md`);
  }
}

// 6. All relative markdown links resolve inside the repo.
const mdRoots = ["agents", "docs/guide", "docs/harness", "skills"];
const mdFiles = [
  join(ROOT, "README.md"),
  ...mdRoots.flatMap((d) => walk(join(ROOT, d)).filter((f) => f.endsWith(".md"))),
];
const linkRe = /\]\(([^)\s]+)\)/g;
for (const full of mdFiles) {
  const rel = toPosix(relative(ROOT, full));
  const text = readFileSync(full, "utf8");
  for (const [, href] of text.matchAll(linkRe)) {
    const clean = href.replace(/[#?].*/, "");
    if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("#")) continue;
    const resolved = posix.join(posix.dirname(rel), clean);
    if (!existsSync(join(ROOT, resolved))) {
      fail(`Broken relative link in ${rel}: ${href} -> ${resolved}`);
    }
  }
}

// 7. Syntax check cross-platform Node scripts.
try {
  execFileSync(process.execPath, ["--check", join(ROOT, "skills/poteto-mode/scripts/worktree-audit.mjs")], {
    stdio: "pipe",
  });
} catch (e) {
  fail(`Syntax error in worktree-audit.mjs: ${e.message}`);
}

for (const e of errors) console.error(`ERROR ${e}`);

if (errors.length > 0) {
  console.error(`\nValidation FAILED with ${errors.length} error(s).`);
  process.exit(1);
}
console.log(agyOutput.trimEnd());
console.log(
  `Validation PASSED: agy plugin validate --strict + port checks (${skillDirs.length} skills, ${agentFiles.length} agents).`
);
