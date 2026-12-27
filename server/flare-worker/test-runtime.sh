#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
WRANGLER_SEND_METRICS=false ./node_modules/.bin/wrangler dev local-test.mjs --local --var GEMINI_DAILY:2 --port 18732 --persist-to "$tmp" >"$tmp/log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..50}; do
  grep -q 'Ready on' "$tmp/log" && break
  sleep 1
done
grep -q 'Ready on' "$tmp/log" || { tail "$tmp/log"; exit 1; }
for expected in 200 200 429; do
  actual=$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"text":"hello","context":"{}"}' http://127.0.0.1:18732/v1/gemini)
  echo "Expected $expected, got $actual"
  test "$actual" = "$expected"
done
curl -fsS -H 'Content-Type: application/json' -H 'X-Veena-Install: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' -d '{}' http://127.0.0.1:18732/v1/usage |node -e 'const data=JSON.parse(require("fs").readFileSync(0)); console.log(data);require("assert").deepStrictEqual(data,{remaining:150})'
