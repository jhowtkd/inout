# Retrospectiva da fábrica: Inout

Uma entrada por PR mesclado, com link e data do merge. Causa comprovada, onde foi detectada, correção e o que escapou da primeira validação. Duas fontes para o mesmo incidente contam uma vez.

## PR #142 — Manter prioridades e ações acessíveis em telas baixas e intermediárias (#110)

Merge: 2026-12-21 (`1451c57`), título: [Manter prioridades e ações acessíveis em telas baixas e intermediárias](https://github.com/jhowtkd/inout/pull/142).

- **Filtros recolhidos escondiam a busca ativa** (detectado pelo Kody, severidade alta, rodada 1): a classe que recolhe os filtros em telas baixas envolvia também o campo de busca; com a busca aplicada pela URL, a lista ficava filtrada sem campo visível nem caminho de limpeza. Escapou da primeira validação porque o teste novo cobria só o estado sem filtro. Correção: recolher apenas quando não há filtro ativo (`hasNarrowingFilter`), com teste do estado com busca.
- **Stubs de `matchMedia` nunca instalados** (detectado pelo Kody, severidade média, rodada 1; o próprio PR já tinha corrigido três arquivos pelo mesmo motivo): o `matchMedia` nativo do happy-dom casa `(max-width: 1279px)` na largura padrão (1024), e os guardas `if (!window.matchMedia)` / `??=` nunca substituíam o stub `matches: false` pretendido — as suítes rodavam no layout compacto sem exercitar o desktop. Correção: atribuição incondicional do stub nos arquivos restantes. Mesma causa repetida dentro do mesmo PR (conta uma vez).
- **Flash do layout largo entre 1024–1279px** (Kody, severidade baixa): o `useMediaQuery` rende falso no primeiro render (snapshot de servidor), comportamento já documentado para todas as larguras compactas. Não aplicado: separar o breakpoint de docking manteria o painel fixo do agente na faixa 1024–1279, contra o critério UX-31 da issue; correção real exigiria leitura síncrona no primeiro render, com risco de mismatch de hidratação. Registrado no PR como decisão.

## PR #144 — Explicar por que a caixa de conclusão está bloqueada (#120)

Merge: 2026-12-21 (`03670b4`), título: [Explicar por que a caixa de conclusão está bloqueada](https://github.com/jhowtkd/inout/pull/144).

- **Corrida de mensagens na caixa bloqueada** (detectado pelo Kody, severidades média/média/baixa, rodada 1): testar `isUmbrella` antes de `isDone` fazia o guarda-chuva concluído anunciar "Avance pelas filhas" (passo inexistente quando todas as filhas estão concluídas), e o guarda-chuva sem filhas recebia a mesma orientação sem nenhuma filha na tela; o fallback genérico de avanço podia ainda imprimir rótulo vazio. Escapou da primeira validação porque os testes cobriam só um motivo por vez, sem cruzar guarda-chuva × concluída/sem filhas. Correção: `isDone` com precedência, guarda-chuva sem filhas orientando a adicionar uma no editor, e o bloqueio de avanço restrito ao Briefing sem tipo — com testes dos cruzamentos.
- **Corpo do PR reescrito pelo Kody derruba o contador de rodadas** (detectado por `rodadas-kody.py checar`, saída 4 "SEM DADO"): a seção Registro e a linha `Rodadas de comentários: <n> de <limite>` sumiram do corpo, travando o fluxo até repor a seção (sem apagar o texto do Kody). `gh pr edit` também falhou na GraphQL legada de Projects; o `PATCH` pela API de REST funcionou. Lição: depois do resumo do Kody, conferir corpo e contador antes de rodar `checar`.
