#!/bin/sh
# docs-on-stop.sh — stop hook, POSIX sh port of docs-on-stop.js
#
# Fires at the end of every assistant turn. Checks whether any spec,
# steering, agent, or hook files were recently modified (mtime within the
# last 10 minutes), and if so prints a reminder to update README.md and
# docs/kiro-build-log.md.
#
# Non-blocking: exit 0 always.  STDOUT added to agent context.

# Watched project areas (relative to repo root, where the hook runs).
WATCHED='.kiro/steering .kiro/specs .kiro/agents .kiro/hooks'

recent=$(find $WATCHED -type f -mmin -10 2>/dev/null || true)

if [ -z "$recent" ]; then
    exit 0
fi

{
    echo "📚 docs reminder: steering, specs, or hooks changed recently:"
    printf '%s\n' "$recent"
    echo ""
    echo "If this turn actually changed specs/steering/hooks (not just read them):"
    echo "  1. update README.md (modes, privacy claims, folder map), and"
    echo "  2. add an entry to docs/kiro-build-log.md describing the change."
    echo "If this turn only read these files, no doc update is needed."
} 
exit 0
