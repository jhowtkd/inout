---
title: PR só de documentação - aponte erro de regra, não redação
scope: pull-request
severity_min: high
enabled: true
---

Se todos os arquivos alterados no PR são texto (`.md`, `docs/`, skills, `fabrica.config` ou outro arquivo de configuração sem código), comente apenas erro de regra:

- contradição entre dois trechos, ou com outra regra já escrita;
- número, limite, prazo, nome de arquivo, comando ou chave de configuração errados ou inexistentes;
- passo que falta, ou que deixa um caso sem desfecho (por exemplo, uma espera sem fim);
- regra que afrouxa uma trava de segurança ou um limite que o texto diz ser duro.

Não comente redação, estilo, ordem das frases, escolha de palavras, tamanho de parágrafo nem acentuação. Se o PR toca qualquer arquivo de código, ignore esta regra.
