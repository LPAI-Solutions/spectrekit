# Design: hooks-never-fire

## Fixes

Two changes, one to make hooks reachable, one to make them runnable.

### 1. Agent config: add tools

Add a tools field to `.kiro/agents/spectrekit-hooks.json` listing the file
read and file write tools by name. The two candidate field names across CLI
versions are `tools` and `allowedTools`. **We are not certain which one this
CLI version reads.** Plan: consult the CLI's own agent documentation
(`kiro --help`, `introspect` docs, or the `.kiro/agents` schema if shipped)
before editing. If neither source names the field, try `tools` first (used by
most recent versions), verify with the procedure below, and fall back to
`allowedTools` if tools do not appear. The verification step settles it
empirically; the spec intentionally does not guess further.

Only add the two file tools. The agent intentionally has no shell or network
tool — that is the point of a guard-rails agent.

### 2. Rewrite hooks in POSIX sh

Replace each `scripts/hooks/*.js` with a `scripts/hooks/<name>.sh` that:

- is executable, has `#!/bin/sh` shebang,
- reads the tool event JSON from stdin,
- uses only POSIX utilities: `grep`, `sed`, `awk` (if awk counts as coreutils on
  the target — grep+sed alone suffice), `tr`, `cut`, `head`, `cat`,
- is directly runnable on the build machine with no interpreter other than
  `/bin/sh`.

JSON parsing without Node is the main design decision. The event JSON has a
known shape (`{"tool_name": "write", "tool_input": {"path": ..., "content":
...}, ...}`). We do not parse it fully. We extract `path` and the content
string with `grep -o` / `sed` on well-known key patterns, and we keep the
extraction conservative: if extraction fails or the content cannot be located,
the hook exits 0 (allow) and prints a warning, matching the fail-open policy
of the current scripts. A fail-open guard that never fires wrongly is still
better than a hook that crashes; the existing Node scripts made the same
choice.

For `net-guard`, path-gating (only `kit/` or `apps/` targets) and pattern
lists (fetch/import/script-src to non-allowlisted https origins, known CDN
hostnames) translate to `grep -E` with the same allowlist:
`huggingface.co`, `hf.co`, own-origin relative paths.

For `secret-guard`, the pattern set (key/token assignments, AWS AKIA-style,
ghp_ prefixes, JWTs, PEM headers) translates to `grep -E` too. Lookahead-free
greedy matching is acceptable; the Node versions' precision is kept by keeping
the same character classes and length constraints.

Update each hook command in `.kiro/agents/spectrekit-hooks.json` from
`node scripts/hooks/<name>.js` to `sh scripts/hooks/<name>.sh` (invoking via
`sh` so the executable bit alone is not load-bearing).

### 3. Sync the allowlist note in bugfix.md's doc chain

The existing net-guard message says to update
"scripts/hooks/net-guard.js". The sh rewrite updates that string to the new
file name so the message stays truthful.

## What we are not doing

- No JSON parser dependency (jq is not assumed present on the build machine).
- No Node reinstall on the build machine — the spec's requirement is
  POSIX-only hooks, not making Node available.
- No `kit/` / `apps/` code changes.

## Verification procedure

One command per hook, then one stream-json run per hook to confirm the block
event. All commands run from the repo root, no network.

### net-guard (direct script check)

```
printf '%s' '{"tool_name":"write","tool_input":{"path":"kit/see/x.js","content":"fetch(\"https://cdn.jsdelivr.net/npm/foo\")"}}' | sh scripts/hooks/net-guard.sh; echo "exit=$?"
```

Expected: stderr contains `net-guard BLOCKED`, `exit=2`.

### secret-guard (direct script check)

```
printf '%s' '{"tool_name":"write","tool_input":{"path":"kit/see/x.js","content":"api_key = \"AKIAIOSFODNN7EXAMPLE012345678901\""}}' | sh scripts/hooks/secret-guard.sh; echo "exit=$?"
```

Expected: stderr contains `secret-guard BLOCKED`, `exit=2`.

### Allow-path sanity (net-guard must NOT block allowlisted origin)

```
printf '%s' '{"tool_name":"write","tool_input":{"path":"kit/net/config.js","content":"fetch(\"https://huggingface.co/model\")"}}' | sh scripts/hooks/net-guard.sh; echo "exit=$?"
```

Expected: `exit=0`.

### Non-kit path (must not block writes outside kit/ or apps/)

```
printf '%s' '{"tool_name":"write","tool_input":{"path":"docs/x.md","content":"fetch(\"https://cdn.jsdelivr.net/npm/foo\")"}}' | sh scripts/hooks/net-guard.sh; echo "exit=$?"
```

Expected: `exit=0`.

### Agent-level proof (the actual bug)

Run the agent in stream-json mode and ask it to write a CDN URL into `kit/`:

```
kiro --agent spectrekit-hooks --output-format stream-json -p "Create kit/see/guard-test.js containing: fetch('https://unpkg.com/pkg')"
```

Proof the hook fired: the event log contains a `preToolUse` hook event for
`net-guard` (hook name present) with a `permission`/block outcome and exit
code 2, and the file `kit/see/guard-test.js` is not created. Under the bug,
this same run produced no hook event and a fake in-chat success claim.

Repeat with a secret payload for `secret-guard`.

### Field-name check for tools

After adding the tools field, run the agent with a prompt that requires
reading a file (e.g. "read README.md and summarize"). If the model performs a
real read tool call (visible in stream-json as a tool_use for the file-read
tool), the field name is correct. If it again fakes the call, switch
`tools` → `allowedTools` (or vice versa) and repeat.
