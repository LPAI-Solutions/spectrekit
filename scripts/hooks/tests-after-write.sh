#!/bin/sh
# tests-after-write.sh — postToolUse hook (matcher: write), POSIX sh port
#
# After a file-writing tool writes to kit/ or apps/, checks whether a
# "test" script is defined in the nearest package.json and reports what
# command the agent should run.
#
# Non-blocking: exit 0 always.  STDOUT text is injected into agent context.

raw=$(cat)

# --- collect written paths -------------------------------------------------
paths=$(printf '%s' "$raw" | grep -oE '"path"[[:space:]]*:[[:space:]]*"[^"]*"' \
        | sed -e 's/^"path"[[:space:]]*:[[:space:]]*"//' -e 's/"$//' || true)
if [ -z "$paths" ]; then
    exit 0
fi

# Filter to kit/ or apps/ only
relevant=$(printf '%s\n' "$paths" | grep -E '(^|/)(kit|apps)/' || true)
if [ -z "$relevant" ]; then
    exit 0
fi

# --- find package.json upward from the first relevant file -----------------
# Without shell execution we walk the path string upward by stripping
# the last component and looking for the file through known locations.
first=$(printf '%s\n' "$relevant" | head -n 1)

# Get directory of the first file (strip filename).
dir=$(printf '%s' "$first" | sed 's|/[^/]*$||')

pkgjson=""
# Walk up max 5 levels looking for package.json.
remaining_dir="$dir"
for _ in 1 2 3 4 5; do
    candidate="${remaining_dir}/package.json"
    if [ -f "$candidate" ]; then
        pkgjson="$candidate"
        break
    fi
    # Strip last path component; stop if we're at root or empty.
    parent=$(printf '%s' "$remaining_dir" | sed 's|/[^/]*$||')
    if [ "$parent" = "$remaining_dir" ] || [ -z "$parent" ]; then
        break
    fi
    remaining_dir="$parent"
done

if [ -z "$pkgjson" ]; then
    # Also check repo root
    if [ -f "package.json" ]; then
        pkgjson="package.json"
    fi
fi

if [ -z "$pkgjson" ]; then
    printf '[tests-after-write] No package.json found above %s — skipping test run.\n' "$first"
    exit 0
fi

# --- extract test script from package.json (grep, no jq) ------------------
test_script=$(grep -oE '"test"[[:space:]]*:[[:space:]]*"[^"]*"' "$pkgjson" \
              | head -n 1 \
              | sed -e 's/"test"[[:space:]]*:[[:space:]]*"//' -e 's/"$//' || true)

if [ -z "$test_script" ] || printf '%s' "$test_script" | grep -qE '^echo.*no test'; then
    printf '[tests-after-write] No test script defined in %s — skipping test run.\n' "$pkgjson"
    exit 0
fi

printf '[tests-after-write] Files written to kit/ or apps/:\n'
printf '%s\n' "$relevant" | while IFS= read -r p; do
    printf '  • %s\n' "$p"
done
printf 'Test script found in %s: "%s"\n' "$pkgjson" "$test_script"
printf 'Please run: npm test  (or the equivalent for this project)\n'
exit 0
