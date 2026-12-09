#!/usr/bin/env node
/**
 * Cross-platform read-only git worktree prune audit for Google Antigravity
 * (Windows, macOS, Linux). Classifies every non-main git worktree by size,
 * age, merge state, uncommitted work, remote/PR state, and the most recent
 * Antigravity App or CLI transcript that referenced it.
 *
 * Never deletes anything; deletion remains a human-gated step in the playbook.
 *
 * Usage: node worktree-audit.mjs [-b|--base <ref>] [repo-path]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function usage() {
  console.log(`Usage: node worktree-audit.mjs [-b|--base <ref>] [repo-path]
  repo-path defaults to the current git repository.
  -b, --base <ref>  Ref that MERGED checks against (defaults to origin/HEAD, origin/main, origin/master).`);
}

function run(cmd, args, cwd) {
  try {
    return {
      ok: true,
      out: execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(),
    };
  } catch (err) {
    return { ok: false, out: (err.stdout ? String(err.stdout) : "").trim() };
  }
}

function dirSizeBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      try {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile()) {
          total += fs.statSync(full).size;
        }
      } catch {
        // Ignore transient or unreadable files.
      }
    }
  }
  return total;
}

function formatBytes(bytes) {
  const units = ["B", "K", "M", "G", "T"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return i === 0 ? `${Math.round(value)}${units[i]}` : `${value.toFixed(1)}${units[i]}`;
}

function collectTranscriptFiles() {
  const home = os.homedir();
  const brainRoots = [
    path.join(home, ".gemini", "antigravity", "brain"),
    path.join(home, ".gemini", "antigravity-cli", "brain"),
  ];
  const results = [];
  for (const root of brainRoots) {
    if (!fs.existsSync(root)) continue;
    let convDirs;
    try {
      convDirs = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of convDirs) {
      if (!entry.isDirectory()) continue;
      const transcript = path.join(root, entry.name, ".system_generated", "logs", "transcript.jsonl");
      try {
        const st = fs.statSync(transcript);
        if (st.isFile()) results.push({ file: transcript, mtimeMs: st.mtimeMs });
      } catch {
        // Not every brain folder has a transcript.jsonl.
      }
    }
  }
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results;
}

function findLatestTranscriptMention(wtPath, transcripts) {
  const normalizedForward = wtPath.replace(/\\/g, "/");
  const normalizedBack = wtPath.replace(/\//g, "\\");
  const needles = [
    `${normalizedForward}/`,
    `${normalizedForward}"`,
    `${normalizedBack}\\`,
    `${normalizedBack}"`,
    `${normalizedBack.replace(/\\/g, "\\\\")}\\\\`,
  ];
  for (const item of transcripts) {
    let text;
    try {
      text = fs.readFileSync(item.file, "utf8");
    } catch {
      continue;
    }
    if (needles.some((needle) => text.includes(needle))) {
      return item.mtimeMs;
    }
  }
  return 0;
}

let base = "";
const positional = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "-h" || arg === "--help") {
    usage();
    process.exit(0);
  } else if (arg === "-b" || arg === "--base") {
    if (i + 1 >= argv.length) {
      console.error(`error: ${arg} needs a ref`);
      process.exit(2);
    }
    base = argv[++i];
  } else if (arg.startsWith("-")) {
    console.error(`error: unknown option: ${arg}`);
    process.exit(2);
  } else {
    positional.push(arg);
  }
}

const repoArg = positional[0] || run("git", ["rev-parse", "--show-toplevel"], process.cwd()).out;
if (!repoArg) {
  console.error("not in a git repo; pass a repo path");
  process.exit(1);
}
const repo = path.resolve(repoArg);
if (!run("git", ["rev-parse", "--git-dir"], repo).ok) {
  console.error(`error: not a git repo: ${repo}`);
  process.exit(1);
}

const wtList = run("git", ["worktree", "list", "--porcelain"], repo);
if (!wtList.ok) {
  console.error("error: failed to list git worktrees");
  process.exit(1);
}
const worktrees = wtList.out
  .split(/\r?\n/)
  .filter((line) => line.startsWith("worktree "))
  .map((line) => line.slice("worktree ".length).trim());

const mainWt = worktrees[0];

if (!base) {
  const originHead = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repo).out;
  for (const cand of [originHead, "origin/main", "origin/master"]) {
    if (cand && run("git", ["rev-parse", "--verify", "--quiet", `${cand}^{commit}`], repo).ok) {
      base = cand;
      break;
    }
  }
  if (!base) {
    console.error("error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>");
    process.exit(1);
  }
  console.error(`warn: no -b given; MERGED checks against ${base}`);
}

if (base.startsWith("origin/")) {
  const branchName = base.slice("origin/".length);
  const fetched = run("git", ["fetch", "origin", `+refs/heads/${branchName}:refs/remotes/${base}`, "--quiet"], repo);
  if (!fetched.ok) {
    console.error(`warn: could not fetch ${base}; merged column may be stale`);
  }
}

if (!run("git", ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], repo).ok) {
  console.error(`error: base ref not found: ${base}`);
  process.exit(1);
}

let prs = [];
const ghPrs = run(
  "gh",
  ["pr", "list", "--author", "@me", "--state", "all", "--limit", "1000", "--json", "number,state,headRefName"],
  repo
);
if (ghPrs.ok && ghPrs.out) {
  try {
    prs = JSON.parse(ghPrs.out).map((p) => ({
      number: p.number,
      state: String(p.state || "").toLowerCase(),
      head: p.headRefName,
    }));
  } catch {
    prs = [];
  }
}

const transcripts = collectTranscriptFiles();
const nowSec = Math.floor(Date.now() / 1000);
const rows = [];

for (const wt of worktrees.slice(1)) {
  if (wt === mainWt) continue;

  const sizeBytes = dirSizeBytes(wt);
  const size = formatBytes(sizeBytes);
  const head = run("git", ["-C", wt, "rev-parse", "HEAD"], repo).out;
  const headTs = Number(run("git", ["-C", wt, "log", "-1", "--format=%ct", "HEAD"], repo).out || "0");
  const age = headTs > 0 ? `${Math.floor((nowSec - headTs) / 86400)}d` : "?";

  const merged = head && run("git", ["merge-base", "--is-ancestor", head, base], repo).ok ? "YES" : "no";

  const porcelain = run("git", ["-C", wt, "status", "--porcelain"], repo).out;
  let dirty = "clean";
  if (porcelain) {
    const lines = porcelain.split(/\r?\n/).filter(Boolean);
    const tracked = lines.filter((l) => !l.startsWith("??"));
    if (tracked.length > 0) dirty = `wip:${tracked.length}`;
    else dirty = `scratch:${lines.length}`;
  }

  const branch = run("git", ["-C", wt, "symbolic-ref", "--quiet", "--short", "HEAD"], repo).out;
  let remote = "no-remote";
  if (!branch) {
    remote = "detached";
  } else if (run("git", ["-C", wt, "show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`], repo).ok) {
    const remoteHead = run("git", ["-C", wt, "rev-parse", `origin/${branch}`], repo).out;
    if (remoteHead === head) {
      remote = "pushed";
    } else {
      const ahead = run("git", ["-C", wt, "rev-list", "--count", `origin/${branch}..HEAD`], repo).out || "?";
      remote = `ahead${ahead}`;
    }
  }

  const matchedPr = branch ? prs.find((p) => p.head === branch) : undefined;
  const pr = matchedPr ? `#${matchedPr.number}/${matchedPr.state}` : "-";

  const lastMs = findLatestTranscriptMention(wt, transcripts);
  const last = lastMs > 0 ? new Date(lastMs).toISOString().slice(0, 10) : "-";
  const recent = lastMs > 0 && Math.floor((Date.now() - lastMs) / 86400000) <= 4;

  let bucket = "review";
  if (dirty.startsWith("wip:")) bucket = "hold-wip";
  else if (pr.endsWith("/open") || pr.endsWith("/draft")) bucket = "hold-open-pr";
  else if (recent) bucket = "verify-recent-chat";
  else if (merged === "YES" || pr !== "-") bucket = "safe";

  rows.push({ sizeBytes, size, age, merged, dirty, remote, pr, last, bucket, wt });
}

rows.sort((a, b) => b.sizeBytes - a.sizeBytes);

console.log(`# base: ${base}`);
console.log("SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE");
for (const r of rows) {
  console.log(`${r.size}\t${r.age}\t${r.merged}\t${r.dirty}\t${r.remote}\t${r.pr}\t${r.last}\t${r.bucket}\t${r.wt}`);
}
