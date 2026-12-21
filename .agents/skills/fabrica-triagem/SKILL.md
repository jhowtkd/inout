---
name: fabrica-triagem
description: Triagem automática de issues do jhowtkd/inout, só as abertas pelo jhowtkd, para a fábrica do T3. Só lê e devolve um JSON. As regras moraram aqui e agora estão no repo jhowtkd/fabrica. Use quando a rotina da fábrica, ou o Jhonatan, pedir a triagem de uma issue por número ou link.
---

# Fábrica: triagem (ponteiro)

A skill vive no repo privado `jhowtkd/fabrica`. Faça `git -C /home/ubuntu/.t3/projects/fabrica fetch -q origin`, leia `git -C /home/ubuntu/.t3/projects/fabrica show origin/main:skills/fabrica-triagem/SKILL.md` e siga-a, junto com o `GUIA.md` e o `fabrica.config` do mesmo repo. Nada é lido da árvore de trabalho do clone, só de `origin/main`.

As regras próprias do Inout (autor das issues, pontos de segurança sempre `ready-for-human`, contexto, validação) estão em `docs/agents/fabrica-t3.md` deste repo. A fábrica do Inout está pausada. Se o clone não existir ou o `fetch` falhar, pare e relate: não use uma cópia antiga destas regras.
