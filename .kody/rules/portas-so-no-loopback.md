---
title: "Compose: web só em 127.0.0.1 e banco sem porta em produção"
scope: "file"
path: ["docker-compose*.yml", "compose*.yml"]
severity_min: "high"
enabled: true
---

## Instructions

Comente se uma mudança nos arquivos do Compose:

- publica a porta da web em outro endereço que não `127.0.0.1` (por exemplo `"3000:3000"` ou `0.0.0.0:...`). Quem publica na internet é o proxy com TLS;
- publica a porta do banco em produção (`docker-compose.prod.yml` mantém `ports: !reset []` para o `db`), ou publica o Postgres em outro endereço que não `127.0.0.1` no arquivo base;
- publica o painel de administração do Caddy (a porta 2019 só ouve dentro do contêiner);
- tira o healthcheck de `GET /api/health` da web ou o serviço de backup do arquivo de produção;
- passa um segredo do ambiente como valor fixo em `environment`, em vez de uma variável `${...}`, ou torna opcional uma variável obrigatória de produção.

O repositório é público: o arquivo não pode ter valor real de produção.

## Examples

### Bad example

```yaml
web:
  ports:
    - "3000:3000"
```

### Good example

```yaml
web:
  ports:
    - "127.0.0.1:${WEB_PORT:-3100}:3000"
```
