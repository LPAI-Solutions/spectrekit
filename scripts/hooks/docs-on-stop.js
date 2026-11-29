#!/usr/bin/env node
/**
 * docs-on-stop.js — stop hook
 *
 * Fires at the end of every assistant turn. Checks whether any spec,
 * steering, or hook files were recently modified (mtime within the last
 * 10 minutes), and if so prints a reminder to update README.md and
 * docs/kiro-build-log.md.
 *
 * Exit 0 → success (STDOUT added to agent context / shown to user)
 */

"use strict";

const fs = require("fs");
const path = require("path");

const WATCHED_DIRS = [
  ".kiro/steering",
  ".kiro/specs",
  ".kiro/agents",
  ".kiro/hooks",
];

const WINDOW_MS = 10 * 60 * 1000; // 10 minutes

function walk(dir, acc) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

async function main() {
  const cwd = process.env.KIRO_CWD || process.cwd();

  const now = Date.now();
  const recent = [];

  for (const dir of WATCHED_DIRS) {
    const abs = path.join(cwd, dir);
    const files = walk(abs, []);
    for (const f of files) {
      try {
        const st = fs.statSync(f);
        if (now - st.mtimeMs < WINDOW_MS) recent.push(f);
      } catch {}
    }
  }

  if (recent.length === 0) {
    process.exit(0);
  }

  const lines = [
    "📚 docs reminder: steering, specs, or hooks changed recently:",
  ];
  for (const f of recent) {
    const rel = path.relative(cwd, f);
    lines.push(`  • ${rel}`);
  }
  lines.push(
    "",
    "If this turn actually changed specs/steering/hooks (not just read them):",
    "  1. update README.md (modes, privacy claims, folder map), and",
    "  2. add an entry to docs/kiro-build-log.md describing the change.",
    "If this turn only read these files, no doc update is needed."
  );

  process.stdout.write(lines.join("\n") + "\n");
  process.exit(0);
}

main();
