# Deploy do Hub numa VPS

Roteiro para quem vai colocar o Hub no ar. O repositório é público: **nada de segredo, domínio real ou dado de cliente
entra nele**. Todos os valores abaixo são fictícios (`hub.example.com`, `ops@example.com`, `troque-esta-senha`); troque
pelos seus no `.env` do servidor, que nunca é commitado.

Tudo o que aparece aqui como "conferido" foi rodado numa pilha de teste (Docker Compose 5.3.1, certificado interno do
Caddy, Google e Nekt nunca chamados). Os comandos de preparo da VPS (seção 2) são **exemplos para Ubuntu LTS**:
ajuste ao seu provedor. O `pnpm verify` também foi conferido com o Compose 2.40.3 e com o 2.24.4, o mínimo.

- [1. Escolha o modo de publicar](#1-escolha-o-modo-de-publicar)
- [2. Preparar a VPS](#2-preparar-a-vps-exemplo-ubuntu-lts)
- [3. Primeiro deploy](#3-primeiro-deploy)
- [4. Modo (a): o Caddy que já existe no servidor](#4-modo-a-o-caddy-que-já-existe-no-servidor)
- [5. Modo (b): o proxy do Compose](#5-modo-b-o-proxy-do-compose)
- [6. Login com Google](#6-login-com-google)
- [7. Nekt](#7-nekt)
- [8. Atualizar](#8-atualizar)
- [9. Backup e restauração](#9-backup-e-restauração)
- [10. Cópia externa do backup (Google Drive, cifrada)](#10-cópia-externa-do-backup-google-drive-cifrada)
- [11. Mudar de servidor, parar e voltar](#11-mudar-de-servidor-parar-e-voltar)
- [12. Problemas comuns](#12-problemas-comuns)

## 1. Escolha o modo de publicar

A web do Hub nunca fica exposta sozinha: ela só ouve em `127.0.0.1:WEB_PORT` do servidor e quem a publica é um proxy
com TLS. O banco **nunca** publica porta. Há dois modos, e a única diferença nos comandos é uma linha do `.env`.

| | (a) padrão: atrás de um proxy que já existe | (b) proxy próprio |
| --- | --- | --- |
| Quando usar | O servidor já tem um Caddy (ou outro proxy) nas portas 80/443 servindo outros sites; o proxy precisa estar no próprio servidor ou num contêiner com `network_mode: host` (seção 4) | O servidor é só do Hub, ou as portas 80/443 estão livres |
| O que o Compose sobe | `db`, `migrate`, `web`, `worker`, `backup` | o mesmo, mais o `proxy` (Caddy 2.11.9) |
| Portas publicadas no servidor | só `127.0.0.1:WEB_PORT` (a web) | `80`, `443` e `443/udp` (o proxy) e `127.0.0.1:WEB_PORT` (a web) |
| TLS e redirecionamento de HTTP | no Caddy do host (seção 4) | no `proxy` do Compose (seção 5) |
| Ativação | nada (é o padrão) | `COMPOSE_PROFILES=proxy` no `.env` |

Nos dois modos o banco não tem porta no host e a web só existe no loopback. No (b) a porta de loopback da web continua
aberta (só o próprio servidor a alcança) para você testar `/api/health` sem passar pelo proxy; o Caddy do Compose fala
com a web pela rede interna `edge` e não a usa.

O primeiro deploy (provisório) usa o **modo (a)**: o servidor já tem Caddy no host, e a porta `3000` já é de outro
serviço, por isso o exemplo usa `WEB_PORT=3100`.

## 2. Preparar a VPS (exemplo, Ubuntu LTS)

> **Exemplo.** Não foi rodado contra o seu provedor. Em servidor que já tem tudo isto (como o do primeiro deploy), só
> confira cada item e pule o resto.

### 2.1 Usuário sem root para o deploy

```bash
# como root (ou com sudo), uma vez
adduser deploy              # a senha serve só para o sudo; o SSH por senha será desligado abaixo
usermod -aG sudo deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
# cole a chave PÚBLICA do seu notebook em /home/deploy/.ssh/authorized_keys (modo 600, dono deploy)
```

### 2.2 SSH só com chave e sem login de root

O `sshd` usa o **primeiro** valor que lê, e lê os arquivos de `sshd_config.d/` em ordem alfabética: o nome do arquivo
começa com `00-` para valer antes de um `50-cloud-init.conf` que ligue a senha.

```bash
sudo tee /etc/ssh/sshd_config.d/00-hub.conf >/dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -E '^(permitrootlogin|passwordauthentication) '   # deve mostrar "no" nos dois
```

**Antes de fechar a sessão atual**, abra um segundo terminal e entre como `deploy` com a chave.

### 2.3 Firewall só com 22, 80 e 443

```bash
sudo ufw default deny incoming &&
sudo ufw default allow outgoing &&
sudo ufw allow 22/tcp &&          # antes do enable, ou você se tranca para fora
sudo ufw allow 80/tcp &&
sudo ufw allow 443/tcp &&
sudo ufw allow 443/udp &&         # só no modo (b), para HTTP/3 (opcional)
sudo ufw enable &&
sudo ufw status verbose
```

Os comandos estão encadeados com `&&` de propósito: se a regra do SSH falhar, o `ufw enable` não roda e você não se
tranca para fora.

**O UFW não protege portas publicadas pelo Docker**: o Docker escreve as próprias regras de iptables e elas passam na
frente. Por isso o Compose do Hub só publica o necessário (a web no loopback e, no modo (b), o proxy). Confira sempre
o que de fato escuta:

```bash
sudo ss -ltnup | grep -E ':(80|443|3100|5432)\b'
```

### 2.4 Atualizações automáticas de segurança

```bash
sudo apt update && sudo apt install -y unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades      # responda "Sim"
systemctl status unattended-upgrades --no-pager | head -3
```

Atualização de kernel pede reinício. Os contêineres voltam sozinhos (`restart: unless-stopped`), mas o Docker precisa
subir no boot: `sudo systemctl enable docker`.

### 2.5 Docker e o plugin Compose

O Compose precisa ser **2.24.4 ou mais novo**. As tags `!reset` e `!override` do `docker-compose.prod.yml` existem
desde a 2.24.0, mas a **2.24.0 repete a porta da web** (a mesma `127.0.0.1:WEB_PORT` sai duas vezes na configuração, e 3
dos 34 testes do Compose de produção falham nela); a 2.24.4 é a mais antiga conferida e passa. **Versões testadas:
2.24.4, 2.40.3 e 5.3.1**, todas com `pnpm verify`; as anteriores à 2.24.4 não são suportadas.

```bash
# Instalação oficial para Ubuntu (docs.docker.com/engine/install/ubuntu); resumo:
sudo apt update && sudo apt install -y ca-certificates curl &&
sudo install -m 0755 -d /etc/apt/keyrings &&
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc &&
sudo chmod a+r /etc/apt/keyrings/docker.asc &&
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null &&
sudo apt update && sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin &&
sudo usermod -aG docker deploy &&     # vale no próximo login
docker compose version                # confira: 2.24.4 ou mais novo
```

Quem está no grupo `docker` tem poder de root na máquina: só o usuário de deploy entra nele, e a chave SSH dele é
protegida como a de um administrador.

## 3. Primeiro deploy

Rode tudo **dentro da pasta do repositório**, como o usuário `deploy`: é de lá que o Compose lê o `.env`.

### 3.1 Clonar

```bash
git clone <URL-do-repositório> hub && cd hub &&
git switch main        # ou a tag/commit que você vai publicar
```

Os comandos deste roteiro usam `~/hub`, a pasta que o `git clone` acima cria numa instalação nova. **Na VPS que está em
produção hoje o checkout é `~/hub-prod`** (o projeto do Compose continua `hub`): lá, troque `cd ~/hub` por
`cd ~/hub-prod`. Em dúvida, `docker compose ls` mostra a pasta que está no ar, na coluna `CONFIG FILES`.

### 3.2 Criar o `.env`

```bash
cp .env.production.example .env &&
chmod 600 .env &&
${EDITOR:-nano} .env
```

Troque, no mínimo:

| Variável | O que pôr |
| --- | --- |
| `APP_DOMAIN` | o domínio do Hub, só o nome (`hub.example.com`), sem `https://` nem barra |
| `WEB_PORT` | uma porta **livre** do loopback (`3100`). Confira com `ss -ltn`: a `3000` costuma estar ocupada |
| `PGPASSWORD` | `openssl rand -hex 24` (hexadecimal, para não ter `$` nem aspas) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_ALLOWED_DOMAIN` | os do cliente OAuth (seção 6) e o domínio do Workspace (ou os domínios, separados por vírgula) |
| `BACKUP_DIR`, `BACKUP_UID`, `BACKUP_GID` | a pasta de backups (3.3) e o `id -u` / `id -g` de quem é dono dela |
| `NEKT_API_KEY` | pode ficar vazia agora; veja a seção 7 |
| modo (b) apenas | `COMPOSE_PROFILES=proxy` (tire o `#`) e `ACME_EMAIL` |

O `.env` também traz `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` (e, no modo (b), `COMPOSE_PROFILES=proxy`):
é isso que faz um `docker compose ...` simples, em toda esta página, usar a sobreposição de produção, sem repetir
`-f docker-compose.yml -f docker-compose.prod.yml`. **Não apague essa linha:** sem ela só vale o arquivo de
desenvolvimento, que publica o banco em `127.0.0.1:5432` e não tem backup nem proxy.

Três armadilhas do Compose com o `.env`:

- **Não ponha `$` nem aspas** nos valores: o Compose interpreta o `$`.
- **Variável exportada no shell vence o `.env`.** Se `PGPASSWORD`, `APP_DOMAIN` etc. estiverem exportadas na sua
  sessão, o Compose usa o valor do shell. Confira com `env | grep -E '^(PG|APP_|GOOGLE_|BACKUP_|WEB_)'`.
- `APP_URL` **não existe** no `.env` de produção: o Compose a monta como `https://${APP_DOMAIN}`.

Confira o que o Compose vai usar (o `config` falha com uma mensagem clara se faltar uma variável obrigatória):

```bash
docker compose config -q && echo "configuração válida"
# as portas que cada serviço vai publicar no servidor (serviço, endereço, porta do servidor, porta do contêiner)
docker compose config --format json | python3 -c 'import json,sys; [print(n, p.get("host_ip","0.0.0.0"), p["published"], "->", p["target"], p["protocol"]) for n,s in json.load(sys.stdin)["services"].items() for p in s.get("ports", [])]'
```

No modo (a) a única linha é `web 127.0.0.1 3100 -> 3000 tcp`: a web, só no loopback, e nada para o banco. No modo (b)
aparecem também `proxy 0.0.0.0 80`, `proxy 0.0.0.0 443` (tcp) e `proxy 0.0.0.0 443` (udp).

### 3.3 Pasta de backups

```bash
sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 700 /srv/hub-backups     # o BACKUP_DIR do .env
id -u; id -g                                                              # os valores de BACKUP_UID e BACKUP_GID
```

O serviço de backup roda com esse uid/gid, para os arquivos nascerem do seu usuário (modo 600), prontos para copiar e
restaurar sem `sudo`. Sem a pasta, o Compose se recusa a criar o contêiner (`bind source path does not exist`) em vez
de criar uma de root, onde o backup não conseguiria gravar.

### 3.4 DNS

No painel do seu DNS, um registro `A` (e `AAAA`, se a VPS tem IPv6) de `hub.example.com` para o IP da VPS:

```bash
dig +short hub.example.com        # deve mostrar o IP da VPS
```

No modo (b) o DNS tem de estar certo **antes** de subir: é o que o Let's Encrypt valida.

### 3.5 Subir

```bash
docker compose up -d --build --wait
docker compose ps
```

Em instalação nova o `--wait` espera todos ficarem `healthy`; o `backup` também (ele faz o primeiro backup na partida,
já com o esquema, porque espera o `migrate`). No modo (a) siga para a seção 4 e volte aqui.

### 3.6 Conferir

```bash
# a web, pelo loopback (não passa pelo proxy); troque 3100 pelo seu WEB_PORT
curl -fsS http://127.0.0.1:3100/api/health        # {"status":"ok","database":"up"}

# pelo domínio, com o certificado verificado
curl -sSI https://hub.example.com/api/health
```

A resposta HTTPS tem de trazer: `strict-transport-security`, `x-content-type-options: nosniff`, `referrer-policy`,
`x-frame-options: DENY` e `content-security-policy: frame-ancestors 'none'`, e **não** trazer `server`, `via` nem
`x-powered-by` (os dois primeiros anunciam o Caddy; o último, o Next). O mesmo vale para o 502 de quando a web está
parada: sai com os cinco cabeçalhos de segurança e sem `server` nem `via`. O redirecionamento:

```bash
curl -sI "http://hub.example.com/api/health?a=1"   # HTTP/1.1 308 + Location: https://hub.example.com/api/health?a=1
```

O certificado:

```bash
echo | openssl s_client -connect hub.example.com:443 -servername hub.example.com 2>/dev/null \
  | openssl x509 -noout -issuer -subject -dates
docker compose logs proxy | grep -i "certificate obtained"        # modo (b); no (a): journalctl -u caddy
```

O batimento do worker (ele grava o instante a cada 30 s e fica `healthy` se o último tem menos de 90 s):

```bash
docker compose ps worker                           # "(healthy)"
docker compose logs --tail 3 worker                # "worker alive at 2026-..."
```

O backup:

```bash
docker compose ps backup                           # "(healthy)"
ls -l /srv/hub-backups                             # hub-AAAAMMDD-HHMMSS.dump, modo -rw-------
docker compose logs backup | tail
```

Entre em `https://hub.example.com` com uma conta do Workspace. **O primeiro acesso não é admin**; dê o papel a quem
vai configurar (tipos de atividade e frentes são só do admin):

```bash
docker compose run --rm migrate node dist/auth/role-cli.js voce@example.com admin
```

Dois avisos aparecem sozinhos num servidor novo e **não são defeito**: "Coleta do Meta Ads sem chave da Nekt" (enquanto
`NEKT_API_KEY` está vazia, a rodada registra a falha de configuração e não chama a rede) e, se o primeiro deploy foi
depois das 8h30 de um dia útil, "A rotina do agente não rodou". Os dois somem com a chave e a próxima rodada.

## 4. Modo (a): o Caddy que já existe no servidor

Cole o bloco abaixo **no fim do Caddyfile do host** (no pacote `caddy` do Ubuntu é `/etc/caddy/Caddyfile`; se o seu
importa uma pasta de sites, crie um arquivo lá). Troque o domínio nos dois blocos e a porta (`3100`) se mudou o
`WEB_PORT`. O TLS fica por conta do Caddy do host, que já tem a conta ACME dele. É o conteúdo de
`deploy/Caddyfile.host.example`, que o CI valida.

**Onde o seu Caddy roda decide se o bloco funciona.** O `reverse_proxy 127.0.0.1:3100` fala com a porta que o Compose
publica no loopback **do servidor**. Isso vale quando o Caddy:

- roda no próprio servidor (o pacote `caddy` do Ubuntu, com systemd); ou
- roda num contêiner com `network_mode: host` (`docker run --network host`), que usa a rede do servidor.

Num contêiner na rede padrão do Docker, `127.0.0.1` é o **próprio contêiner** do Caddy, onde nada escuta na 3100: todo
pedido dá **502** (conferido com o Caddy 2.11.9: o mesmo bloco deu 502 na rede padrão, com `dial tcp 127.0.0.1:3100:
connect: connection refused` no log, e 200 com `network_mode: host`). **Não abra a porta da web para a rede (`0.0.0.0` ou
o IP do servidor) para contornar:** ela ficaria sem TLS e sem os cabeçalhos de segurança, na frente do login. Se o seu
Caddy roda em Docker, passe-o para `network_mode: host`; se isso não for possível, a outra saída que não abre porta é pôr
o contêiner do Caddy na rede `edge` do Hub (`docker network ls` mostra `<pasta>_edge`) e apontar o `reverse_proxy` para
`web:3000`, como faz o `deploy/Caddyfile` do modo (b). Combine isso antes com quem cuida do servidor.

```caddy
# Bloco de site para o Caddyfile do HOST (modo "atrás de proxy existente"): cole no Caddyfile que já serve
# os outros sites. Troque o domínio (nos dois blocos); 3100 é o WEB_PORT do .env do Hub. O TLS fica com o Caddy do host.
#
# ONDE ESTE CADDY RODA: 127.0.0.1:3100 é a porta que o Compose publica no loopback do SERVIDOR. Só serve se este Caddy roda
# no próprio servidor (o pacote caddy, com systemd) ou num contêiner com network_mode: host. Num contêiner na rede padrão
# do Docker, 127.0.0.1 é o próprio contêiner do Caddy e todo pedido dá 502. Não abra a porta da web para a rede para
# contornar: veja a seção 4 de docs/deploy.md.

# Redirecionamento de HTTP para HTTPS (308, mantendo caminho e query). Explícito, e não o automático do Caddy,
# só para a resposta também sair sem o cabeçalho Server: o automático não passa pelos blocos do site
http://hub.example.com {
	header -Server
	redir https://hub.example.com{uri} 308
}

hub.example.com {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		X-Frame-Options "DENY"
		Content-Security-Policy "frame-ancestors 'none'"
		-Server
		-Via
	}

	reverse_proxy 127.0.0.1:3100 {
		header_down -X-Powered-By
	}

	# Numa resposta de erro do próprio Caddy (o 502 de quando a web está parada) os cabeçalhos do bloco acima não
	# valem: sem este bloco o 502 sairia com "Server: Caddy" e sem nenhum cabeçalho de segurança.
	# As linhas são as mesmas do bloco acima (confere: scripts/deploy/check-caddy.sh).
	# Um erro tratado aqui o Caddy só registra em nível debug: para ver o motivo de um 502 no log,
	# veja a seção 4 de docs/deploy.md
	handle_errors {
		header {
			Strict-Transport-Security "max-age=31536000; includeSubDomains"
			X-Content-Type-Options "nosniff"
			Referrer-Policy "strict-origin-when-cross-origin"
			X-Frame-Options "DENY"
			Content-Security-Policy "frame-ancestors 'none'"
			-Server
			-Via
		}
	}
}
```

O que cada parte faz: o HSTS manda o navegador usar só HTTPS por um ano; `nosniff`, `Referrer-Policy` e o par
`X-Frame-Options`/`frame-ancestors` fecham as brechas comuns de navegador (inclusive o Hub dentro de um `iframe` de
outro site); `-Server`, `-Via` e `-X-Powered-By` tiram os cabeçalhos que anunciam o software (o `Via: 1.1 Caddy` é o que o
`reverse_proxy` acrescenta à resposta). O `handle_errors` repete os mesmos cabeçalhos nas respostas de erro do próprio
Caddy, como o 502 de quando a web está parada: conferido com o Caddy 2.11.9, sem ele o 502 sai com `Server: Caddy` e sem
nenhum cabeçalho de segurança, porque o bloco `header` do site não vale para uma resposta de erro. O `reverse_proxy` do
Caddy já repassa `Host` e `X-Forwarded-Host`/`-Proto`/`-For`, e **é isso que as Server Actions do Next precisam** para a
checagem de `Origin` (se você usar nginx em vez do Caddy, repasse `Host` e `X-Forwarded-Host` do domínio público).

**O log de um 502.** O `handle_errors` tem um efeito medido: o Caddy registra o motivo de um erro tratado por ele (o
`dial tcp 127.0.0.1:3100: connect: connection refused` de uma web parada) só em nível *debug*, e sem ajuste o log do Caddy
fica mudo num 502. O Caddy do modo (b) já traz o ajuste. No do host ele é opcional: para ver o motivo, acrescente ao bloco
de opções globais do Caddyfile do host (o primeiro bloco, `{ ... }`, sem nome; se ele ainda não existe, crie-o no começo do
arquivo) as linhas abaixo; elas valem para todos os sites daquele Caddy. Sem elas, olhe a web: `docker compose ps web` e
`curl -fsS http://127.0.0.1:3100/api/health` no servidor.

```caddy
{
	log hub_errors {
		include http.log.error
		level DEBUG
	}
}
```

O registro tem **nome** (`hub_errors`) de propósito. Um `log { ... }` sem nome não acrescenta um registro: **troca o
registro padrão** do Caddy, e com ele some do log tudo o que não é erro HTTP. Conferido com o Caddy 2.11.9: a mensagem
`certificate obtained successfully`, que esta página manda procurar depois do deploy, e o log de acesso dos outros sites
do mesmo Caddy deixaram de aparecer. Com o nome, o registro padrão segue como estava, com o certificado e o acesso dos
outros sites, e só os erros HTTP (`http.log.error`) de todos os sites daquele Caddy passam a sair por `hub_errors`, em
nível debug, na saída de erro (`journalctl -u caddy`, no pacote do Ubuntu). Se o seu registro padrão grava num arquivo, os
erros HTTP deixam de ir para ele e vão para a saída de erro.

### Validar e recarregar sem derrubar os outros sites

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile &&   # "Valid configuration"; com erro, o reload nem roda
sudo systemctl reload caddy &&                                            # recarga graciosa, sem derrubar nada
sudo systemctl status caddy --no-pager | head -5                          # active (running)
sudo journalctl -u caddy -n 30 --no-pager | grep -iE 'certificate obtained|error'
```

Conferido num Caddy de teste que já servia outro site: o `validate` recusa uma configuração quebrada (exit 1) e o
`caddy reload` também a recusa (exit 1), mantendo a configuração em uso; e durante a recarga com o bloco novo, 222
requisições seguidas ao outro site responderam todas `200`. Se o Caddy do seu servidor roda em Docker em vez de
systemd, os mesmos comandos valem dentro do contêiner (`docker exec <contêiner> caddy validate ...` e
`docker exec <contêiner> caddy reload ...`).

Depois da recarga, volte à seção 3.6. A porta `3000` de outro serviço não é tocada: o Hub só usa a `WEB_PORT`.

## 5. Modo (b): o proxy do Compose

Use quando as portas 80/443 estão livres (se estiverem ocupadas, o Docker falha com `address already in use`: fique no
modo (a)). No `.env`:

```bash
COMPOSE_PROFILES=proxy
ACME_EMAIL=ops@example.com      # o Let's Encrypt manda aqui os avisos de certificado
```

```bash
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp
docker compose up -d --build --wait
docker compose logs -f proxy        # "certificate obtained successfully" com o seu domínio
```

O `proxy` é o Caddy de `deploy/Caddyfile`: redireciona HTTP para HTTPS, manda os mesmos cabeçalhos do bloco acima e
emite e renova o certificado sozinho. Os certificados ficam no volume `caddy-data`: perdê-lo obriga a emitir tudo de
novo (e o Let's Encrypt limita emissões), então não rode `docker compose down -v`. Sem `ACME_EMAIL`, o proxy se recusa
a subir com uma mensagem clara; o modo (a) nunca pede esse valor.

O proxy está só na rede `edge`, junto com a web: ele alcança `web:3000` mas nem resolve o nome `db`.

**Ensaio sem certificado real** (na sua máquina, nunca na produção): `APP_DOMAIN=hub.localhost`, `CADDY_TLS=internal` e
`docker compose --profile proxy up -d`. O Caddy usa a CA interna dele; para o `curl` confiar, copie a raiz:

```bash
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./root.crt
curl --cacert ./root.crt --resolve hub.localhost:443:127.0.0.1 -sSI https://hub.localhost/api/health
```

Para mudar o `deploy/Caddyfile`: edite, valide e recarregue sem derrubar:

```bash
docker compose exec proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
docker compose exec proxy caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile
```

Para trocar de modo, pare um antes de ligar o outro (as portas 80/443 não dividem). Rode `docker compose down` (sem
`-v`) **antes** de mudar o `COMPOSE_PROFILES`: o `down` só remove os serviços dos profiles ativos, e um proxy esquecido
continuaria segurando as portas 80/443.

## 6. Login com Google

No Google Cloud (APIs e serviços > Credenciais), crie um **ID do cliente OAuth** do tipo **Aplicativo da Web**:

- **URI de redirecionamento autorizado**, exatamente: `https://hub.example.com/api/auth/google/callback` (o caminho
  nunca muda; sem barra no fim; o domínio é o mesmo do `APP_DOMAIN`). "Origens JavaScript autorizadas" não são usadas.
- Na tela de consentimento, o tipo **Interno** (projeto dentro do Workspace da agência) limita a entrada a contas dela.
  O Hub ainda confere o domínio da conta (`hd`) contra `GOOGLE_ALLOWED_DOMAIN`, com igualdade exata.

Copie o ID e o segredo para o `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), ponha o domínio do Workspace em
`GOOGLE_ALLOWED_DOMAIN` e aplique:

```bash
docker compose up -d        # recria só a web, que é quem lê essas variáveis
```

**Um Workspace com mais de um domínio** (por exemplo `example.com` e `example.org`, domínios fictícios): liste todos em
`GOOGLE_ALLOWED_DOMAIN`, separados por vírgula, e aplique do mesmo jeito.

```dotenv
GOOGLE_ALLOWED_DOMAIN=example.com,example.org
```

Espaços e maiúsculas não importam. Cada item vale **exatamente como escrito**: `sub.example.com` e `outro-example.com` não
entram por causa de `example.com`. Valor vazio, vírgula sobrando, curinga (`*`, `*.example.com`) ou item que não é um nome de
domínio (`@example.com`, `https://example.com`) deixam o login desligado (`/login?error=config`), como uma variável
faltando. Com mais de um domínio o Hub não manda a dica `hd` ao Google (ela aceita um só), e o Google oferece todas as
contas do navegador; a conferência do `hd` no retorno é a mesma, e a conta cujo `hd` não é um dos domínios é recusada.

Tirar um domínio da lista encerra, assim que a web recria, as sessões que nasceram nele (as outras seguem); as linhas não
são apagadas, então o domínio de volta na lista devolve as sessões que ainda não venceram. Para encerrar as sessões de uma
pessoa de vez, use `auth:revoke` (AGENTS.md, "Login com Google").

Para conferir o que o Hub manda ao Google, sem seguir o redirect (nada chama o Google):

```bash
curl -sSI https://hub.example.com/api/auth/google/login | grep -i '^location' | tr '&' '\n' | grep redirect_uri
# redirect_uri=https%3A%2F%2Fhub.example.com%2Fapi%2Fauth%2Fgoogle%2Fcallback   <- é o que vai no cadastro do Google
curl -sSI https://hub.example.com/api/auth/google/login | grep -i '^set-cookie'
# __Host-inout-oauth=...; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=lax
```

O cookie de sessão só ganha `Secure` e o prefixo `__Host-` com `APP_URL` em `https`, e é por isso que o `APP_URL` tem de
ser a URL pública (o Compose de produção cuida disso a partir do `APP_DOMAIN`). Não há nenhum cabeçalho `X-Forwarded-*`
a configurar no código: os redirecionamentos do login são relativos e o `redirect_uri` sai do `APP_URL`. O limite de
tentativas no login usa o último valor de `X-Forwarded-For`, que o Caddy já manda; outro proxy na frente da web precisa
mandar ali o endereço de quem acessa. O contador fica na memória da web: mais de uma réplica precisaria de uma tabela.

### 6.1 Assistente do Hub (opcional)

Na primeira atualização, siga a seção 8 para aplicar a migração aditiva das conversas antes de trocar a web.
Antes de ativar, confirme que a equipe pode enviar à OpenAI perguntas, histórico recente e dados do Hub
(inclusive descrições de tarefas e valores de campanhas). O histórico local entra no backup do banco.

Ponha `OPENAI_API_KEY` no `.env` privado do servidor, nunca no repositório, e reconstrua a web com
`docker compose up -d --build web`. Só o serviço web recebe essa chave. O modelo e esforço padrão são
`OPENAI_MODEL=gpt-6-luna` e `OPENAI_REASONING_EFFORT=medium`; ajuste conforme o acesso da conta.
Não imprima o Compose resolvido com segredos. Para desligar, esvazie a chave e recrie a web com o mesmo comando.
O painel mostrará "Assistente não configurado"; a rodada do worker continua independente.

## 7. Nekt

A rodada do agente de Meta Ads lê tudo pela Nekt, uma vez por dia útil às 8h30 de São Paulo. Use **a chave de API de uma
conta de serviço só com leitura**, nunca a de uma pessoa: assim o pior caso de um vazamento é só leitura. A chave vai só
para o `worker` (a web não a recebe) e nunca aparece em log.

**Pôr ou trocar a chave sem derrubar a web:**

```bash
${EDITOR:-nano} .env &&        # NEKT_API_KEY=<a chave nova>
docker compose up -d           # recria só o worker
```

Conferido: depois da troca, `db`, `web` e `backup` mantêm o mesmo contêiner e o mesmo instante de início; só o `worker`
foi recriado, e a chave existe dentro dele e não na web.

```bash
docker compose ps                                                         # web "Up há N minutos", sem reiniciar
docker compose exec worker sh -c '[ -n "$NEKT_API_KEY" ] && echo "chave definida"'
docker compose exec worker node dist/worker/run-agent-cli.js meta_ads     # rodada manual pelo mesmo caminho
```

A rodada manual **chama a Nekt de verdade** quando há chave; ela não segura o horário agendado nem resolve os avisos
dele. Depois de confirmar que a chave nova funciona, revogue a antiga na Nekt.

## 8. Atualizar

A migração do banco roda sozinha pelo job `migrate`, **antes** de web e worker. Mas há uma armadilha medida: se o
`migrate` falha dentro de um `docker compose up`, o Compose já recriou a web e o worker e **não os inicia**: o site fica
fora do ar (502) até você corrigir e rodar o `up` de novo. Por isso a atualização roda a migração **à parte**, antes de
recriar qualquer coisa: se ela falhar, a versão no ar nem foi tocada.

Na VPS em produção hoje a pasta é `~/hub-prod`, e não `~/hub` (seção 3.1): troque a primeira linha do bloco.

```bash
cd ~/hub &&
git pull --ff-only &&                           # a main
docker compose build &&                         # constrói as imagens novas; nada é recriado ainda
docker compose exec backup backup.sh once &&    # backup de antes da migração
docker compose run --rm --no-deps migrate &&    # a migração, à parte. "migrations applied" = ok
docker compose up -d --wait &&                  # recria web e worker (o migrate roda de novo, sem efeito)
docker compose ps && curl -fsS http://127.0.0.1:3100/api/health
```

Os comandos estão **encadeados com `&&`**: o primeiro que falhar interrompe o resto. Com a migração falhando, o `up`
nem roda, e a web e o worker que estão no ar ficam como estavam (sem o encadeamento, o shell seguiria para o `up`,
recriaria a web e daria 502). Dois status do `backup.sh once` também param a sequência, de propósito: `2` (o backup local
foi feito, só a cópia externa falhou: leia o log e, estando o backup local bom, continue a partir do `migrate`) e `3`
(outro backup está em andamento: espere terminar e repita).

Medido: a troca de web e worker deixa o site fora do ar por cerca de **3 segundos** (502 do proxy), e quem estava com a
página aberta precisa recarregá-la (uma ação de uma versão antiga responde `409`). O `backup` também é recriado, porque o
Compose recria quem depende de um serviço recriado; não gera backup extra.

Se o `migrate` à parte falhar: leia `docker compose logs migrate` (ou a saída do próprio comando), corrija e repita. Os
serviços no ar seguem como estavam. Se você rodou `docker compose up -d --build` direto e a migração falhou, a web e o
worker aparecem como `Created`: corrija e repita o `up -d`.

Limpeza ocasional de imagens antigas: `docker image prune -f`. Para pegar correções das imagens-base: `docker compose
build --pull`, menos a do Node, que é fixada por versão e digest e só muda como descrito a seguir.

**Subir a versão do Node.** O Node das imagens fica no `ARG NODE_IMAGE` do `Dockerfile` (versão exata e digest do índice
multiarquitetura, os mesmos nos três estágios) e o do CI vem do `.node-version`. Para subir: pegue a tag nova
(`node:24.x.y-alpine3.zz`) e o digest com `docker buildx imagetools inspect <tag>` (o `Digest:` do topo, o do índice, e
não o de uma plataforma), troque a tag e o digest juntos no `ARG`, ponha a mesma versão no `.node-version` e rode
`pnpm verify` e `docker compose build`. Confira com `docker compose run --rm --no-deps worker node --version`, que deve
mostrar a versão nova: com tag e digest juntos o Docker usa só o digest, então uma tag que não é a dele passa calada. O
`pnpm verify` reprova (`test/node-version.test.ts`) um `FROM` do Node sem versão exata e digest e um CI em versão
diferente da do `Dockerfile`. Ao trocar de série (24 para 26, por exemplo), acompanhe também o `target` de
`scripts/build-node.mjs` e o `@types/node`, que o teste não vê.

### Quando a migração não é aditiva (parada curta)

A regra do projeto é que toda migração seja **aditiva** e compatível com a versão que está no ar (primeiro adiciona,
depois migra, por último remove), e então o roteiro acima basta. A exceção é uma migração que quebra a versão anterior
(como a `drizzle/0003_nucleo_fluxo.sql`, que remove tabelas e troca status). Reconheça-a lendo o diff de `drizzle/*.sql`
(`DROP`, `RENAME`, `ALTER TYPE`) e as notas do PR. Nesse caso o deploy é **com parada**:

```bash
docker compose stop web worker &&               # a versão antiga não pode escrever durante a migração
docker compose exec backup backup.sh once &&    # backup consistente, com tudo parado
docker compose build &&
docker compose run --rm --no-deps migrate &&
docker compose up -d --wait
```

Também encadeado: se o backup ou a migração falhar, a web e o worker continuam parados (e o banco como estava), em vez
de a versão nova subir sobre um esquema pela metade. Corrija e repita a partir do passo que falhou.

Voltar só a imagem da web **não** recupera o serviço nesse caso (o banco já mudou): o caminho de volta é restaurar o
backup de antes (seção 9) e subir a versão anterior (`git checkout <commit anterior>` e `docker compose up -d --build`).

## 9. Backup e restauração

### Como funciona

O serviço `backup` faz `pg_dump -Fc` do banco **uma vez por dia, às 03:00 de São Paulo** (`BACKUP_TIME`), em
`BACKUP_DIR`, como `hub-AAAAMMDD-HHMMSS.dump` (horário de São Paulo, modo `600`). O arquivo nasce com nome oculto e só
ganha o nome final depois de o `pg_restore --list` conseguir ler o índice dele: um arquivo com o nome final é sempre um
backup completo. Backups mais velhos que `BACKUP_RETENTION_DAYS` (14) são apagados, **só depois de um backup novo dar
certo**: um serviço que não consegue fazer backup nunca joga os antigos fora.

Na partida ele faz um backup se ainda não houve nenhum desde o último horário marcado (o primeiro deploy, ou um servidor
que estava desligado às 03:00); reiniciar o contêiner não faz backup a mais. Uma falha vai para o log, tenta de novo em 30
minutos e deixa o serviço **`unhealthy`** (também se o último sucesso passar de 26 horas). O Docker não avisa ninguém
sozinho: olhe de vez em quando.

```bash
docker compose ps backup                        # (healthy) ou (unhealthy)
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q backup)" | head -c 600   # o motivo
docker compose logs --tail 20 backup
ls -l /srv/hub-backups
```

Backup à mão (por exemplo, antes de uma atualização): `docker compose exec backup backup.sh once`. Para guardar o nome do
arquivo gravado (é o que a seção 11 faz), acrescente `--print-name` e use `-T`:

```bash
ARQUIVO=$(docker compose exec -T backup backup.sh once --print-name)    # a saída padrão traz só o nome; o log vai para a saída de erro
```

### Restaurar (sempre num banco novo primeiro)

```bash
docker compose run --rm --no-deps backup restore.sh /backups/hub-AAAAMMDD-HHMMSS.dump hub_restaurado
```

Isso cria o banco `hub_restaurado` (o nome não pode existir), restaura numa transação só e imprime a contagem de linhas
de cada tabela. **O banco em uso não é tocado.** Dentro do contêiner a pasta de backups é `/backups`. Para olhar o
resultado: `docker compose exec db psql -U hub -d hub_restaurado -c '\dt'` (`hub` é o `PGUSER` do exemplo; use o do seu
`.env`). Quando terminar: `docker compose exec db psql -U hub -d postgres -c 'DROP DATABASE hub_restaurado'`.

### Provar que o backup restaura (faça de vez em quando)

Compare o banco restaurado com o em uso. Cada linha é `tabela`, contagem exata e um `md5` do conteúdo; diferenças só em
tabelas que mudaram depois do backup:

```bash
docker compose run --rm --no-deps -T backup table-counts.sh hub --checksums           > /tmp/vivo.txt &&
docker compose run --rm --no-deps -T backup table-counts.sh hub_restaurado --checksums > /tmp/restaurado.txt &&
diff /tmp/vivo.txt /tmp/restaurado.txt && echo "idênticos"
```

As etapas são encadeadas: se uma das listagens falhar, o `diff` não roda (duas listagens que falharam são dois arquivos
vazios, e o `diff` deles diria "idênticos" sem provar nada).

No CI, a prova roda sozinha a cada mudança, num Postgres 17 descartável com os dados fictícios do seed:
`scripts/backup/check-restore.sh` faz o backup, restaura em outro banco e compara contagens e `md5` de **todas** as
tabelas (e prova que a comparação sabe falhar). Você pode rodá-lo numa máquina com Docker, Node e `pnpm install`; ele
nunca lê o `PG*` do seu shell e nunca toca num banco real.

### Restaurar por cima do banco em uso (desastre)

Só com a **web e o worker parados**. Exige a flag `--overwrite-live` e que você digite o nome do banco:

```bash
docker compose stop web worker &&
docker compose run --rm --no-deps backup restore.sh --overwrite-live /backups/hub-AAAAMMDD-HHMMSS.dump hub &&   # digite "hub" quando ele pedir a confirmação
docker compose up -d --wait        # o migrate leva um backup mais antigo ao esquema atual
```

Ele **não apaga nada**. A restauração roda antes num banco temporário (`hub_novo_AAAAMMDDHHMMSS`) e é conferida (um
backup sem nenhuma tabela é recusado); só então os dois nomes são trocados **numa transação só**: o banco atual vira
`hub_antes_AAAAMMDDHHMMSS` (fica para você conferir e apagar depois: `DROP DATABASE "hub_antes_..."`) e o temporário
passa a ser o `hub`. Enquanto essa troca não acontece, o `hub` continua exatamente como estava, aconteça o que acontecer
com o comando: restauração que falha, `Ctrl-C`, sessão SSH que cai, contêiner morto (conferido matando o processo no meio
de um `pg_restore` real). Se o comando morrer sem poder limpar, sobra um banco `hub_novo_...` incompleto: a próxima
execução avisa e diz como apagá-lo. Recusa-se a rodar com conexões abertas no banco.

Encadeado: se a restauração falhar ou for cancelada (confirmação errada, conexão aberta), o `up` não roda, a web e o
worker continuam parados e o banco fica como estava.

## 10. Cópia externa do backup (Google Drive, cifrada)

Opcional e **desligada por padrão**. Ligada, cada backup bem-sucedido é **cifrado com `age` antes de sair do servidor**,
para uma chave pública, e enviado com `rclone` ao Google Drive. Só a chave **pública** fica no servidor: a privada fica
fora dele, e sem ela ninguém abre as cópias, nem quem roubar o servidor ou a conta do Drive. Falha no envio aparece no
log e deixa o serviço `unhealthy`, **mas nunca apaga o backup local** nem impede os próximos backups locais; o envio
pendente é refeito sozinho.

Faça os passos 10.1 e 10.2 **no seu notebook**, não no servidor.

### 10.1 Gerar o par de chaves age e guardar a privada

```bash
sudo apt install age                     # ou: brew install age
age-keygen -o hub-backup-age.key         # grava a chave PRIVADA no arquivo e imprime "Public key: age1..."
age-keygen -y hub-backup-age.key         # reimprime a chave pública
echo teste | age -r "$(age-keygen -y hub-backup-age.key)" | age -d -i hub-backup-age.key    # deve imprimir "teste"
```

**Onde guardar `hub-backup-age.key`:** num gerenciador de senhas (como nota segura) **e** numa segunda cópia offline (por
exemplo, impressa ou num pendrive guardado em outro lugar). **Não** no servidor, **não** no repositório e **não** na
mesma conta Google que guarda os backups (quem invadir essa conta teria as cópias e a chave juntas). Perder a chave
significa perder todas as cópias externas. Para ter uma chave de reserva, gere um segundo par e ponha as duas públicas,
separadas por vírgula, em `BACKUP_AGE_RECIPIENT`: qualquer uma das privadas abre as cópias.

### 10.2 Criar o remote do Google Drive com rclone (escopo `drive.file`)

O servidor não tem navegador: crie o remote aqui e copie **só o arquivo de configuração**. Use um arquivo **dedicado**
(`--config`), para o que vai ao servidor conter só o remote do Hub e não as credenciais de outros remotes seus.

Recomendado: um **cliente OAuth próprio** (Google Cloud > projeto > ativar "Google Drive API" > tela de consentimento >
Credenciais > ID do cliente OAuth do tipo "Aplicativo para computador"). O cliente padrão do rclone é compartilhado e
tem limite de uso. Deixe a tela de consentimento como **Interno** (projeto do Workspace) ou **Em produção**: no tipo
Externo em modo "Teste", o token de renovação **expira em 7 dias** e as cópias parariam em silêncio.

```bash
sudo apt install rclone                          # ou o instalador de rclone.org
rclone config --config ./hub-rclone.conf
#   n) New remote       name> gdrive       Storage> drive (Google Drive)
#   client_id / client_secret> os do seu cliente OAuth (ou vazio, para o padrão do rclone)
#   scope> escolha  drive.file  ("Access to files created by rclone only")
#   service_account_file> (vazio)   Edit advanced config> n
#   Use web browser to automatically authenticate> y      (entre com a conta que vai guardar os backups)
#   Configure this as a Shared Drive> n   ->  y) Yes this is OK   ->  q) Quit
```

Crie a pasta **pelo rclone** e teste. Com `drive.file`, o rclone só enxerga o que ele mesmo criou (com este mesmo
`client_id`): uma pasta criada à mão no navegador **não** aparece, e trocar o `client_id` depois esconde as cópias
antigas do rclone (elas continuam no Drive).

```bash
rclone mkdir gdrive:hub-backups --config ./hub-rclone.conf &&
echo teste > t.txt &&
rclone copyto t.txt gdrive:hub-backups/t.txt --config ./hub-rclone.conf &&
rclone ls gdrive:hub-backups --config ./hub-rclone.conf &&
rclone deletefile gdrive:hub-backups/t.txt --config ./hub-rclone.conf
```

### 10.3 Ligar no servidor

```bash
ssh deploy@servidor 'install -d -m 700 ~/hub-secrets' &&
scp hub-rclone.conf deploy@servidor:hub-secrets/rclone.conf &&
ssh deploy@servidor 'chmod 600 ~/hub-secrets/rclone.conf'
```

O arquivo fica **fora do repositório**, com modo `600`, e o Compose o monta **somente leitura** no contêiner (o serviço
recusa um arquivo com modo mais aberto). No `.env` do servidor:

```bash
BACKUP_OFFSITE_REMOTE=gdrive:hub-backups
BACKUP_AGE_RECIPIENT=age1...                       # a chave PÚBLICA do passo 10.1
BACKUP_RCLONE_CONFIG=/home/deploy/hub-secrets/rclone.conf
BACKUP_OFFSITE_RETENTION_DAYS=30                   # envios mais velhos que isto são apagados do Drive
```

`BACKUP_OFFSITE_REMOTE` é `remote:pasta`, e a pasta é **só do Hub**: a retenção apaga dela os `hub-*.dump.age` velhos,
e na raiz do destino haveria arquivos que não são seus. Por isso o serviço **recusa a raiz** (`gdrive:`, `gdrive:/`,
`gdrive:.`) e qualquer caminho que volte a ela (`gdrive:hub-backups/..`, `gdrive:a/../..`), antes de chamar o rclone: o
backup local sai normalmente, o log diz `aponta para a raiz do destino` e o serviço fica `unhealthy`. Um caminho que só
precisa de arrumação é arrumado e o caminho arrumado é o usado (`gdrive:/a/../hub-backups//` vira `gdrive:/hub-backups`).

```bash
docker compose up -d              # recria só o backup, que envia na hora o último backup ainda sem cópia
docker compose logs --tail 12 backup    # "cópia externa: concluída (hub-....dump.age em gdrive:hub-backups)"
docker compose ps backup                # (healthy)
```

No Drive aparece `hub-backups/hub-AAAAMMDD-HHMMSS.dump.age`, ilegível sem a chave. A retenção do Drive só roda **depois de
um envio bem-sucedido** e só apaga `hub-*.dump.age` velhos daquela pasta (sem entrar em subpastas); no Drive os apagados
vão para a lixeira, que o Google esvazia em 30 dias.

O serviço trabalha numa cópia do arquivo de configuração, na memória: o arquivo do servidor nunca muda, e o rclone renova o
token a cada envio a partir do token de renovação. Se o Google revogar esse token (consentimento em modo Teste, senha da
conta trocada, acesso revogado), o envio falha com `invalid_grant`, o serviço fica `unhealthy` e basta refazer no
notebook `rclone config reconnect gdrive: --config ./hub-rclone.conf` e copiar o arquivo de novo.

### 10.4 Baixar, decifrar e restaurar

No notebook, com a chave privada e o serviço `backup` em execução no servidor. A consulta por SSH lê a pasta
que o contêiner monta em `/backups`:

```bash
rclone ls gdrive:hub-backups --config ./hub-rclone.conf
CONSULTA='cd ~/hub && docker inspect -f "{{range .Mounts}}{{if eq .Destination \"/backups\"}}{{.Source}}{{end}}{{end}}" "$(docker compose ps -q backup)"'
rclone copyto gdrive:hub-backups/hub-AAAAMMDD-HHMMSS.dump.age ./hub-AAAAMMDD-HHMMSS.dump.age --config ./hub-rclone.conf &&
age --decrypt --identity hub-backup-age.key --output recuperado.dump hub-AAAAMMDD-HHMMSS.dump.age &&
PASTA=$(ssh deploy@servidor "$CONSULTA") &&
scp recuperado.dump "deploy@servidor:${PASTA:?}/" &&
ssh deploy@servidor "chmod 600 '$PASTA/recuperado.dump'"
```

Encadeado de propósito: se o download ou a decifragem falhar, o `scp` não envia um `recuperado.dump` antigo, de uma
recuperação anterior, que você restauraria achando que é o mais novo.

No servidor, restaure primeiro num banco novo, para conferir. Use `exec` no mesmo contêiner que recebeu o arquivo:
`run` criaria outro com o `BACKUP_DIR` atual do `.env`, que pode ter mudado desde que o serviço subiu.

```bash
docker compose exec backup restore.sh /backups/recuperado.dump hub_recuperado
```

O `restore.sh` recusa um arquivo ainda cifrado e diz para decifrar antes. O `recuperado.dump` é o banco **em claro**: apague-o
do notebook e do servidor depois de usar (`shred -u recuperado.dump`). Conferido na pilha de teste: o arquivo baixado tem o
cabeçalho do `age` e nenhum `PGDMP`, decifra byte a byte igual ao dump original, restaura e o banco restaurado tem as
mesmas contagens e o mesmo `md5` que o banco em uso; com outra chave, não decifra.

## 11. Mudar de servidor, parar e voltar

### Mudar para a VPS definitiva (o primeiro deploy é provisório)

**A regra: o servidor antigo para de aceitar gravações antes do backup que você leva, e o DNS é a última coisa a
mudar.** O backup que se restaura no servidor novo é o **final**, feito com a web e o worker do antigo parados, e o
arquivo que você leva é **o que esse próprio backup informa** (a opção `--print-name`), nunca "o mais recente" da
pasta: pela data de modificação um dump mais velho (restaurado ou copiado de outro lugar) pode parecer o mais novo, e a
pasta montada em `/backups` pode ser diferente em cada servidor. Se você
restaura "o último backup" com o site antigo ainda no ar, tudo o que for gravado nele depois do backup (e até o DNS
apontar para o novo) some, e quem salvou algo viu "salvo". Conferido numa simulação com um escritor que só confirma uma
linha depois do commit: com o antigo no ar, as linhas gravadas depois do backup não existiam no novo; parando o antigo
antes do backup final, o novo ficou idêntico (contagens e `md5` de todas as tabelas), mesmo com um dump mais velho de
data de modificação mais nova na pasta (o "mais recente" por data era justamente o dump errado). O site fica fora do ar
do passo 1 até o DNS propagar: marque uma janela e avise o time.

**Antes, sem tirar nada do ar:**

- Faça o primeiro deploy na VPS nova inteiro (seções 2 e 3, banco vazio) e confira a web por ali mesmo:
  `curl -fsS http://127.0.0.1:3100/api/health` (troque `3100` pelo seu `WEB_PORT`). Pelo domínio ainda não dá: ele aponta
  para o antigo. **Modo (b):** deixe o `COMPOSE_PROFILES=proxy` comentado no `.env` até o passo 4, porque o proxy só
  consegue o certificado quando o DNS já aponta para o servidor (seção 3.4), e tentativas falhas repetidas acionam o limite
  do Let's Encrypt. **Modo (a):** só acrescente o bloco ao Caddy do host no passo 4, pelo mesmo motivo.
- **Baixe o TTL do registro de DNS** com antecedência, e espere o TTL antigo passar, para a troca do passo 4 propagar rápido.
- **Se o domínio mudar na virada**, cadastre **agora** no cliente do Google (seção 6) o URI de redirecionamento do
  domínio novo, `https://<domínio novo>/api/auth/google/callback`, **sem tirar o do antigo**: o servidor antigo segue com
  o domínio antigo e é para ele que você volta se algo falhar (passo 5), então os dois URIs ficam cadastrados até o
  antigo sair. O `APP_DOMAIN` do `.env` do novo é o domínio novo (veja o passo 3).

**1. No servidor ANTIGO: pare as gravações e faça o backup final**

```bash
cd ~/hub &&
docker compose stop web worker &&                                        # daqui em diante o site está fora do ar e nada mais grava
ARQUIVO=$(docker compose exec -T backup backup.sh once --print-name) &&  # o backup FINAL, com tudo parado; guarda o nome do arquivo que ESTA execução gravou
: "${ARQUIVO:?o backup final não informou o arquivo que gravou: leia o log acima}" &&   # nome vazio: o bloco para aqui
PASTA=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/backups"}}{{.Source}}{{end}}{{end}}' "$(docker compose ps -q backup)") &&
ls -l "${PASTA:?}/$ARQUIVO" &&
echo "ARQUIVO=$ARQUIVO"                                                  # anote esta linha: os passos 2 e 3 usam o nome
```

O `--print-name` faz o `backup.sh once` imprimir na saída padrão **só o nome do arquivo que aquela execução gravou**; o
log vai para a saída de erro e continua na tela. Use o `-T` (sem pseudo-terminal), que é como se captura a saída de um
`exec` num script: conferido com o Compose 5.3.1, o nome chega a `ARQUIVO` sozinho, sem `\r` nem log junto. É esse nome
que os passos seguintes levam: não há busca por data nem uma pasta escrita no roteiro, e o Docker informa a pasta
montada em `/backups`, mesmo se a linha de `BACKUP_DIR` no `.env` tiver um comentário.

Se o backup falhar (status `1`) ou outro estiver em andamento (status `3`), o comando falha e nenhum nome é impresso; se
o nome vier vazio, o `:?` para o bloco antes de qualquer cópia. Com o status `2` (backup local feito, só a cópia externa
falhou) o bloco também para, de propósito, mas o nome já está em `ARQUIVO`: leia o log e, estando o backup local bom,
continue de `PASTA=` em diante.

O servidor antigo **fica com a web e o worker parados** até o fim: não os suba, porque o que gravassem lá seria perdido.
Quem ainda usa o endereço antigo (cache de DNS) recebe um 502, e não consegue gravar nada.

**2. No seu notebook: leve o arquivo para o servidor NOVO**

O dump é o banco em claro: leve-o com modo `600` e apague a cópia do notebook. Troque a primeira linha pelo nome que o
passo 1 imprimiu. O bloco consulta por SSH a pasta montada em `/backups` no serviço `backup` de cada servidor.
Se o checkout do antigo não está em `~/hub` (seção 3.1), ajuste só a `CONSULTA_ANTIGO`, como mostra o comentário da linha.

```bash
ARQUIVO=hub-AAAAMMDD-HHMMSS.dump        # o nome da linha ARQUIVO= do passo 1
CONSULTA='cd ~/hub && docker inspect -f "{{range .Mounts}}{{if eq .Destination \"/backups\"}}{{.Source}}{{end}}{{end}}" "$(docker compose ps -q backup)"'
CONSULTA_ANTIGO=$CONSULTA               # antigo em ~/hub-prod e novo em ~/hub: CONSULTA_ANTIGO=${CONSULTA/hub/hub-prod}
BACKUP_DIR_ANTIGO=$(ssh deploy@servidor-antigo "$CONSULTA_ANTIGO") &&
BACKUP_DIR_NOVO=$(ssh deploy@servidor-novo "$CONSULTA") &&
: "${BACKUP_DIR_NOVO:?}" &&
scp "deploy@servidor-antigo:${BACKUP_DIR_ANTIGO:?}/${ARQUIVO:?}" . &&
scp "$ARQUIVO" "deploy@servidor-novo:$BACKUP_DIR_NOVO/" &&
ssh deploy@servidor-novo "chmod 600 '$BACKUP_DIR_NOVO/$ARQUIVO'" &&
shred -u "$ARQUIVO"
```

Se uma pasta ou o nome vier vazio, o `:?` para o bloco antes de copiar qualquer coisa; um nome que não existe na pasta do
antigo faz o primeiro `scp` falhar, e nada segue.

**3. No servidor NOVO: restaure o arquivo e suba**

```bash
ARQUIVO=hub-AAAAMMDD-HHMMSS.dump      # o mesmo nome do passo 1
cd ~/hub &&
docker compose stop web worker &&     # o novo ainda não atendeu ninguém: só garante que nada está conectado ao banco
docker compose exec backup restore.sh --overwrite-live "/backups/${ARQUIVO:?}" hub &&   # digite "hub" na confirmação
docker compose up -d --wait &&
curl -fsS http://127.0.0.1:3100/api/health
```

Use `exec` para ler o arquivo na mesma pasta montada em `/backups` no passo 2, mesmo que o `BACKUP_DIR` do `.env` tenha mudado.

O `--overwrite-live` está explicado na seção 9 (restaura num banco temporário e só então troca os nomes). O `.env` do
novo leva o mesmo cliente do Google (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_ALLOWED_DOMAIN`) e a mesma
chave da Nekt do antigo. **O `APP_DOMAIN` não se copia do antigo:** o `APP_DOMAIN` do novo é o domínio que o Hub vai
atender depois da troca, e só repete o do antigo se o domínio não mudar. O login manda ao Google
`https://<APP_DOMAIN>/api/auth/google/callback`, e o URI cadastrado no cliente do Google (seção 6) usa esse mesmo domínio:
se o `.env` do novo mantivesse o `APP_DOMAIN` do antigo depois de uma mudança de domínio, o login devolveria o callback
do domínio antigo. Dá para conferir antes do DNS, no próprio servidor novo, porque o `redirect_uri` sai do `APP_DOMAIN` e
não do endereço pedido:

```bash
curl -sSI http://127.0.0.1:3100/api/auth/google/login | grep -i '^location' | tr '&' '\n' | grep redirect_uri
# redirect_uri=https%3A%2F%2Fhub.example.com%2Fapi%2Fauth%2Fgoogle%2Fcallback   <- tem de ser o domínio de depois da troca
```

**4. Troque o DNS (só agora)**

No painel do DNS, aponte o registro `A` (e o `AAAA`, se houver) do domínio do Hub (o `APP_DOMAIN` do novo) para o IP do
servidor novo e confira com `dig +short hub.example.com`. **Modo (b):** tire o `#` do `COMPOSE_PROFILES=proxy` no `.env`
do novo e rode `docker compose up -d --wait`; **modo (a):** acrescente o bloco ao Caddy do host (seção 4). O certificado
é emitido assim que o Let's Encrypt enxerga o DNS novo (alguns minutos, conforme o TTL). Depois confira o login em
`https://hub.example.com` e a seção 3.6.

**5. Depois**

Deixe o antigo parado por alguns dias, até ter certeza de que o novo está bem, e só então desligue-o (se o domínio
mudou, é só depois disso que o URI do domínio antigo sai do cliente do Google). Se algo falhar **antes** do passo 4,
volte: `docker compose up -d` no antigo e o site é o que era, sem perda (ninguém gravou nada no novo). Depois do passo
4, voltar ao antigo perderia o que foi gravado no novo. Se o antigo já morreu e não dá para parar nem fazer o backup
final, restaure o backup mais recente que existir (o da pasta de backups, ou o da cópia externa, decifrado, seção 10.4)
sabendo que o que foi gravado depois dele se perde.

### Parar e voltar

**Parar sem perder dados:** `docker compose down` (os volumes ficam). **Nunca `docker compose down -v` em produção:** o
`-v` apaga o volume do banco e o dos certificados.

## 12. Problemas comuns

### Certificado não emitido

- **O DNS aponta para o lugar certo?** `dig +short hub.example.com` tem de mostrar o IP da VPS (e nenhum `AAAA` que não
  seja dela). Sem isso, a validação do Let's Encrypt falha.
- **80 e 443 chegam à VPS?** Firewall do provedor e `sudo ufw status`. O Let's Encrypt valida de fora.
- **Quem ocupa 80/443?** `sudo ss -ltnp | grep -E ':(80|443)\b'`. No modo (b) tem de ser só o Docker; se já há outro
  proxy, use o modo (a).
- **O que o Caddy diz:** modo (b), `docker compose logs proxy | grep -iE 'error|obtain'`; modo (a), `sudo journalctl -u
  caddy -n 100 --no-pager`. Falhas repetidas acionam o limite do Let's Encrypt (5 validações falhas por hora por nome):
  corrija a causa antes de insistir.
- **`CADDY_TLS=internal` esquecido no `.env`** dá certificado "não confiável" no navegador.

### Login volta com erro de URL

- **Tela do Google com `redirect_uri_mismatch`:** o URI cadastrado no cliente OAuth tem de ser **exatamente** o que o Hub
  manda. Veja o que ele manda: `curl -sSI https://hub.example.com/api/auth/google/login | grep -i '^location' | tr '&' '\n' | grep
  redirect_uri` e copie o valor (com `%3A`/`%2F` decodificados) para o cadastro. Erros comuns: `http` em vez de `https`,
  barra no fim, `www.` a mais, domínio diferente do `APP_DOMAIN`, `APP_DOMAIN` com `https://` dentro.
- **Mudou o `.env`?** Só vale depois de `docker compose up -d` (recria a web).
- **`/login?error=...`:** `config` (faltam `GOOGLE_*` ou `APP_DOMAIN`, ou o `GOOGLE_ALLOWED_DOMAIN` é inválido: curinga, vírgula sobrando; o login falha fechado), `expired` (a tentativa passou
  de 10 minutos, ou o cookie se perdeu: abra de novo `https://hub.example.com`, não o endereço do callback), `denied`
  (cancelado no Google), `failed`, `domain` (conta fora dos domínios de `GOOGLE_ALLOWED_DOMAIN`), `email` (e-mail não verificado),
  `limit` (muitas tentativas de login: espere 10 minutos; o contador zera ao reiniciar a web).
- **Entra no Google e volta ao `/login` sem erro:** o cookie `__Host-` só vale em HTTPS e no domínio exato; entre pelo
  mesmo domínio do `APP_DOMAIN`, nunca pelo IP.
- **As ações falham e o log da web diz `Invalid Server Actions request`:** a requisição chegou por um domínio diferente do
  público (IP, apelido) ou o proxy não repassa `Host`/`X-Forwarded-Host` (nginx, por exemplo). O Caddy repassa.

### Worker sem batimento

```bash
docker compose ps worker                     # "(unhealthy)" = o último batimento tem mais de 90 s
docker compose logs --tail 50 worker         # "worker alive at ..." a cada 30 s; erros de banco aparecem aqui
docker compose exec worker node -e "console.log((Date.now()-Number(require('fs').readFileSync('/tmp/inout-worker-alive','utf8')))/1000,'s desde o último batimento')"
docker compose ps db migrate                 # o banco está saudável? o migrate terminou com código 0?
docker compose up -d worker                  # recria
```

O worker sai (e o Compose o reinicia) se um batimento falha. O aviso "A rotina do agente não rodou" é do agente: a rodada
das 8h30 de um dia útil não aconteceu (worker parado nessa hora, ou deploy depois dela).

### Backup `unhealthy`

Leia o motivo (seção 9). Causas: `sem permissão de escrita em /backups` (o `BACKUP_UID`/`BACKUP_GID` não são os do dono da
pasta: `ls -ldn /srv/hub-backups` mostra o uid/gid certos), banco fora do ar, disco cheio (`df -h`) e, com a cópia externa
ligada, o destino: `a configuração do rclone tem modo 644` (use `chmod 600`), remote ou pasta errados em
`BACKUP_OFFSITE_REMOTE` (a raiz do destino é recusada: use uma pasta só do Hub), ou `invalid_grant` (o Google revogou o
token: refaça o `rclone config reconnect`). Reproduzidas nos testes: o uid errado, o arquivo do rclone com modo 644, o
remote que não existe e a raiz do destino como pasta. Não reproduzidas aqui: `invalid_grant` (vem da documentação do rclone e do
Google), banco fora do ar e disco cheio.

### Site em 502 depois de atualizar

Foi um `docker compose up` com a migração falhando: a web e o worker ficam `Created` (parados). Veja
`docker compose ps -a` e `docker compose logs migrate`, corrija e rode `docker compose up -d` de novo. Para não passar por
isso, atualize pelo roteiro da seção 8 (a migração à parte).

### Outros

- **`required variable ... is missing a value`:** falta a variável no `.env` (a mensagem diz qual) ou ela está definida
  como vazia. Variável exportada no shell também vale mais que o `.env`.
- **`bind source path does not exist`** (backup): crie a pasta de `BACKUP_DIR` (seção 3.3).
- **Porta em uso:** `WEB_PORT` ocupada, troque no `.env`; 80/443 ocupadas, use o modo (a).
- **Disco enchendo:** o log de cada serviço é rotacionado (10 MB × 5 arquivos); apague imagens antigas com `docker image
  prune -f`; os backups seguem a retenção.
- **`git pull` recusa:** há mudança local nos arquivos versionados. Configuração própria vai no `.env`, que não é
  versionado; não edite os arquivos do repositório no servidor.
