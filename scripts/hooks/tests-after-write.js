#!/usr/bin/env node
/**
 * tests-after-write.js — postToolUse hook (matcher: write)
 *
 * After a file-writing tool writes to kit/ or apps/, check whether a
 * "test" script is defined in the nearest package.json and report what
 * command the LLM should run (or report that no test script was found).
 *
 * This hook does NOT actually run the tests itself — that would require
 * shell execution which is a separate tool.  Instead it emits a message
 * on STDOUT which the CLI injects into the agent's context, so the agent
 * can decide to call the shell tool.
 *
 * Exit 0 → success (message on STDOUT goes to agent context)
 */

"use strict";

const fs = require("fs");
const path = require("path");

function findPackageJson(startDir, rootDir) {
  let dir = startDir;
  while (true) {
    const candidate = path.join(dir, "package.json");
    if (fs.existsSync(candidate)) return candidate;
    if (dir === rootDir || dir === path.dirname(dir)) return null;
    dir = path.dirname(dir);
  }
}

function isKitOrApps(filePath, cwd) {
  const rel = path.relative(cwd, path.resolve(cwd, filePath));
  return rel.startsWith("kit/") || rel.startsWith("apps/");
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    process.stdout.write("[tests-after-write] could not parse hook event\n");
    process.exit(0);
  }

  const cwd = event.cwd || process.cwd();
  const toolInput = event.tool_input || {};

  // Collect written file paths
  const writtenPaths = [];
  if (toolInput.path) writtenPaths.push(toolInput.path);
  if (Array.isArray(toolInput.operations)) {
    for (const op of toolInput.operations) {
      if (op.path) writtenPaths.push(op.path);
    }
  }

  // Filter to kit/ or apps/
  const relevant = writtenPaths.filter((p) => isKitOrApps(p, cwd));
  if (relevant.length === 0) {
    process.exit(0);
  }

  // Find the nearest package.json from the first relevant file
  const firstFile = path.resolve(cwd, relevant[0]);
  const pkgPath = findPackageJson(path.dirname(firstFile), cwd);

  if (!pkgPath) {
    process.stdout.write(
      `[tests-after-write] No package.json found above ${relevant[0]} — skipping test run.\n`
    );
    process.exit(0);
  }

  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  } catch {
    process.stdout.write(`[tests-after-write] Could not read ${pkgPath} — skipping test run.\n`);
    process.exit(0);
  }

  const testScript = pkg.scripts && pkg.scripts.test;
  if (!testScript || testScript === "echo \"Error: no test specified\" && exit 1") {
    process.stdout.write(
      `[tests-after-write] No test script defined in ${pkgPath} — skipping test run.\n`
    );
    process.exit(0);
  }

  process.stdout.write(
    `[tests-after-write] Files written to kit/ or apps/:\n` +
      relevant.map((p) => `  • ${p}`).join("\n") +
      `\nTest script found in ${pkgPath}: "${testScript}"\n` +
      `Please run: npm test  (or the equivalent for this project)\n`
  );
  process.exit(0);
}

main();
