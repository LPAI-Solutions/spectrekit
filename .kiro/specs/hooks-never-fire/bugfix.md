# BUGFIX: hooks-never-fire

## Problem

The SpectreKit guard-rail hooks (net-guard, secret-guard, and the three
informational hooks) never execute. Two independent causes were confirmed:

### Cause 1 — agent has no file tools, so the write trigger never fires

`.kiro/agents/spectrekit-hooks.json` declares hooks but contains no `tools`
(or `allowedTools`) field. The model therefore has no file-read or file-write
tools when running under `--agent spectrekit-hooks`. Because it cannot call a
write tool, the `preToolUse` / `postToolUse` / `stop` triggers cannot fire.

Observed symptoms:
- In a `stream-json` run the model printed a fake `write_file` call as plain
  text and reported success. No file was written and no hook executed.
- In an earlier plain-text run the model invented a hook message that does not
  exist in any script output.
- The default agent (no `--agent` flag) has working file tools, confirming the
  issue is in the agent config, not the CLI.

### Cause 2 — hook commands require Node, which is absent on the build machine

All five hooks are invoked as `node scripts/hooks/<name>.js`. Node is not
installed on the build machine. Even if the write trigger were to fire, every
hook command would fail immediately with `exit 127` (command not found) instead
of `exit 0` (allow) or `exit 2` (block).

## Expected behaviour

1. When running under `--agent spectrekit-hooks`, the agent has file read and
   write tools.
2. When the agent writes a file inside `kit/` or `apps/` that contains a
   third-party CDN URL, the `net-guard` hook runs before the write completes
   and exits with code 2, blocking it.
3. When the agent writes a file containing a pattern that matches a secret
   (API key, token, PEM block), the `secret-guard` hook runs and exits with
   code 2, blocking it.
4. The block is visible as a distinct event in the `stream-json` event log
   (hook name, exit code, stderr text).
5. Hooks do not depend on Node or any runtime not guaranteed on the build
   machine. They are POSIX sh scripts using only `grep`, `sed`, and
   equivalent coreutils.

## Out of scope

- The three informational hooks (`tests-after-write`, `docs-on-stop`,
  `model-size-check`) have the same Node dependency; they will be rewritten in
  the same pass for consistency, but they are not safety-critical — they emit
  reminders and do not block.
- No changes to any `kit/`, `apps/`, or test file in this fix.
