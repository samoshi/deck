#!/bin/sh
# canvas: the agent's side of the Deck canvas board. Installed by Deck next to
# the deck-canvas skill; talks to the deck that spawned this terminal.
base="http://127.0.0.1:${DECK_PORT:-__PORT__}/api/canvas"
if [ -z "$DECK_TERM_ID" ]; then echo "canvas: not in a deck terminal (DECK_TERM_ID is empty)" >&2; exit 2; fi
call() { curl -sS --fail-with-body -m "${limit:-10}" -H "x-deck-term: $DECK_TERM_ID" -H "accept: text/plain" "$@"; }
form() { method=$1; path=$2; shift 2; call -X "$method" "$base$path" "$@"; }
cmd=${1:-help}
[ $# -gt 0 ] && shift
case "$cmd" in
  set|add)
    src=${1:--}
    query=""; [ "$cmd" = add ] && query="?merge=1"
    call -X PUT -H "content-type: text/plain" --data-binary "@$src" "$base/board$query" ;;
  now|waiting|title)
    form PATCH /board --data-urlencode "$cmd=$*" ;;
  done|open|doing|blocked|drop)
    [ -n "$1" ] || { echo "usage: canvas $cmd ID" >&2; exit 2; }
    status=$cmd; [ "$cmd" = drop ] && status=dropped
    form PATCH "/items/$1" --data-urlencode "status=$status" ;;
  edit)
    [ -n "$1" ] || { echo "usage: canvas edit ID TEXT" >&2; exit 2; }
    id=$1; shift
    form PATCH "/items/$id" --data-urlencode "text=$*" ;;
  rm)
    [ -n "$1" ] || { echo "usage: canvas rm ID" >&2; exit 2; }
    call -X DELETE "$base/items/$1" ;;
  wait)
    secs=${1:-600}
    limit=$((secs + 15)) call "$base/events?wait=$secs" ;;
  events)
    call "$base/events" ;;
  show)
    if [ "$1" = "--all" ]; then call "$base/board?all=1"; else call "$base/board"; fi ;;
  adopt)
    [ -n "$1" ] || { echo "usage: canvas adopt TERM_ID (see canvas show --all)" >&2; exit 2; }
    call -X POST "$base/adopt?from=$1" ;;
  pin|unpin)
    [ -n "$1" ] || { echo "usage: canvas $cmd TITLE" >&2; exit 2; }
    pinned=1; [ "$cmd" = unpin ] && pinned=0
    call -X PATCH -G --data-urlencode "title=$*" --data-urlencode "pinned=$pinned" "$base/frames" ;;
  attach)
    [ -n "$1" ] && [ -n "$2" ] || { echo "usage: canvas attach TITLE FORMAT [FILE]" >&2; exit 2; }
    call -X POST -H "content-type: text/plain" -H "x-deck-title: $1" --data-binary "@${3:--}" "$base?format=$2"; echo ;;
  detach)
    [ -n "$1" ] || { echo "usage: canvas detach TITLE" >&2; exit 2; }
    call -X DELETE -G --data-urlencode "title=$*" "$base/frames" ;;
  clear)
    call -X DELETE "$base"; echo ;;
  *)
    cat <<'HELP'
canvas set [FILE]           post the whole board (stdin without FILE); items left out are dropped
canvas add [FILE]           merge items into the board, keep the rest
canvas now TEXT             what you are doing now          canvas waiting TEXT   what you wait on ("" clears)
canvas done|doing|open|blocked|drop ID                      canvas edit ID TEXT   canvas rm ID
canvas wait [SECONDS]       block until the user ticks, answers or replies (default 600); run it in the background
canvas events               everything the user did         canvas show [--all]   the board as text (--all: the user's items of every tab)
canvas adopt TERM_ID        take over another tab's open items for the user
canvas attach TITLE FORMAT [FILE]   a drawing tab (markdown, mermaid, svg, html, code, ascii, link)
canvas detach TITLE         remove one drawing tab          canvas pin|unpin TITLE   keep a reference tab
canvas clear                remove this tab's board and drawings
HELP
    ;;
esac
