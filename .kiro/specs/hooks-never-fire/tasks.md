# Tasks: hooks-never-fire

- [x] 1. Determine the tools field name this CLI version expects (consult CLI
      docs / schema; default to `tools`, verify empirically per design.md).
      Confirmed from CLI agent-configuration docs: `tools` lists available
      tools (`allowedTools` is auto-approval only; `tools` is the V3 field).
- [x] 2. Add the file-read and file-write tools to
      `.kiro/agents/spectrekit-hooks.json` under that field name. No other
      tools (no shell, no network). Added `"tools": ["read", "write"]`.
- [x] 3. Rewrite `scripts/hooks/net-guard.js` as `scripts/hooks/net-guard.sh`
      (POSIX sh, grep/sed only, same allowlist: huggingface.co, hf.co,
      own-origin relative paths; same path gate: kit/ and apps/ only;
      exit 2 with stderr message on violation; exit 0 with warning on
      unparseable input).
- [x] 4. Rewrite `scripts/hooks/secret-guard.js` as
      `scripts/hooks/secret-guard.sh` (same pattern set: key/token
      assignments, AWS AKIA-family, ghp_/glpat- prefixes, JWTs, PEM headers;
      email/phone exempt for .md/LICENSE/CHANGELOG paths; exit 2 on hit,
      redacted snippets in stderr).
- [x] 5. Rewrite the three informational hooks as sh in the same pass:
      `tests-after-write.sh`, `docs-on-stop.sh`, `model-size-check.sh`
      (non-blocking, stdout messages, exit 0).
- [x] 6. Update hook commands in `.kiro/agents/spectrekit-hooks.json` from
      `node scripts/hooks/<name>.js` to `sh scripts/hooks/<name>.sh`.
- [x] 7. Update the "fix" string in the net-guard stderr message to point to
      `scripts/hooks/net-guard.sh` instead of the .js file.
- [ ] 8. Direct script verification (from design.md): run both printf-pipe
      commands per guard plus the allow-path and non-kit-path sanity checks;
      confirm exit codes (2, 2, 0, 0) and stderr messages.
      BLOCKED: implementing agent has no shell — to verify by the team
      (commands listed in docs/kiro-build-log.md run 7 / final report).
- [ ] 9. Agent-level verification: run
      `kiro --agent spectrekit-hooks --output-format stream-json -p ...` with
      a CDN-URL write into kit/ and a secret-value write; confirm the
      preToolUse hook event for net-guard / secret-guard appears in the log
      with exit 2 and the file is not created.
      BLOCKED: no shell — to verify by the team.
- [ ] 10. Tools-field verification: prompt the agent to read a file; confirm
       a real tool_use event for the file-read tool appears in the log (no
       fake text-only call). If absent, swap `tools` ↔ `allowedTools` and
       rerun. BLOCKED: no shell — to verify by the team.
- [ ] 11. Delete the old `.js` hook scripts once the `.sh` versions pass all
       checks. BLOCKED: implementing agent has file read/write only, no
       delete/shell — to run by the team:
       `rm scripts/hooks/net-guard.js scripts/hooks/secret-guard.js scripts/hooks/tests-after-write.js scripts/hooks/docs-on-stop.js scripts/hooks/model-size-check.js`
- [x] 12. Update `docs/kiro-build-log.md` (and README if it mentions hooks)
       per the docs-on-stop reminder.
