#!/usr/bin/env bash
# Resume a deck manager whose tab was closed (deck restart, install, crash):
# the conversation comes back with deck's tools at this tab's address.
# Run it in a deck tab, in the folder the manager ran in:
#   bash /mnt/e/Main/Programming/deck/scripts/resume-manager.sh <session-id>
set -euo pipefail
id="${1:?give the manager session id}"
: "${DECK_PORT:?run this inside a deck tab}" "${DECK_TERM_ID:?run this inside a deck tab}"
here="$(cd "$(dirname "$0")/.." && pwd)"
prompt="$(python3 "$here/scripts/manager-prompt.py" "$here/src/main/managers.ts")"
config="{\"mcpServers\":{\"deck\":{\"type\":\"http\",\"url\":\"http://127.0.0.1:${DECK_PORT}/api/mcp/term/${DECK_TERM_ID}\"}}}"
exec claude --resume "$id" --mcp-config "$config" --allowedTools mcp__deck --append-system-prompt "$prompt"
