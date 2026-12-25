---
name: verify
description: Testa no navegador o que está para entrar num commit do Inout. Sobe o app em build de produção com um banco descartável, entra com o login de teste, percorre com cliques os três caminhos que não podem quebrar e a tela que a mudança tocou, conserta e repete se algo quebrar, e só então libera o commit. Use antes de todo git commit que mude código e quando pedirem para testar a mudança no app de verdade. Commit só de documentação ou de testes não precisa. Não é o pnpm verify (tipos, lint, testes e build), que continua valendo à parte.
---

# Testar no app antes do commit

Caminhos que não podem quebrar:

1. Entrar e ver Hoje e Tarefas, como administrador e como membro
2. Criar uma tarefa e concluí-la
3. Abrir uma tarefa, editar, salvar, recarregar e ver o valor gravado

Para trocar um, mude a linha acima e a entrada de mesmo número em `scripts/verificacao/caminhos.mjs`.

Trava, pisos de recurso, portas, rede fechada e login de teste são os de `docs/agents/verificacao.md` ("Regras" e "Login de teste"). Aqui é uma fase só, com a mudança em mãos: o antes e depois com fotos continua sendo a prova do PR.

## Rodar

1. Prepare com `git add` só o que entra no commit. O teste usa exatamente isso, sem criar commit nem stash e sem mexer nos arquivos, e lista o que ficou de fora.
2. Escreva fora do repositório o roteiro da tela que a mudança tocou, no modelo do fim desta página. Se ela não tem tela própria, ou se um dos três caminhos já passa pelo que mudou, troque `--tela` por `--sem-tela "<motivo>"`.
3. Rode em segundo plano e espere acabar. Ele espera a trava da máquina por até 20 minutos (`--espera <segundos>` muda isso):

   ```bash
   scripts/verificacao/antes-do-commit.sh --tela <arquivo.mjs>
   ```

4. Abra as fotos da pasta que ele imprime, ao menos a da tela tocada: ele confere o que o roteiro pede, não se a tela está certa.

| Resposta | O que fazer |
| --- | --- |
| `LIBERADO` | Faça o commit do que está preparado, sem `-a`, sem caminhos e sem outro `git add`. Depois, `git rev-parse --short=12 'HEAD^{tree}'` tem de dar a árvore da linha de resumo. |
| `QUEBRADO` | Conserte a causa no app, prepare e rode de novo do começo, com `--conserto "<o que consertou>"`. São 3 tentativas: depois delas, pare e relate, sem commit. |
| `NÃO VERIFICADO` | Trava ocupada, recurso baixo ou ambiente que não subiu: nada foi provado. Não faça o commit. Rode de novo mais tarde ou relate o motivo. Só com ordem da pessoa o commit sai assim, e a mensagem dele e o PR dizem "não verificado". |
| `PULADA` | Nada do commit chega à tela nem ao que ela lê. Pode fazer o commit, dizendo que pulou e por quê. |
| `RECUSADO` | Faltou algo no pedido; a mensagem diz o quê. |

É quebra: erro na página ou no console, resposta 5xx, erro no log do servidor, elemento esperado ausente, valor que não volta depois de recarregar ou pedido para fora do app.

- Nunca afrouxe a conferência para passar: nem os caminhos, nem os scripts, nem esta página. Se a mudança altera de propósito algo que um caminho usa, como o nome de um botão, atualize o caminho no mesmo commit e diga isso no PR.
- Quem decide pular é o comando, pela lista dele: documentação, testes, CI, deploy, backup, `src/worker` e `src/import`. Na dúvida ele testa. Não pule por conta própria.
- Não encerre processo, contêiner nem trava de outra verificação.

## Relatar

Copie a linha `verify: ...` na resposta e na evidência do PR, também quando pulou ou não verificou. Ela traz os caminhos, o que foi consertado, a duração total, quanto disso foi espera da trava, a carga da máquina no começo e no fim (carga acima do número de CPUs infla o tempo) e a árvore testada.

## Roteiro da tela tocada

As ferramentas estão no alto de `caminhos.mjs`. Clique de verdade e confira o resultado depois de recarregar: sem clique ou sem recarregar, ele reprova.

```js
export default async ({ open, reload, until }) => {
  const page = await open("admin", "/?visao=tarefas", { viewport: { width: 390, height: 844 } });
  const tab = page.getByRole("button", { name: /^Sem prazo/ });
  await tab.click();
  await page.waitForURL(/lista=sem-prazo/);
  await reload(page);
  await until("Sem prazo continua escolhido", async () => (await tab.getAttribute("aria-current")) !== null);
};
```
