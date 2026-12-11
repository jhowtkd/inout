#!/usr/bin/env bash
# Validates the Caddy configuration that ships with the Hub, without issuing any certificate:
#   1. deploy/Caddyfile (own-proxy mode) loads with a public ACME e-mail and with "internal";
#   2. deploy/Caddyfile.host.example (existing-proxy mode) loads as a standalone Caddyfile;
#   3. both files set exactly the same security headers;
#   4. the Caddy image used here is the one pinned in docker-compose.prod.yml;
#   5. docs/deploy.md carries the host example verbatim.
# `caddy validate` only loads and provisions the configuration: it never starts a server or contacts an ACME CA.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

CADDY_IMAGE="${CADDY_IMAGE:-caddy:2.11.9-alpine}"
OWN=deploy/Caddyfile
HOST=deploy/Caddyfile.host.example

fail() { echo "FALHA: $*" >&2; exit 1; }

grep -qF "image: $CADDY_IMAGE" docker-compose.prod.yml \
  || fail "a imagem do Caddy deste script ($CADDY_IMAGE) não é a fixada em docker-compose.prod.yml"

validate() { # <caddyfile> <label> [docker -e flags...]
  local file=$1 label=$2
  shift 2
  if out=$(docker run --rm "$@" -v "$PWD/$file:/etc/caddy/Caddyfile:ro" "$CADDY_IMAGE" \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1); then
    echo "ok: $label"
  else
    echo "$out" >&2
    fail "$label: o Caddy recusou a configuração"
  fi
}

validate "$OWN" "$OWN com e-mail ACME" -e APP_DOMAIN=hub.example.com -e CADDY_TLS=ops@example.com
validate "$OWN" "$OWN com certificado interno (ensaio)" -e APP_DOMAIN=hub.localhost -e CADDY_TLS=internal
validate "$HOST" "$HOST como Caddyfile próprio"

# The security headers are the contract of both modes: the block inside `header { ... }` must match line by line
headers_of() { awk '$1 == "header" && $2 == "{" { inside = 1; next } inside && $1 == "}" { inside = 0 } inside { $1 = $1; print }' "$1" | sort; }
own_headers=$(headers_of "$OWN")
host_headers=$(headers_of "$HOST")
[ -n "$own_headers" ] || fail "não achei o bloco header em $OWN"
[ "$own_headers" = "$host_headers" ] || {
  diff <(echo "$own_headers") <(echo "$host_headers") >&2 || true
  fail "os cabeçalhos de segurança de $OWN e $HOST diferem"
}
echo "ok: mesmos cabeçalhos de segurança nos dois arquivos ($(echo "$own_headers" | wc -l) linhas)"

# The HTTP -> HTTPS redirect is an explicit block in both, so that it also leaves without the Server header
for file in "$OWN" "$HOST"; do
  if ! { grep -Eq '^http://' "$file" && grep -Eq '^\s+redir https://.*\{uri\} 308$' "$file" && grep -Eq '^\s+header -Server$' "$file"; }; then
    fail "$file precisa do bloco http:// com header -Server e redir ... 308"
  fi
done
echo "ok: redirecionamento de HTTP explícito (308, sem Server) nos dois arquivos"

# The block the deploy guide tells people to paste is the validated file, not a copy that drifted
if [[ $(<docs/deploy.md) != *"$(<"$HOST")"* ]]; then
  fail "docs/deploy.md não traz o conteúdo exato de $HOST (copie o arquivo para o bloco da seção do modo (a))"
fi
echo "ok: docs/deploy.md traz $HOST sem alterações"
