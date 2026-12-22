#!/bin/sh
set -eu
umask 077
ENV_FILE=${1:-.env}
tmp=""
trap 'rm -f "$tmp"' EXIT

rand() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1"
  else
    od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'
  fi
}

if [ ! -f "$ENV_FILE" ]; then
  cp .env.example "$ENV_FILE"
  echo "created $ENV_FILE from .env.example"
fi
chmod 600 "$ENV_FILE"

for spec in POSTGRES_PASSWORD:24 JWT_SECRET:48 S3_ACCESS_KEY:10 S3_SECRET_KEY:32; do
  name=${spec%%:*}
  value=$(rand "${spec#*:}")
  if grep -q "^$name=." "$ENV_FILE"; then
    echo "kept $name (already set)"
  elif grep -q "^$name=" "$ENV_FILE"; then
    tmp=$(mktemp "$ENV_FILE.tmp.XXXXXX")
    awk -v n="$name" -v v="$value" 'BEGIN { FS = OFS = "=" } $0 == n "=" { print n, v; next } { print }' "$ENV_FILE" > "$tmp"
    cat "$tmp" > "$ENV_FILE" && rm -f "$tmp"
    echo "set $name"
  else
    echo "$name=$value" >> "$ENV_FILE"
    echo "added $name"
  fi
done
