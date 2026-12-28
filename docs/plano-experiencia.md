> **Histórico.** O desenho atual está em [prototipo-calmo](prototipo-calmo/) e as regras do produto em [AGENTS.md](../AGENTS.md).

# Plano: levar o protótipo de experiência inteiro para o produto

Documento de execução. Foi escrito para ser rodado por outra pessoa ou outro agente, em outro ambiente, sem depender da conversa que o gerou. Quem executa lê este arquivo, o `AGENTS.md` e os arquivos de `docs/prototipo/`.

- Data: 18/12/2026
- Critério de produto que decide qualquer dúvida: **abrir o app e saber o que priorizar**. Uma mudança que não ajuda nisso é acabamento e vai para o fim da fila.
- Ponto de partida: branch `claude/affectionate-hypatia-aaile1`, que já tem a etapa 0 (fila de prioridades) pronta e verificada.

## 1. Como usar este plano

1. Leia a seção 2 (o que existe) e a seção 3 (decisões). As decisões têm um padrão recomendado: se ninguém responder, siga o padrão e registre isso na descrição do PR.
2. Execute as etapas da seção 6 na ordem. **Uma etapa, um PR**, saindo da `main` atualizada, com branch `tipo/descricao-curta` (convenção do `AGENTS.md`). Não junte etapas.
3. Cada etapa só termina com `pnpm verify` verde **e** com a tela olhada no navegador, nos dois modos de cor (seção 7).
4. Ao terminar uma etapa, atualize o `AGENTS.md` se o comportamento documentado mudou, e marque a etapa na seção 9 deste arquivo.

Regras que valem para todas as etapas (vêm do `AGENTS.md`; aqui só o que mais pega):

- Interface só com componentes do Astryx: sem `<div>`, sem hex e sem px no código de tela. Cor, densidade e o jeito de um tipo de peça mudam **no tema**, nunca em uma página. Antes de usar um componente, leia as props: `pnpm exec astryx component <Nome>`.
- Este Next.js não é o que você conhece: leia o guia em `node_modules/next/dist/docs/` antes de escrever código de rota, cache ou navegação.
- Migração só aditiva. Código e identificadores em inglês; textos de tela, commits e PRs em português.
- Camada de dados (`src/data`) valida a entrada e lança `DataError`; a interface não importa `@/db/`.
- Toda Server Action confere a sessão no próprio corpo. Ação que só o admin pode usa `requireAdmin`.
- O repositório é público: só dados fictícios, nenhum segredo, nenhuma chave real em teste.

## 2. O que existe hoje e o que o protótipo propõe

### 2.1 Referência do protótipo

Os cinco quadros estão em `docs/prototipo/` como código-fonte. Eles **não abrem sozinhos no navegador** (dependem do visualizador onde foram feitos); servem para ler a marcação, o CSS com as medidas exatas e a lógica. Todos os dados neles são fictícios.

| Arquivo | O que mostra | Para que etapas serve |
| --- | --- | --- |
| `Main.dc.html` | App navegável: tarefas, alertas, resumo da diretoria, tela de cliente, painel do agente, painel de detalhe, paleta de comandos, claro/escuro, densidade compacta | 1 a 12 |
| `Celular.dc.html` | Tela de telefone: faixa do agente, cartões de prioridade, abas, folha do agente | 11 |
| `Estados.dc.html` | Cada superfície em todas as condições: linha de tarefa (8 estados), carregando, vazio, falha, aviso do agente (4 estados), botões e campos | 2, 8, 10, 12 |
| `Movimento.dc.html` | Seis animações com duração e curva, a escala de durações e a regra de movimento reduzido | 10 |
| `Fundamentos.dc.html` | Paleta, o que cada cor quer dizer, escala de tipo, raios, espaçamentos | 1 |

No protótipo as variáveis de cor ficam no começo do CSS de `Main.dc.html` (`.app{...}` para o escuro e `.app.light{...}` para o claro).

### 2.2 Diferenças entre o protótipo e o produto

O protótipo foi desenhado livre, sem as regras do domínio. Estas diferenças são o trabalho de verdade; as que têm "decisão" estão na seção 3.

| Tema | No protótipo | No produto hoje | Etapa |
| --- | --- | --- | --- |
| Paleta | Cinzas do Raycast, cor só para estado | Tema `conteudo-martech`: ciano `#44C5FF` e ameixa `#100A18` | 1 (decisão D5) |
| Por onde começar | Bloco "Comece por aqui" com destaque no item 1 | **Feito** (etapa 0), versão simples em lista | 0, 3 |
| Agrupamento da lista | Por prazo: Atrasadas, Hoje, Esta semana, Depois, Sem prazo | Por etapa do fluxo (8 status), paginado 50 por grupo no servidor | 7 (decisão D1) |
| Concluir tarefa | Um clique conclui; aviso com "Desfazer" | Fluxo de 8 etapas, um passo por vez; "Concluído" é final, sem volta | 5 (decisão D2) |
| Detalhe da tarefa | Painel lateral; a lista segue visível | Editor embutido na própria linha (`TaskEditor`), rascunho por id | 4 (decisão D3) |
| Busca e comandos | Paleta com Ctrl K | Só o campo de busca do cabeçalho | 6 |
| Rodar o agente | Botão "Rodar agora" na tela | Só por linha de comando (`pnpm agent:run meta_ads`); a web não tem a chave da Nekt, de propósito | 13 (decisão D4) |
| Fala do agente | Texto chega palavra a palavra | A resposta chega inteira (`askAction`) | 9 (decisão D6) |
| Telefone | Barra de abas embaixo | Menu do `AppShell` (`mobileNav`) | 11 (decisão D7) |
| Densidade | Modo compacto | Não existe | 12 (decisão D8) |
| Criação rápida | Tarefa nova cai em "Hoje", com prazo | Nasce "Não iniciado", sem prazo | 12 (decisão D9) |
| Aviso do agente | "Reabrir aviso" | Não existe essa volta: aberto, visto, resolvido | 8 (decisão D10) |
| Tela de login | Não foi desenhada | Existe; só recebe a paleta | 1 |

### 2.3 Etapa 0, já feita nesta branch

Commit `feat: fila de prioridades "Comece por aqui" no topo das tarefas`. Leia a seção "Comece por aqui (fila de prioridades)" do `AGENTS.md` antes de tocar nisso. Resumo:

- `src/data/priorities.ts`: fila original de prioridades. A ordem sai de uma consulta; os pesos ficam em `PRIORITY_WEIGHTS` e foram validados pelo dono do produto. **Não mude peso sem pedir.**
- `src/app/_components/workspace/PriorityBlock.tsx`: o bloco e os textos de motivo.
- `getWorkspaceProps(params, viewer)` devolve `priorities`; `src/app/page.tsx` passa quem está olhando.
- Testes: `test/priorities.test.ts` (banco) e `test/priority-block.test.ts` (tela).

Limitações conhecidas da etapa 0, que as próximas etapas resolvem:

1. "Ver na lista" leva à lista com o código na busca, e a pessoa ainda precisa clicar na linha. Para uma tarefa filha, cai na tarefa-mãe com as filhas recolhidas. A etapa 4 troca isso por abrir o painel direto.
2. Depois de criar a tarefa corretiva de um alerta crítico, o item pode sair do topo: o alerta valia 6, a tarefa nova vale 4 (urgente + criada pelo agente) e o alerta, agora "visto", para de somar 3 nas tarefas do cliente. É a regra como foi validada, mas o efeito visível é "resolvi e sumiu". Confirmar com o dono se "alerta aberto" deveria incluir o visto ainda não resolvido (seção 3, D11).
3. Quem não é admin só vê tarefas atribuídas a si; tarefa sem responsável (comum depois da importação do ClickUp) não aparece para ninguém além do admin.
4. O item 1 só se diferencia pelo botão primário; o destaque do protótipo fica para a etapa 3.

## 3. Decisões que são do dono do produto

Cada uma tem um padrão. Sem resposta, vale o padrão.

| # | Decisão | Padrão recomendado | Por quê |
| --- | --- | --- | --- |
| D1 | A lista agrupa por etapa ou por prazo? | Manter por etapa e acrescentar a opção "Agrupar por: Etapa / Prazo", guardada na URL (`?grupo=prazo`) | A paginação e as contagens são por status no servidor; trocar tudo de uma vez arrisca a tela principal. O bloco de prioridades já responde "por onde começo". |
| D2 | Um clique conclui a tarefa? Existe "Desfazer"? | Não mudar o fluxo de 8 etapas. O clique continua avançando **uma** etapa. Acrescentar "Desfazer" só para a própria pessoa, até 10 s depois do avanço | "Concluído" é final hoje (`src/data/transitions.ts`). Concluir em um clique pularia revisão interna e do cliente. O desfazer de 10 s cobre o clique errado sem abrir uma volta geral. |
| D3 | Painel lateral substitui o editor embutido? | Painel primeiro como caminho adicional (bloco, paleta de comandos, alertas, link direto). O editor embutido só sai depois de duas semanas de uso | O editor embutido tem muita lógica de rascunho e muitos testes. Trocar de uma vez é o maior risco do plano. |
| D4 | "Rodar agora" na tela? | Sim, só para admin, com espera mínima de 10 min entre pedidos, e por último | A web não pode ter a chave da Nekt; o pedido precisa passar por uma fila que o worker lê. Cada rodada lê dados pagos por volume. **Respondida: sim; aplicada na etapa 13.** |
| D5 | A paleta nova substitui as cores do tema atual ou entra como segundo tema? | Substituir os valores no tema atual, em um commit só | Um tema só para manter, sem CSS dobrado; desfazer é reverter um commit. O nome do tema fica `conteudo-martech`. |
| D6 | Transmitir a resposta do agente de verdade? | Não. Revelar o texto palavra a palavra no navegador, depois que a resposta chega | Transmissão real pede rota nova, mudança no laço de ferramentas e nos limites. O ganho percebido é quase o mesmo. |
| D7 | Barra de abas no telefone? | Sim, com três abas: Tarefas, Alertas, Agente | No telefone o menu escondido custa dois toques para o que mais se usa. |
| D8 | Modo compacto? | Adiar | Não ajuda a priorizar. Só faz sentido se o time pedir. |
| D9 | Criação rápida com prazo? | Acrescentar um campo de prazo opcional na barra; sem mudar o status inicial | Sem prazo a tarefa nunca pontua por data na fila de prioridades. |
| D10 | "Reabrir aviso"? | Não fazer | O aviso fecha sozinho quando a fonte resolve; reabrir à mão cria um estado que o agente não entende. |
| D11 | Alerta "visto" continua somando pontos nas tarefas do cliente? | Sim: contar aberto **e** visto enquanto não resolvido | Visto quer dizer "alguém olhou", não "resolvido". Hoje o cliente perde a prioridade no momento em que alguém age. Muda a regra validada, então precisa de um "sim" explícito. **Respondida: sim; aplicada na etapa 3.** |

## 4. Ordem e dependências

```
0 fila de prioridades (feita)
1 paleta ──────────────┬─> 2 estados da linha ─> 3 bloco v2
                       ├─> 8 alertas ─> 9 diretoria e agente
                       └─> 10 movimento
4 painel de detalhe ───┬─> 3 bloco v2 (abre o painel)
                       ├─> 5 avançar com desfazer
                       └─> 6 paleta de comandos
7 agrupar por prazo        (independente)
11 telefone                (depois de 3 e 4)
12 acabamento              (por último)
13 rodar agora             (por último, opcional)
```

Se o tempo for curto, a ordem de valor é: **1, 4, 3, 5, 6**. Isso entrega a cara nova e o caminho "abri, vi o que importa, agi". O resto é melhoria em cima.

## 5. Preparar o ambiente

Caminho normal (com Docker): `cp .env.example .env`, `pnpm install`, `docker compose up -d db`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`. O login pede um cliente OAuth do Google.

Caminho sem Docker e sem Google, para um agente olhar a tela (foi o usado na etapa 0). **Só em banco local de desenvolvimento, nunca em produção.**

1. Node exatamente na versão do `.node-version` (24.24.0) e pnpm do `packageManager`.
2. Um Postgres local com um papel que possa criar papéis, e as variáveis `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` apontando para ele. O projeto usa a versão 17; a 16 serviu para os testes e para a tela.
3. `pnpm install --frozen-lockfile`, `pnpm db:migrate`, `pnpm db:seed` (3 clientes fictícios, 15 tarefas, 4 alertas).
4. Variáveis de login fictícias, as mesmas de `test/fixtures.ts`: `APP_URL=http://localhost:3000`, `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` com qualquer texto, `GOOGLE_ALLOWED_DOMAIN=agencia.example.test`. Mais `ASSISTANT_DAILY_OVERVIEW=off` para a tela não tentar gerar o resumo.
5. Uma sessão direto no banco: crie um usuário fictício (`users`, com `role` `admin` ou `member`), escolha um texto aleatório como token e insira em `sessions` o `token_hash` (SHA-256 em hexadecimal do token), `domain` igual ao domínio acima e `expires_at` no futuro. No navegador de teste, defina o cookie `inout-session` com o token, para `localhost`.
6. `pnpm dev` e abra `http://localhost:3000/`.

Sem Docker, `test/prod-compose.test.ts` é pulado fora do CI; o CI roda.

## 6. Etapas

Formato de cada etapa: objetivo, onde olhar no protótipo, o que fazer, critério de aceite, risco e como desfazer.

### Etapa 1. Paleta (`feat/paleta-grafite`)

**Objetivo.** Trocar só as cores. Tipografia, raios, alturas e espaçamentos ficam como estão.

**Regra de cor do protótipo** (`Fundamentos.dc.html`): cinzas para tudo; cor só diz estado. Vermelho: precisa de você agora. Amarelo: atenção, ainda dá tempo. Verde: concluído ou no plano. Azul: é o agente. O botão principal é tinta sólida, sem cor.

**O que fazer.**

1. Editar `src/themes/conteudo-martech/conteudoMartechTheme.ts` com a tabela abaixo (primeiro valor claro, segundo escuro).
2. `pnpm theme:build` regenera os arquivos `conteudo-martech.*` da pasta. Commitar os gerados junto.
3. Atualizar `src/themes/conteudo-martech/DESIGN.md` (cabeçalho `colors`, seção "Colors" e as descrições de botão) e `test/theme.test.ts` (os hex esperados e as contas de contraste).
4. Olhar todas as telas nos dois modos, inclusive `/login` e `/configuracoes/tipos-de-atividade`. A barra lateral usa o modo escuro sempre (`AppSideNav.tsx` embrulha em `<Theme mode="dark">`).
5. `pnpm exec astryx doctor`.

| Token | Claro | Escuro |
| --- | --- | --- |
| `--color-background-body` | `#F2F2F3` | `#07080A` |
| `--color-background-surface`, `--color-background-card` | `#FFFFFF` | `#111214` |
| `--color-background-popover` | `#FFFFFF` | `#1B1C1E` |
| `--color-background-muted` | `#F2F2F3` | `#1B1C1E` |
| `--color-text-primary`, `--color-icon-primary` | `#07080A` | `#FFFFFF` |
| `--color-text-secondary`, `--color-icon-secondary` | `#545454` | `#9C9C9D` |
| `--color-text-disabled` | `#6A6B6C` | `#6A6B6C` |
| `--color-border` | `#DCDCDE` | `#262626` |
| `--color-border-emphasized` | `#C9C9CC` | `#2F3031` |
| `--color-border-control` | `#8E8F91` | `#6A6B6C` |
| `--color-accent` | `#56C2FF` | `#56C2FF` |
| `--color-on-accent` | `#07080A` | `#07080A` |
| `--color-accent-muted` | `#56C2FF26` | `#56C2FF33` |
| `--color-text-accent`, `--color-icon-accent`, `--focus-outline-color` | `#0B6FA8` | `#56C2FF` |
| `--color-error` | `#C42323` | `#FF6363` |
| `--color-on-error` | `#FFFFFF` | `#07080A` |
| `--color-error-muted` | `#C4232324` | `#FF636333` |
| `--color-text-error` | `#C42323` | `#FF6363` |
| `--color-warning` | `#FFC531` | `#FFC531` |
| `--color-on-warning` | `#07080A` | `#07080A` |
| `--color-warning-muted` | `#FFC53140` | `#FFC53133` |
| `--color-text-warning` | `#8A6100` | `#FFC531` |
| `--color-success` | `#177245` | `#59D499` |
| `--color-on-success` | `#FFFFFF` | `#07080A` |
| `--color-success-muted` | `#59D49933` | `#59D49926` |
| `--color-text-success` | `#177245` | `#59D499` |
| `--color-info` | `#0B6FA8` | `#56C2FF` |
| `--color-on-info` | `#FFFFFF` | `#07080A` |
| `--color-info-muted` | `#56C2FF33` | `#56C2FF33` |
| `--color-text-info` | `#0B6FA8` | `#56C2FF` |
| `--color-background-cyan`, `--color-background-purple` | `#E3F3FC` | `#56C2FF26` |
| `--color-border-cyan`, `--color-border-purple` | `#A9DCF7` | `#56C2FF` |
| `--color-text-cyan`, `--color-text-purple`, `--color-icon-cyan`, `--color-icon-purple` | `#0B6FA8` | `#56C2FF` |

Notas da tabela:

- O acento continua azul porque os pontos de status ("Briefing", "A fazer", "Em andamento", prioridade normal, alerta informativo) usam a variante `accent` (`labels.ts`). Com acento neutro eles perderiam o significado.
- O conjunto "purple" vira o azul do agente porque o selo "Agente IA" e as perguntas sugeridas usam essa variante (`CompanionPanel.tsx`). Alternativa mais limpa: trocar esses dois usos para `cyan` e apagar as sobreposições de `purple` do tema.
- `#6A6B6C` (terciário do Raycast) não passa no contraste de leitura sobre o painel escuro. Só entra em texto desativado e na borda de controle; texto de apoio usa `#9C9C9D`.
- Sombras: trocar o tom ameixa `rgba(31, 16, 46, …)` por `rgba(7, 8, 10, …)` em `--shadow-low` e `--shadow-med`.

Botões, em `components.button` do tema:

| Variante | Fundo | Texto | Hover |
| --- | --- | --- | --- |
| `primary` | `light-dark(#07080A, #E6E6E6)` | `light-dark(#FFFFFF, #07080A)` | `light-dark(#2F3031, #FFFFFF)` |
| `secondary` | `light-dark(#EAEAEB, #262626)` | `var(--color-text-primary)` | `light-dark(#DCDCDE, #2F3031)` |

Hoje o botão secundário é ameixa sólido e pesa mais que o primário; com a tabela a ordem volta a ser primário, secundário, discreto. Depois disso, em `PriorityBlock.tsx` os itens 2 e 3 podem voltar de `ghost` para `secondary`.

Contraste já calculado (WCAG): branco sobre `#C42323` 5,8; `#07080A` sobre `#FF6363` 6,9; `#8A6100` sobre branco 5,5; `#0B6FA8` sobre branco 5,4. Refaça a conta em `test/theme.test.ts` para os pares que o teste já cobre.

**Aceite.** Nenhum ciano `#44C5FF` nem ameixa `#100A18` no CSS gerado. Texto de corpo com contraste 4,5 ou mais nos dois modos. O anel de foco aparece em todo controle. Nenhum hex novo fora da pasta do tema.

**Risco e volta.** Baixo; é um commit. Reverter devolve a marca atual.

### Etapa 2. Estados da linha de tarefa (`feat/estados-da-linha`)

**Onde olhar.** `Estados.dc.html`, primeiro bloco: padrão, hover ou aberta, foco no teclado, atrasada, do agente, concluindo, concluída, não salvou.

**O que fazer.** Em `TaskItem.tsx`:

1. Atrasada: a data em vermelho (`Text` com cor de erro via token), não só o texto "Atrasada".
2. Do agente: selo azul "do agente" quando `task.source === "agent"`. Confirmar que a projeção enxuta da lista (`TaskListItem`, em `src/data/tasks.ts`) traz `source`; se não trouxer, acrescentar à seleção.
3. Não salvou: quando o avanço falha, a linha mostra "Não salvou" com "Tentar de novo", em vez de só o aviso flutuante.
4. Hover e foco vêm do tema (`components["list-item"]`), não de estilo na linha.

**Aceite.** Os oito estados existem e passam pelo teste de tela (`happy-dom`, como `test/nucleo-fluxo-r2-ui.test.ts`). Nenhum estado depende só de cor: sempre há texto ou ícone junto.

### Etapa 3. Bloco de prioridades, versão do protótipo (`feat/prioridades-destaque`)

**Depende de** 1 e 4.

**Onde olhar.** `Main.dc.html`, classes `.focus`, `.fi`, `.fn`, `.fb`, `.fw`, `.fm`; `Celular.dc.html`, cartões.

**O que fazer.**

1. Item 1 em destaque: título maior, linha de contexto (cliente, código, prazo) e botão primário. Itens 2 e 3 compactos, com o cliente na frente do motivo.
2. "Ver na lista" passa a abrir o painel de detalhe (`?tarefa=`), inclusive para tarefa filha. Trocar o rótulo para "Abrir".
3. No painel do agente, quando a pessoa está em outra visão (alertas, diretoria), mostrar "Comece por" com os mesmos itens. No protótipo: `showCompFocus`.
4. Reordenação animada quando um item sai (etapa 10 dá os tokens; aqui só deixar a lista com `itemKey` estável).
5. Se a D11 for "sim", mudar a subconsulta `clientAlertRank` de `state = 'open'` para `state <> 'resolved'`, atualizar o `AGENTS.md` e `test/priorities.test.ts`.

**Aceite.** Com dados do seed, o item 1 é legível a dois metros da tela; concluir ou criar tarefa corretiva reordena sem recarregar a página; teclado: Tab chega ao botão do item 1 antes da lista.

### Etapa 4. Painel de detalhe com link direto (`feat/painel-da-tarefa`)

**Onde olhar.** `Main.dc.html`, bloco do detalhe (`d.code`, `d.stepText`, `d.nextLabel`, campos, "Atividade"); `Movimento.dc.html`, "Painel de detalhe".

**O que fazer.**

1. Novo parâmetro de URL `tarefa=IN-123` em `src/app/workspace-filter.ts` (validar com expressão regular; valor inválido é descartado). A página carrega a tarefa com `getTask` e o painel abre já no primeiro desenho.
2. Painel com `Drawer` do Astryx no computador e `ResponsiveDialog` ou `BottomSheet` no telefone. Dentro dele, **reaproveitar o `TaskEditor`** existente; não reescrever o formulário.
3. Cabeçalho do painel: código, cliente, título, selo "Criada a partir de um aviso do agente" quando for o caso, a trilha das 8 etapas com `Stepper` e **um único botão** para o próximo passo permitido (`allowedTransitions`). A volta para "A fazer" e o desvio de revisão continuam onde estão hoje.
4. Fechar o painel tira o parâmetro da URL e devolve o foco a quem abriu.
5. Abrir pelo bloco de prioridades, pelos alertas ("Abrir tarefa" quando o alerta já tem `createdTaskId`) e, na etapa 6, pela paleta de comandos.
6. O `AGENTS.md` diz que o assistente não cita links de tarefa. Com o link direto existindo, decidir se isso muda; por padrão, não muda.

**Aceite.** `/?tarefa=IN-123` abre a tarefa certa, inclusive filha e neta; código inexistente mostra "Tarefa não encontrada" e não quebra a lista; Esc fecha; o rascunho do editor não se perde ao trocar de tarefa (reusar `taskEditorState.ts`); a lista continua utilizável com o painel aberto no computador.

**Risco e volta.** Médio. O editor embutido continua existindo (D3), então reverter o PR não tira nenhuma capacidade.

### Etapa 5. Avançar com desfazer (`feat/desfazer-avanco`)

**Depende de** D2.

**O que fazer.**

1. Em `src/data/tasks.ts`, `revertLastTransition(taskId, userId, now)`: só desfaz se o último evento da tarefa é uma mudança de status feita por essa pessoa há no máximo 10 segundos; devolve o status anterior e registra um evento de reversão. Fora disso, `DataError` de conflito. Tarefa guarda-chuva não tem status próprio e fica fora.
2. Server Action `revertTaskStatusAction` em `src/app/actions.ts`, com sessão.
3. Aviso flutuante com ação "Desfazer" (bloco `ToastAction` do Astryx: `pnpm exec astryx template ToastAction --type block`), com o tempo restante visível, como em `Movimento.dc.html` ("entra em 280 ms, vive 4,2 s"). O prazo do servidor (10 s) é maior que o do aviso de propósito.
4. Animação de concluir fica para a etapa 10.

**Aceite.** Avançar e desfazer devolve a tarefa ao grupo de origem e à mesma posição; desfazer depois de 10 s, ou por outra pessoa, é recusado com mensagem clara; o histórico da tarefa mostra o avanço e a reversão. Testes de banco para os quatro casos.

### Etapa 6. Paleta de comandos (`feat/paleta-de-comandos`)

**Onde olhar.** `Main.dc.html`: "Buscar ou executar…", "Ctrl K", lista com código, rótulo e tipo, rodapé "↑↓ navegar, Enter abrir, Esc fechar", vazio "Nada encontrado. Tente o código da tarefa ou o nome do cliente."

**O que fazer.**

1. Componente `CommandPalette` do Astryx (`pnpm exec astryx component CommandPalette`), aberto por Ctrl K e Cmd K e por um botão no cabeçalho com `Kbd`.
2. Três grupos: tarefas (por código ou título), clientes, e ações (ir para Alertas, Resumo da diretoria, alternar claro/escuro, nova tarefa).
3. Busca de tarefas por uma Server Action somente leitura, com limite de 8 resultados e a mesma visibilidade da lista. Usar `listTasksForSearch` como base: ela já devolve filhas, que a busca da lista não acha.
4. Escolher uma tarefa abre o painel (`?tarefa=`); escolher um cliente navega para a tela dele.

**Aceite.** Abre em menos de 100 ms sem ir ao servidor; a busca espera 200 ms depois da última tecla; funciona só com teclado; não abre quando o foco está em um campo de texto que usa Ctrl K para outra coisa (não há nenhum hoje, mas testar).

### Etapa 7. Agrupar por prazo (`feat/agrupar-por-prazo`)

**Depende de** D1.

**O que fazer.** Opção "Agrupar por" no cabeçalho, na URL (`grupo=prazo`). Na camada de dados, uma função irmã de `listWorkspaceTaskGroups` que conta e pagina por faixa de prazo em America/Sao_Paulo: atrasadas, hoje, esta semana (até domingo, como o resumo diário), depois, sem prazo. Mesma paginação por grupo. Concluídas ficam em um grupo recolhido no fim.

**Aceite.** As contagens batem com as do agrupamento por etapa; a virada de meia-noite em São Paulo move a tarefa de grupo (teste com `now` fixo, como em `test/priorities.test.ts`); filtros de status, frente e busca continuam funcionando nos dois agrupamentos.

**Risco.** Médio: `TaskGroups.tsx` tem bastante estado por status. Preferir um componente irmão a generalizar o existente.

### Etapa 8. Alertas do agente (`feat/alertas-estados`)

**Onde olhar.** `Estados.dc.html`, "Aviso do agente" (aberto, visto, virou tarefa, resolvido) e "Falha e degradação"; `Main.dc.html`, visão de alertas.

**O que fazer.** Conferir `AgentAlertsView.tsx`, `AlertActions.tsx` e `AlertDetails.tsx` contra o quadro e completar o que faltar:

1. Aviso que virou tarefa mostra o código e "Abrir tarefa" (abre o painel da etapa 4). Na tarefa, o selo leva de volta ao aviso.
2. Barra de ritmo no aviso de verba: gasto do mês, verba e a marca do esperado para a data (`ProgressBar` do Astryx mais a marca; os números já estão em `agent_alerts.metrics`).
3. Linha de fonte sempre visível: "Fonte: Nekt, sincronizado em 18/12 às 06:05".
4. Vazios: "O agente ainda não rodou" (com o horário da primeira rodada) e "Nada em aberto".
5. Falha da última rodada com o texto do quadro. "Reabrir aviso" não entra (D10).

**Aceite.** Os quatro estados do aviso e os dois vazios aparecem com dados do seed (`pnpm db:seed` cria 4 alertas); nada muda nas regras do agente (`src/agent`).

### Etapa 9. Resumo da diretoria e painel do agente (`feat/diretoria-e-agente`)

**O que fazer.**

1. `DirectorSummary.tsx`: tabela de contas com gasto até ontem, verba mensal, barra de ritmo com a marca do esperado, situação e linha de total; a nota "Dados até ontem. O dia de hoje chega parcial e nunca entra na avaliação." Os dados vêm de `ad_account_daily` e das verbas, como o pacote do resumo diário (`src/assistant/overview-packet.ts`). Sem dado não é zero.
2. `CompanionPanel.tsx`: ponto do agente parado ou pulsando (`StatusDot` com `isPulsing`), texto do resumo e das respostas revelado palavra a palavra **depois** que chega (D6), perguntas sugeridas, cota visível ("26 de 30 nesta hora").
3. Estados do quadro: assistente não configurado, cota esgotada com o tempo até liberar, falha ao carregar com "Tentar de novo".

**Aceite.** Com movimento reduzido o texto aparece inteiro; a revelação não atrasa o leitor de tela (o texto completo entra de uma vez na região `aria-live`); nenhuma chamada nova à OpenAI.

### Etapa 10. Movimento (`feat/movimento`)

**Onde olhar.** `Movimento.dc.html`. Leia `pnpm exec astryx docs motion` antes.

| Momento | Duração | Curva |
| --- | --- | --- |
| Resposta a hover e toque | 120 ms | saída rápida |
| Mudança de estado no lugar | 200 ms | padrão |
| Painéis, busca, troca de tela | 300 ms | saída rápida |
| Momento com significado (concluir, item novo, barra de ritmo) | 520 a 600 ms | padrão; mola no círculo de concluir |

Curvas: saída rápida `cubic-bezier(.2,.8,.2,1)`, padrão `cubic-bezier(.4,0,.2,1)`, mola `cubic-bezier(.34,1.56,.64,1)`.

**O que fazer.** Mapear as durações e curvas para os tokens de movimento do tema. Seis animações: concluir tarefa (círculo, traço, risco no título, linha recolhe), item novo com clarão azul quando veio do agente, painel de detalhe (desliza 16 px), aviso com desfazer, fala do agente, barra de ritmo. Listas que reordenam usam o `animatedLayout` do `List`.

**Aceite.** Cada animação toca uma vez. Com `prefers-reduced-motion: reduce` nada anima e tudo aparece no estado final. Nenhuma animação bloqueia clique.

### Etapa 11. Telefone (`feat/telefone`)

**Onde olhar.** `Celular.dc.html`.

**O que fazer.** Faixa "Seu agente ordenou o dia às 08:31" (horário do último resumo), cartões de prioridade no topo, barra de abas (D7) com `TabList` ou o que o `AppShell` oferecer para navegação inferior, e a folha do agente com atalhos que seguem a fila de prioridades. Alvos de toque de 44 px ou mais (já há teste: `test/accessible-labels-and-touch-targets.test.ts`).

**Aceite.** Em 390 x 844: sem rolagem horizontal, a criação rápida não empurra o bloco de prioridades para fora da primeira tela (hoje empurra; considerar recolher a barra de criação no telefone).

### Etapa 12. Acabamento (`chore/acabamento-experiencia`)

Vazios, carregando e falha de `Estados.dc.html` que ainda faltarem (`EmptyStates.tsx` já cobre parte); botões e campos nos cinco estados; prazo opcional na criação rápida (D9); modo compacto só se a D8 virar "sim" (é mudança de tema: tokens de espaçamento e altura, com a escolha guardada em cookie como o modo de cor em `src/app/theme-mode.ts`).

### Etapa 13. "Rodar agora" (`feat/rodar-agente-pela-tela`), opcional

**Depende de** D4.

1. Migração aditiva: tabela `agent_run_requests` (quem pediu, quando, estado, rodada resultante).
2. Server Action só para admin que grava o pedido; recusa se há pedido pendente ou se o último foi há menos de 10 minutos.
3. O worker (`src/worker/beat.ts`) lê pedidos pendentes e roda pelo mesmo caminho da rodada manual (`trigger: "manual"`: não segura o horário agendado nem resolve os avisos dele). A web continua sem a chave da Nekt.
4. Na tela: botão, "Rodando…", e o resultado ("Rodada concluída: 1 aviso novo" ou a falha).

**Aceite.** Sem worker no ar, o pedido fica pendente e a tela diz isso em vez de girar para sempre; dois cliques não geram duas rodadas; nenhum segredo passa pela web.

## 7. Verificação de cada etapa

1. `pnpm verify` (tipos, lint, testes, build). Precisa de Postgres pelas variáveis `PG*`.
2. Teste novo para o que mudou: regra de dados com banco e `now` fixo; tela com `happy-dom` e ações simuladas. Nenhum teste chama a rede.
3. Olhar no navegador com os dados do seed: 1440 x 900 e 390 x 844, claro e escuro, como admin e como membro.
4. Teclado: tudo que se faz com o mouse se faz com Tab, Enter, Esc e setas; o foco é visível e volta ao lugar ao fechar painel, folha e paleta.
5. `pnpm exec astryx doctor` quando o tema mudou.
6. Descrição do PR: o que mudou e por quê, como foi verificado (comandos e saída), risco e como desfazer, o que ficou de fora.

## 8. Riscos do plano inteiro

| Risco | Onde | Como reduzir |
| --- | --- | --- |
| Quebrar a tela principal ao mexer no editor e na lista | Etapas 4 e 7 | Caminho novo ao lado do antigo; remover o antigo só depois de uso |
| Regra de domínio contornada por estética (concluir em um clique, reabrir) | Etapa 5 | D2: o fluxo de 8 etapas não muda |
| Fila de prioridades mostrar pouco para quem não é admin | Etapa 0 | Atribuir responsáveis depois da importação; ou decidir que membro vê tarefas sem responsável dos clientes em que atua |
| Custo de leitura na Nekt com rodadas pela tela | Etapa 13 | Só admin, espera de 10 min, teto de leitura já existente (`NEKT_MAX_SCAN_BYTES`) |
| Paleta trocada sem aval da marca | Etapa 1 | D5; um commit, reversível |
| Animação atrapalhar em vez de explicar | Etapa 10 | Uma vez por evento, movimento reduzido respeitado, nada bloqueia clique |

## 9. Acompanhamento

| Etapa | Estado |
| --- | --- |
| 0. Fila de prioridades | Feita (PR #87) |
| 1. Paleta | Feita (PR #88) |
| 2. Estados da linha de tarefa | Feita (PR #91, com o commit do #89) |
| 3. Bloco de prioridades v2 | Feita (PR #90), junto com a etapa 4; D11 aplicada |
| 4. Painel de detalhe com link direto | Feita (PR #90) |
| 5. Avançar com desfazer | Feita (PR #92) |
| 6. Paleta de comandos | Feita (PR #93) |
| 7. Agrupar por prazo | Feita (PR #94) |
| 8. Alertas do agente | Feita (PR #95) |
| 9. Resumo da diretoria e painel do agente | Feita (PR #96) |
| 10. Movimento | Feita (PR #98) |
| 11. Telefone | Feita (PR #99) |
| 12. Acabamento | Feita (PR #100); D9 aplicada, D8 adiada |
| 13. "Rodar agora" | Feita (PR #101), D4 aplicada |

## 10. Texto para iniciar a execução em outro ambiente

Copie e cole no agente ou passe para quem for executar:

> Você vai implementar o plano de `docs/plano-experiencia.md` no repositório Inout. Antes de escrever código, leia por inteiro `AGENTS.md`, esse plano e o arquivo de `docs/prototipo/` indicado na etapa. Comece pela etapa 1 e siga a ordem da seção 4. Para cada etapa: crie uma branch a partir da `main` atualizada com o nome indicado, implemente só o que a etapa descreve, escreva os testes, rode `pnpm verify`, olhe a tela no navegador nos dois modos de cor e em 390 x 844, e abra um PR em rascunho com a descrição no formato do `AGENTS.md`. Nas decisões da seção 3 que não tiverem resposta, siga o padrão recomendado e diga isso no PR. Não mude os pesos da fila de prioridades, não mude as regras do agente em `src/agent`, não use dados reais de cliente e não coloque segredo no repositório. Se uma etapa pedir algo que o `AGENTS.md` proíbe, pare e pergunte.
