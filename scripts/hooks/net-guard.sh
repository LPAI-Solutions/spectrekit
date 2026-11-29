#!/bin/sh
# net-guard.sh — preToolUse hook (matcher: write), POSIX sh port of net-guard.js
#
# Reads the tool event from STDIN. When the write target is inside kit/ or
# apps/, scans the content being written for network calls to any origin
# that is NOT on the allowlist from .kiro/steering/privacy.md.
#
# Exit 0  -> allow
# Exit 2  -> block (STDERR is returned to the LLM)
#
# Fail-open policy: if the event cannot be parsed or the content cannot be
# located, the hook allows the write and prints a warning (same policy as
# the previous Node version).

# Allowlist from .kiro/steering/privacy.md: Hugging Face model CDN plus
# the site's own origin (relative URLs carry no origin at all).
ALLOWLIST='huggingface\.co|hf\.co'

raw=$(cat)

# --- extract the content being written (fail-open) -------------------------
# The event is one line of JSON.  Take everything after the "content" key's
# opening quote; URLs and hostnames survive JSON escaping (\/ -> /).
body=$(printf '%s' "$raw" | sed -n 's/.*"content"[[:space:]]*:[[:space:]]*"//p')
if [ -z "$body" ]; then
    body=$(printf '%s' "$raw" | sed -n 's/.*"newStr"[[:space:]]*:[[:space:]]*"//p')
fi
if [ -z "$body" ]; then
    echo "[net-guard] WARNING: could not locate write content in hook event" >&2
    exit 0
fi
# Unescape the JSON escapes that matter for URL/host matching.
body=$(printf '%s' "$body" | sed -e 's#\\/#/#g' -e 's/\\"/"/g' -e 's/\\\\/\\/g')

# --- collect the write target paths ---------------------------------------
paths=$(printf '%s' "$raw" | grep -oE '"path"[[:space:]]*:[[:space:]]*"[^"]*"' \
        | sed -e 's/^"path"[[:space:]]*:[[:space:]]*"//' -e 's/"$//' || true)
if [ -z "$paths" ]; then
    echo "[net-guard] WARNING: no path in hook event, allowing" >&2
    exit 0
fi

# Path gate: only kit/ and apps/ are guarded (matches ./kit/, /abs/.../kit/).
gated=$(printf '%s\n' "$paths" | grep -E '(^|/)(kit|apps)/' || true)
if [ -z "$gated" ]; then
    exit 0
fi

# --- find suspicious network references ------------------------------------
# Any absolute http/https URL ...
urls=$(printf '%s' "$body" | grep -oE 'https?://[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+' || true)
# ... plus known CDN hostnames even when referenced without a scheme.
hosts=$(printf '%s' "$body" | grep -oE \
    '(cdn\.jsdelivr\.net|jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|stackpath\.bootstrapcdn\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|code\.jquery\.com|use\.fontawesome\.com)' \
    || true)

# Filter out allowlisted origins, drop empties, deduplicate.
violations=$(printf '%s\n%s\n' "$urls" "$hosts" \
    | grep -vE "($ALLOWLIST)" \
    | grep -E 'https?://|^[a-z0-9.-]+\.[a-z]' \
    | grep -vE '^[[:space:]]*$' \
    | sort -u || true)

if [ -z "$violations" ]; then
    exit 0
fi

# --- block -------------------------------------------------------------------
{
    echo "🚫 net-guard BLOCKED: code being written calls a network origin not on the SpectreKit allowlist."
    echo "Allowed origins: huggingface.co, hf.co, and the site's own origin (relative URLs)."
    echo "Violations found:"
    for f in $gated; do
        echo "  File: $f"
    done
    printf '%s\n' "$violations" | while IFS= read -r v; do
        [ -n "$v" ] || continue
        echo "    • $(printf '%.120s' "$v")"
    done
    echo ""
    echo "Fix: use only relative paths or self-hosted assets."
    echo "If this origin must be added, update .kiro/steering/privacy.md and the allowlist in scripts/hooks/net-guard.sh first."
} >&2
exit 2
