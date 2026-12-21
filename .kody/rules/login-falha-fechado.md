---
title: "Login falha fechado e o domínio é comparado por igualdade exata"
scope: "file"
path: ["src/auth/**"]
severity_min: "high"
enabled: true
---

## Instructions

O login é só com Google (OpenID Connect, Authorization Code com PKCE), sem senha local. Em `src/auth/`, comente se o PR:

- cria modo sem login, usuário padrão, variável que desliga a verificação ou qualquer caminho que dá sessão sem passar pelo Google;
- faz o login funcionar quando `APP_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` ou `GOOGLE_ALLOWED_DOMAIN` faltam ou são inválidos. A regra é falhar fechado: ninguém entra e a tela diz que o login não está configurado;
- compara o `hd` do ID token com algo diferente de igualdade exata com um dos domínios de `GOOGLE_ALLOWED_DOMAIN` (subdomínio, sufixo, prefixo, curinga, `endsWith` ou o domínio do e-mail no lugar do `hd`);
- aceita curinga (inclusive o `*` isolado, que valeria para qualquer Workspace), `@domínio` ou URL em `GOOGLE_ALLOWED_DOMAIN`, em vez de deixar o login desligado;
- deixa de verificar emissor, público, validade, nonce ou `email_verified`;
- guarda o token de sessão em claro no banco (só o hash vai para o Postgres), tira o `HttpOnly` do cookie ou o `Secure` em https, ou muda a validade fixa de 7 dias sem decisão registrada;
- vincula um usuário existente a uma identidade do Google por alias, prefixo do e-mail ou nome da pessoa.

## Examples

### Bad example

```ts
if (!claims.hd?.endsWith(allowedDomain)) throw new Error("domínio");
```

### Good example

```ts
if (!allowedDomains.includes(claims.hd ?? "")) throw new Error("domínio");
```
