#!/bin/sh
# secret-guard.sh — preToolUse hook (matcher: write), POSIX sh port of secret-guard.js
#
# Scans content about to be written for secrets: API keys, tokens, AWS keys,
# GitHub/GitLab tokens, JWTs, and PEM private-key headers.
#
# E-mail and phone patterns are NOT blocked when the target path is a
# .md / LICENSE / CHANGELOG file (same exemption as the Node version).
#
# Exit 0  -> allow
# Exit 2  -> block (STDERR is returned to the LLM)
#
# Fail-open policy: unparseable events are allowed with a warning.

raw=$(cat)

# --- extract content -------------------------------------------------------
body=$(printf '%s' "$raw" | sed -n 's/.*"content"[[:space:]]*:[[:space:]]*"//p')
if [ -z "$body" ]; then
    body=$(printf '%s' "$raw" | sed -n 's/.*"newStr"[[:space:]]*:[[:space:]]*"//p')
fi
if [ -z "$body" ]; then
    echo "[secret-guard] WARNING: could not locate write content in hook event" >&2
    exit 0
fi
body=$(printf '%s' "$body" | sed -e 's#\\/#/#g' -e 's/\\"/"/g' -e 's/\\n/
/g' -e 's/\\\\/\\/g')

# --- extract paths ---------------------------------------------------------
paths=$(printf '%s' "$raw" | grep -oE '"path"[[:space:]]*:[[:space:]]*"[^"]*"' \
        | sed -e 's/^"path"[[:space:]]*:[[:space:]]*"//' -e 's/"$//' || true)

# Documentation paths (.md / LICENSE / CHANGELOG / AUTHORS) are exempt from
# the e-mail and phone patterns.  If even one target path is non-exempt,
# apply the full pattern set to the whole content.
exempt_path=0
if [ -n "$paths" ]; then
    non_exempt=$(printf '%s\n' "$paths" \
        | grep -ivE '(LICENSE|LICENCE|AUTHORS|CHANGELOG|\.md$)' || true)
    if [ -z "$non_exempt" ]; then
        exempt_path=1
    fi
fi

# --- pattern set (each match is redacted to its first 6 chars) -------------
add_hit() {
    # $1 = label, $2 = matched text
    snippet=$(printf '%.6s' "$2")
    HIT="    • ${1}: ${snippet}***REDACTED***"
}

hits=""
record() {
    [ -n "$HIT" ] || return 0
    if [ -z "$hits" ]; then
        hits=$HIT
    else
        hits=$(printf '%s\n%s' "$hits" "$HIT")
    fi
}

HIT=""
m=$(printf '%s' "$body" \
    | grep -oiE '(api[_-]?key|access[_-]?token|secret[_-]?key|auth[_-]?token|bearer|password|passwd|credentials?|private[_-]?key)[[:space:]]*[:=][[:space:]]*'"'"'?"?[A-Za-z0-9/+_.=-]{20,}' \
    || true)
if [ -n "$m" ]; then add_hit "API key / token" "$m"; record; fi

HIT=""
m=$(printf '%s' "$body" \
    | grep -oE '\b(AKIA|ASIA|AROA|AIDA|ANPA|ANVA|AIPA)[A-Z0-9]{16}\b' \
    || true)
if [ -n "$m" ]; then add_hit "AWS access key" "$m"; record; fi

HIT=""
m=$(printf '%s' "$body" \
    | grep -oiE '(aws[_-]?secret|secret[_-]?access[_-]?key)[[:space:]]*[:=][[:space:]]*'"'"'?"?[A-Za-z0-9/+=]{40}' \
    || true)
if [ -n "$m" ]; then add_hit "AWS secret key" "$m"; record; fi

HIT=""
m=$(printf '%s' "$body" \
    | grep -oE '\b(ghp_|gho_|ghu_|ghs_|ghr_|glpat-)[A-Za-z0-9_-]{20,}\b' \
    || true)
if [ -n "$m" ]; then add_hit "GitHub / GitLab token" "$m"; record; fi

HIT=""
m=$(printf '%s' "$body" \
    | grep -oE '\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b' \
    || true)
if [ -n "$m" ]; then add_hit "JWT" "$m"; record; fi

HIT=""
m=$(printf '%s' "$body" \
    | grep -oE -- '-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----' \
    || true)
if [ -n "$m" ]; then add_hit "Private key PEM block" "$m"; record; fi

if [ "$exempt_path" -eq 0 ]; then
    HIT=""
    m=$(printf '%s' "$body" \
        | grep -oiE '\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b' \
        | grep -ivE '@(example\.com|test\.com|spectrekit\.)' \
        || true)
    if [ -n "$m" ]; then add_hit "E-mail address" "$m"; record; fi

    HIT=""
    # Phone numbers.  Digit runs of 11+ (timestamps, long numbers) are
    # masked first — the JS version used (?<!\d)(?!\d) lookarounds, which
    # grep -E cannot express; masking achieves the same effect.
    m=$(printf '%s' "$body" | sed -E 's/[0-9]{11,}/LONGNUM/g' \
        | grep -oE '(\+?1[[:space:].-]?)?(\(?[0-9]{3}\)?[[:space:].-]?[0-9]{3}[[:space:].-]?[0-9]{4})' \
        || true)
    if [ -n "$m" ]; then add_hit "Phone number" "$m"; record; fi
fi

# --- decide ----------------------------------------------------------------
hits=$(printf '%s\n' "$hits" | grep -v '^[[:space:]]*$' | sort -u || true)
if [ -z "$hits" ]; then
    exit 0
fi

# --- block -----------------------------------------------------------------
{
    echo "🚫 secret-guard BLOCKED: possible secrets detected in content about to be written."
    echo ""
    if [ -n "$paths" ]; then
        for p in $paths; do
            echo "  File: $p"
        done
    else
        echo "  File: (unknown)"
    fi
    printf '%s\n' "$hits"
    echo ""
    echo "If this is a false positive (e.g. example data), replace the value with a"
    echo "placeholder (e.g. YOUR_API_KEY_HERE) and confirm before rewriting."
    echo "Real personal data must not be committed to this repository."
} >&2
exit 2
