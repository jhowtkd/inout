#!/usr/bin/env bash
# Validates the Caddy configuration that ships with the Hub, without issuing any certificate:
#   1. deploy/Caddyfile (own-proxy mode) loads with a public ACME e-mail and with "internal";
#   2. deploy/Caddyfile.host.example (existing-proxy mode) loads as a standalone Caddyfile;
#   3. both files set exactly the same security headers, in the site and in handle_errors (the error responses);
#   4. the Caddy image used here is the one pinned in docker-compose.prod.yml;
#   5. docs/deploy.md carries the host example verbatim, and both it and the guide say where that Caddy has to run
#      (127.0.0.1:3100 is the server only for a Caddy on the server or in a container with network_mode: host; in the
#      default Docker network it is the container of the Caddy itself and every request is a 502);
#   6. on the wire, with a real Caddy (certificates of its own internal CA, never ACME) in front of a web that answers and
#      is then stopped: the 200, the HTTP redirect and the 502 carry the security headers where they belong and never
#      announce the software (no Server, no Via, no X-Powered-By), and the log still says why the 502 happened
#      ("connection refused"): Caddy logs an error handled by handle_errors only at debug level, so the errors get a logger
#      of their own at that level. It has a NAME (log hub_errors, a global option in deploy/Caddyfile; the guide gives the
#      same lines for the Caddy of the host): a global `log { ... }` without a name does not add a logger, it REPLACES the
#      default one, and everything that is not an HTTP error leaves the log, "certificate obtained successfully" (which the
#      guide tells people to look for) and the access log of the other sites of that Caddy included. So the log must still
#      carry the certificate message in both modes, and in the host mode also the certificate and the access log of
#      another site that the same Caddy serves;
#   7. both files are formatted (`caddy fmt` changes nothing): otherwise Caddy prints "Caddyfile input is not formatted" at
#      every start, which the default log shows.
# `caddy validate` only loads and provisions the configuration: it never starts a server or contacts an ACME CA.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

CADDY_IMAGE="${CADDY_IMAGE:-caddy:2.11.9-alpine}"
OWN=deploy/Caddyfile
HOST=deploy/Caddyfile.host.example
# The lines for the global options block of a Caddy of the host (optional; docs/deploy.md and deploy/Caddyfile carry them
# verbatim): without them Caddy logs the cause of a 502 only at debug level. The logger is NAMED: a `log { ... }` without
# a name replaces the default logger of Caddy instead of adding one
HOST_LOG_OPTION=$'log hub_errors {\n\t\tinclude http.log.error\n\t\tlevel DEBUG\n\t}'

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

# `caddy fmt --diff` exits 1 when it would change the file. An unformatted Caddyfile makes Caddy warn at every start
for file in "$OWN" "$HOST"; do
  if out=$(docker run --rm -v "$PWD/$file:/etc/caddy/Caddyfile:ro" "$CADDY_IMAGE" caddy fmt --diff /etc/caddy/Caddyfile 2>&1); then
    echo "ok: $file está formatado (o caddy fmt não muda nada)"
  else
    grep -E '^[-+] ' <<<"$out" >&2 || true
    fail "$file não está formatado: o Caddy avisaria \"Caddyfile input is not formatted\" a cada partida (rode caddy fmt --overwrite)"
  fi
done

# The security headers are the contract of both modes: the lines of each `header { ... }` block must match line by line.
# The first block is the site's; the second sits in handle_errors and gives the error responses (the 502 of a stopped
# web) the same headers, because Caddy does not apply the first block to a response it generates itself
header_block() { awk -v want="$2" '$1 == "header" && $2 == "{" { seen++; inside = (seen == want); next } inside && $1 == "}" { inside = 0 } inside { $1 = $1; print }' "$1" | sort; } # <file> <n>
for file in "$OWN" "$HOST"; do
  grep -Eq '^\s+handle_errors \{$' "$file" || fail "$file precisa do bloco handle_errors (o 502 de uma web parada sairia sem cabeçalhos de segurança e com Server)"
  [ -n "$(header_block "$file" 1)" ] || fail "não achei o bloco header em $file"
  [ "$(header_block "$file" 1)" = "$(header_block "$file" 2)" ] || {
    diff <(header_block "$file" 1) <(header_block "$file" 2) >&2 || true
    fail "$file: o header de handle_errors difere do header do site"
  }
done
[ "$(header_block "$OWN" 1)" = "$(header_block "$HOST" 1)" ] || {
  diff <(header_block "$OWN" 1) <(header_block "$HOST" 1) >&2 || true
  fail "os cabeçalhos de segurança de $OWN e $HOST diferem"
}
echo "ok: mesmos cabeçalhos de segurança nos dois arquivos, no site e em handle_errors ($(header_block "$OWN" 1 | wc -l) linhas cada)"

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
# The block talks to 127.0.0.1, which is the server only where the Caddy shares the network of the server. Both places a
# person reads must say so, and the guide must never answer a 502 with "open the port of the web"
for file in "$HOST" docs/deploy.md; do
  grep -q 'network_mode: host' "$file" || fail "$file precisa dizer que o bloco do host só vale com o Caddy no próprio servidor ou com network_mode: host (na rede padrão do Docker, 127.0.0.1 é o contêiner do Caddy e dá 502)"
done
grep -q 'Não abra a porta da web' docs/deploy.md || fail "docs/deploy.md precisa avisar para não abrir a porta da web para contornar o 502 do Caddy em contêiner"
echo "ok: o bloco do host e o roteiro dizem onde o Caddy precisa rodar (no servidor ou com network_mode: host) e não mandam abrir a porta"
[[ $(<docs/deploy.md) == *"$HOST_LOG_OPTION"* ]] || fail "docs/deploy.md não traz o trecho de log do Caddy do host (HOST_LOG_OPTION, no começo de scripts/deploy/check-caddy.sh)"
[[ $(<"$OWN") == *"$HOST_LOG_OPTION"* ]] || fail "$OWN não traz as mesmas linhas de log de HOST_LOG_OPTION (no começo de scripts/deploy/check-caddy.sh): o trecho do roteiro, o do Caddyfile e o da prova precisam ser iguais"
echo "ok: o trecho de log (registro nomeado hub_errors) é o mesmo em docs/deploy.md, em $OWN e na prova abaixo"

# ---- on the wire --------------------------------------------------------------------------------------------------------
command -v curl >/dev/null || fail "curl não encontrado: a prova dos cabeçalhos fala com um Caddy de verdade"

# What the site promises, as "name: value" with the name in lower case, exactly as it must be on the wire
CONTRACT=(
  "strict-transport-security: max-age=31536000; includeSubDomains"
  "x-content-type-options: nosniff"
  "referrer-policy: strict-origin-when-cross-origin"
  "x-frame-options: DENY"
  "content-security-policy: frame-ancestors 'none'"
)
# What must never leave: each of these names the software
ANNOUNCES=(server via)

WIRE_ID="hubcaddy-$$"
WIRE_DIR=$(mktemp -d)
wire_stop() { # -v: the Caddy image declares VOLUMEs, which a plain rm would leave behind
  docker rm -fv "$WIRE_ID-web" "$WIRE_ID-proxy" "$WIRE_ID-net" >/dev/null 2>&1 || true
  docker network rm "$WIRE_ID" >/dev/null 2>&1 || true
}
wire_cleanup() {
  wire_stop
  rm -rf "$WIRE_DIR"
}
trap wire_cleanup EXIT

STATUS="" HEADERS="" PORT_HTTPS="" PORT_HTTP=""
# Sets STATUS and HEADERS (one "name: value" per line, names in lower case) for a request through the proxy
fetch() { # <http|https> <path>
  local port=$PORT_HTTPS
  [[ $1 == http ]] && port=$PORT_HTTP
  : >"$WIRE_DIR/headers"
  STATUS=$(curl -sk --max-time 10 --resolve "hub.localhost:$port:127.0.0.1" -D "$WIRE_DIR/headers" -o /dev/null -w '%{http_code}' "$1://hub.localhost:$port$2") || STATUS=000
  HEADERS=$(tr -d '\r' <"$WIRE_DIR/headers" | awk '/^[A-Za-z0-9-]+:/ { i = index($0, ":"); v = substr($0, i + 1); sub(/^[ \t]+/, "", v); print tolower(substr($0, 1, i - 1)) ": " v }')
}
shows() { grep -Fxq -- "$1" <<<"$HEADERS"; } # <"name: value">
announces_nothing() { # <label> [more names that must be absent]
  local label=$1 name
  shift
  for name in "${ANNOUNCES[@]}" "$@"; do
    ! grep -q "^$name:" <<<"$HEADERS" || fail "$label: o cabeçalho '$name' anuncia o software (veio: $(grep "^$name:" <<<"$HEADERS"))"
  done
}
has_contract() { # <label>
  local line
  for line in "${CONTRACT[@]}"; do
    shows "$line" || fail "$1: faltou o cabeçalho '$line' (vieram: $(tr '\n' '|' <<<"$HEADERS"))"
  done
}

await_log() { # <label> <grep -E pattern that must show up in the log of the proxy> <what its absence means>
  local tries=0
  until docker logs "$WIRE_ID-proxy" 2>&1 | grep -Eq -- "$2"; do
    tries=$((tries + 1))
    ((tries < 20)) || { docker logs "$WIRE_ID-proxy" 2>&1 | tail -5 >&2; fail "$1: o log do Caddy não traz /$2/ ($3)"; }
    sleep 0.5
  done
}

wire_check() { # <own|host>
  local mode=$1 caddyfile=$WIRE_DIR/Caddyfile web=(caddy respond --header "X-Powered-By: Next.js" --body '{"status":"ok","database":"up"}') proxy
  docker network create "$WIRE_ID" >/dev/null
  if [[ $mode == own ]]; then
    # modo (b): o Caddy do Compose, que fala com web:3000 pela rede; a web de mentira anuncia o Next (X-Powered-By)
    cp "$OWN" "$caddyfile"
    docker run -d --name "$WIRE_ID-web" --network "$WIRE_ID" --network-alias web "$CADDY_IMAGE" "${web[@]}" --listen :3000 >/dev/null
    docker run -d --name "$WIRE_ID-proxy" --network "$WIRE_ID" -p 127.0.0.1::80 -p 127.0.0.1::443 -v "$caddyfile:/etc/caddy/Caddyfile:ro" \
      -e APP_DOMAIN=hub.localhost -e CADDY_TLS=internal "$CADDY_IMAGE" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
    proxy=$WIRE_ID-proxy
  else
    # modo (a): o Caddy do host fala com 127.0.0.1:3100. O Caddyfile é o arquivo do roteiro; só o domínio é trocado, como o
    # roteiro manda, por um nome *.localhost (o Caddy usa a CA interna dele, e não o ACME). O contêiner "net" é dono da
    # rede e das portas; a web e o proxy entram nela, e 127.0.0.1:3100 é a web para o proxy
    # Another site that this Caddy already served before the Hub (with an access log, as many have) goes in the same file: the
    # lines of the guide must not take anything from it
    {
      printf '{\n\t%s\n}\n\n' "$HOST_LOG_OPTION"
      sed 's/hub\.example\.com/hub.localhost/g' "$HOST"
      printf '\noutro.localhost {\n\trespond "outro" 200\n\tlog\n}\n'
    } >"$caddyfile"
    docker run -d --name "$WIRE_ID-net" --network "$WIRE_ID" -p 127.0.0.1::80 -p 127.0.0.1::443 "$CADDY_IMAGE" sleep 3600 >/dev/null
    docker run -d --name "$WIRE_ID-web" --network "container:$WIRE_ID-net" "$CADDY_IMAGE" "${web[@]}" --listen 127.0.0.1:3100 >/dev/null
    docker run -d --name "$WIRE_ID-proxy" --network "container:$WIRE_ID-net" -v "$caddyfile:/etc/caddy/Caddyfile:ro" \
      "$CADDY_IMAGE" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
    proxy=$WIRE_ID-net
  fi
  PORT_HTTPS=$(docker port "$proxy" 443/tcp | head -n 1 | sed 's/.*://')
  PORT_HTTP=$(docker port "$proxy" 80/tcp | head -n 1 | sed 's/.*://')

  local tries=0
  until fetch https /api/health && [[ $STATUS == 200 ]]; do
    tries=$((tries + 1))
    ((tries < 60)) || { docker logs "$WIRE_ID-proxy" 2>&1 | tail -15 >&2; fail "$mode: o Caddy de teste não respondeu 200 em 30 s (último status: $STATUS)"; }
    sleep 0.5
  done
  has_contract "$mode, web no ar (200)"
  announces_nothing "$mode, web no ar (200)" x-powered-by
  echo "ok: $mode, web no ar: 200 com os ${#CONTRACT[@]} cabeçalhos de segurança, sem Server, Via nem X-Powered-By"

  # The log must still say that the certificate was obtained (the guide tells people to look for it after a deploy; the
  # certificate here is of the internal CA of Caddy: `tls internal` in the own mode, a *.localhost name in the host mode)
  local why_default="um log global SEM nome troca o registro padrão do Caddy e some tudo o que não é erro HTTP; use log hub_errors"
  await_log "$mode" '"logger":"tls.obtain","msg":"certificate obtained successfully","identifier":"hub.localhost"' "$why_default"
  echo "ok: $mode: o log do Caddy traz \"certificate obtained successfully\" de hub.localhost (emissor local)"
  if [[ $mode == own ]]; then
    ! docker logs "$WIRE_ID-proxy" 2>&1 | grep -q 'Caddyfile input is not formatted' || fail "own: o Caddy avisa que o Caddyfile não está formatado"
  else
    # The other site of the same Caddy: it answers, its certificate is in the log and so is its access log
    local other
    other=$(curl -sk --max-time 10 --resolve "outro.localhost:$PORT_HTTPS:127.0.0.1" "https://outro.localhost:$PORT_HTTPS/") || other=""
    [[ $other == outro ]] || fail "host: o outro site do mesmo Caddy deveria responder 'outro' (veio '$other')"
    await_log "host" '"logger":"tls.obtain","msg":"certificate obtained successfully","identifier":"outro.localhost"' "$why_default"
    await_log "host" '"logger":"http.log.access[^"]*","msg":"handled request".*"host":"outro.localhost[":]' "o log de acesso do outro site sumiu: $why_default"
    echo "ok: host: o outro site do mesmo Caddy segue com o certificado e o log de acesso no log (o trecho do roteiro não tira nada dele)"
  fi

  fetch http "/api/health?a=1&b=2"
  [[ $STATUS == 308 ]] || fail "$mode, redirecionamento: esperava 308, veio $STATUS"
  shows "location: https://hub.localhost/api/health?a=1&b=2" || fail "$mode, redirecionamento: o Location não mantém caminho e query (vieram: $(tr '\n' '|' <<<"$HEADERS"))"
  announces_nothing "$mode, redirecionamento (308)"
  echo "ok: $mode, redirecionamento de HTTP: 308 para o https com caminho e query, sem Server nem Via"

  docker stop "$WIRE_ID-web" >/dev/null
  fetch https /api/health
  [[ $STATUS == 502 ]] || fail "$mode, web parada: esperava 502, veio $STATUS"
  has_contract "$mode, web parada (502)"
  announces_nothing "$mode, web parada (502)"
  echo "ok: $mode, web parada: 502 com os ${#CONTRACT[@]} cabeçalhos de segurança (HSTS e nosniff entre eles), sem Server nem Via"
  # The cause of the 502 must still be in the log of the proxy: the line of the error logger, with the status and the
  # reason (connection refused on the loopback of the host; the name of a stopped container no longer resolves)
  tries=0
  until docker logs "$WIRE_ID-proxy" 2>&1 | grep -q '"logger":"http.log.error".*"status":502'; do
    tries=$((tries + 1))
    ((tries < 20)) || { docker logs "$WIRE_ID-proxy" 2>&1 | tail -5 >&2; fail "$mode, web parada: o log do Caddy não registra o 502 nem o motivo (handle_errors sozinho o deixaria só em nível debug)"; }
    sleep 0.5
  done
  echo "ok: $mode, web parada: o log do Caddy registra o 502 e o motivo: $(docker logs "$WIRE_ID-proxy" 2>&1 | grep '"logger":"http.log.error"' | grep '"status":502' | head -n 1 | sed 's/.*"msg":"\([^"]*\)".*/\1/')"
  wire_stop
}

wire_check own
wire_check host
