// O desenho de cada tela, a partir de dados.js. Devolve HTML; quem reage a clique é o app.js.
window.TELAS = (() => {
  const F = window.FICCAO;

  // ---------- Peças ----------
  const TRACOS = {
    lupa: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    mais: '<path d="M12 5v14M5 12h14"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    visto: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.7 2.7L16 9.6"/>',
    pessoas: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.4-3.8 2.9-6 6.5-6s6.1 2.2 6.5 6M15.5 4.8a3.5 3.5 0 0 1 0 6.4M18 14.6c2 .8 3.2 2.7 3.5 5.4"/>',
    triangulo: '<path d="M12 4 2.8 20h18.4L12 4Z"/><path d="M12 10v4.5M12 17.2v.1"/>',
    barras: '<path d="M6 16v-5M12 16V4.5M18 16V8M3.5 20.5h17"/>',
    cima: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    volta: '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
    abrir: '<path d="m5.5 15 6.5-6.5 6.5 6.5"/>',
    fechar: '<path d="M6 6l12 12M18 6 6 18"/>',
    elo: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    pontos: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
    lapis: '<path d="M4 20l1-4.5L16.5 4 20 7.5 8.5 19 4 20ZM14 6.5 17.5 10"/>',
    divisa: '<path d="m7 10 5 5 5-5"/>',
    pausa: '<circle cx="12" cy="12" r="9"/><path d="M9.8 9v6M14.2 9v6"/>',
    relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.3l3.3 2"/>',
    funil: '<path d="M4 5h16l-6.2 7.3V19l-3.6-2v-4.7L4 5Z"/>',
    certo: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  };
  const icone = (nome, classe = "") =>
    `<svg class="icone ${classe}" viewBox="0 0 24 24" aria-hidden="true">${TRACOS[nome]}</svg>`;

  const ETAPAS = ["Não iniciado", "Briefing", "A fazer", "Fazendo", "Aprovação interna", "Aprovação cliente", "Aguardando cliente", "Concluído"];
  // Círculo de traço 2 com fatia de n/8; o vazio é tracejado e o concluído é cheio com visto.
  const etapa = (n, destaque = false) => {
    const volta = 2 * Math.PI * 3;
    const miolo =
      n === 0 ? '<circle cx="10" cy="10" r="8" stroke-dasharray="3.1 3.18"/>'
      : n === 7 ? '<circle cx="10" cy="10" r="9" class="cheio"/><path d="m6.3 10.3 2.5 2.5 4.9-5.2" class="furo"/>'
      : `<circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="3" stroke-width="6" stroke-dasharray="${(volta * n / 8).toFixed(2)} ${volta.toFixed(2)}" transform="rotate(-90 10 10)"/>`;
    return `<svg class="etapa${destaque ? " destaque" : ""}" viewBox="0 0 20 20" role="img" aria-label="${ETAPAS[n]}"><title>${ETAPAS[n]}</title>${miolo}</svg>`;
  };

  // O ângulo da esquerda; o da direita é o espelho dele. As quinas de fora são levemente arredondadas.
  const ANGULO = "M7.8 18 12.14 10.67Q12.6 9.9 13.5 9.9H15.6L11.3 18 15.6 26.1H13.5Q12.6 26.1 12.14 25.33Z";
  let gradientes = 0;
  const simbolo = (tamanho = 36) => {
    const id = `marca-${++gradientes}`;
    return `<svg class="simbolo" width="${tamanho}" height="${tamanho}" viewBox="0 0 36 36" aria-hidden="true">
      <defs><linearGradient id="${id}"><stop stop-color="#b479ff"/><stop offset="1" stop-color="#45ffff"/></linearGradient></defs>
      <rect width="36" height="36" rx="9" fill="url(#${id})"/>
      ${["", ' transform="matrix(-1 0 0 1 36 0)"'].map((espelho) => `<path${espelho} d="${ANGULO}" fill="#101426"/>`).join("")}</svg>`;
  };
  const logo = () => `<span class="logo"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <rect width="20" height="20" rx="5" class="logo-fundo"/><rect x="5" y="5" width="4" height="10" rx="1" class="logo-cheia"/><rect x="11.6" y="5.6" width="2.8" height="8.8" rx=".6" class="logo-vazia"/></svg>Inout</span>`;
  const avatar = (iniciais) => `<span class="avatar" aria-hidden="true">${iniciais}</span>`;

  // Um lugar só para link e botão. `ir` é rota; sem `ir`, o botão é inerte ou traz o próprio atributo.
  const botao = (texto, { ir, tipo = "segundo", attr = "data-inerte", classe = "" } = {}) =>
    ir ? `<a class="botao ${tipo} ${classe}" href="#${ir}">${texto}</a>`
       : `<button type="button" class="botao ${tipo} ${classe}" ${attr}>${texto}</button>`;
  const botaoIcone = (nome, rotulo, attr = "data-inerte") =>
    `<button type="button" class="so-icone" aria-label="${rotulo}" title="${rotulo}" ${attr}>${icone(nome)}</button>`;

  // `junto` repete o dado na linha de apoio do celular, onde a coluna da direita some.
  const linha = ({ marca = "", titulo, ir, apoio, dado = "", junto = "", acao = "" }) => `
    <li class="linha">
      ${marca}
      <div class="texto"><a class="nome" href="#${ir}">${titulo}</a><span class="apoio">${apoio}${junto && `<span class="so-celular">${junto}</span>`}</span></div>
      ${dado && `<span class="dado${junto ? " so-computador" : ""}">${dado}</span>`}
      ${acao}
    </li>`;
  // O título da seção fica fora do cartão, na linha de cima.
  const secao = (titulo, extra = "") => `<div class="secao"><h2>${titulo}</h2>${extra}</div>`;
  const cartao = (conteudo, { titulo = "", extra = "", alto = false, linhas = "", classe = "", rotulo = titulo } = {}) => `
    ${titulo && secao(titulo, extra)}
    <section class="cartao vidro ${alto ? "alto" : ""} ${classe}" ${rotulo && `aria-label="${rotulo}"`}>
      ${linhas ? `<ul class="linhas ${linhas}">${conteudo}</ul>` : conteudo}
    </section>`;
  const rodape = (resumo, acoes, classe = "") => `<section class="rodape cartao vidro ${classe}" aria-label="Resumo"><div class="resumo">${resumo}</div><div class="acoes">${acoes}</div></section>`;
  const contas = (...itens) => itens.map((item) => `<p class="conta">${item}</p>`).join("");
  const frase = (forte, resto) => `<p class="frase"><strong>${forte}</strong> <span>${resto}</span></p>`;
  const titulo = (texto, sub = "", extra = "", extraSub = "") => `
    <div class="titulo"><h1 tabindex="-1">${texto}</h1>${extra}</div>
    ${sub && `<div class="sub"><p>${sub}</p>${extraSub}</div>`}`;

  const daTarefa = (t, extra = {}) => linha({ marca: etapa(t.etapa), titulo: t.titulo, apoio: t.cliente, dado: t.prazo ?? "", ir: rotaDe(t), ...extra });
  const rotaDe = (t) => (t.cod === "IN-9004" ? "tarefa-sem-tipo" : "tarefa");

  const semana = (dias) => {
    const hoje = dias.findIndex(([, , , tipo]) => tipo === "hoje");
    return `<ol class="semana">${dias.map(([dia, n, conta = "", tipo = ""], i) => {
      const prazos = typeof conta === "number";
      const classes = [tipo, prazos && "cheio", i < hoje && "passado"].filter(Boolean).join(" ");
      return `<li class="${classes}"${i === hoje ? ' aria-current="date"' : ""}><span class="dia">${dia}</span><span class="n">${n}</span>
        <span class="embaixo">${conta}${prazos ? `<span class="oculto"> ${conta === 1 ? "prazo" : "prazos"}</span>` : ""}</span></li>`;
    }).join("")}</ol>`;
  };

  // ---------- Cobrança ----------
  const EXTENSO = ["Nenhum", "Um", "Dois", "Três", "Quatro", "Cinco", "Seis", "Sete", "Oito", "Nove", "Dez", "Onze"];
  const TOTAL_PARADAS = F.assuntos.reduce((soma, a) => soma + a.n, 0);
  const escolhidos = (ids) => F.assuntos.filter((a) => ids.includes(a.id));
  const contar = (ids) => escolhidos(ids).reduce((soma, a) => soma + a.n, 0);

  const mensagem = (canal, tom, ids) => {
    const itens = escolhidos(ids);
    const um = itens.length === 1;
    const qtd = `${EXTENSO[itens.length]} ${um ? "assunto" : "assuntos"}`;
    const formal = tom === "formal";
    const email = canal === "email";
    return {
      assunto: formal ? `${qtd} ${um ? "aguarda" : "aguardam"} o retorno de vocês` : `${qtd} para vocês responderem`,
      abertura: formal
        ? `${email ? "Prezados, bom dia." : "Olá, bom dia."} Para dar sequência ao trabalho, precisamos do retorno de vocês em ${qtd.toLowerCase()}:`
        : `${email ? "Olá" : "Oi"}, tudo bem? ${qtd} ${um ? "precisa" : "precisam"} do retorno de vocês para andar:`,
      itens: itens.map((a) => `${a.nome}: ${a.itens} (prazo era ${a.data})`),
      fecho: formal
        ? `Caso ${um ? "ele não seja mais necessário" : "algum deles não seja mais necessário"}, basta nos avisar para que possamos encerrá-lo.`
        : `Se ${um ? "ele" : "algum deles"} não vale mais, é só me avisar que eu encerro.`,
    };
  };
  const corpoMensagem = (canal, m) => `
    ${canal === "email" ? `<p class="linha-assunto"><span class="apoio">Assunto</span> <strong>${m.assunto}</strong></p>` : ""}
    <p>${m.abertura}</p><ol>${m.itens.map((i) => `<li>${i}</li>`).join("")}</ol><p>${m.fecho}</p>`;

  const tarefas = (n) => `${n} ${n === 1 ? "tarefa" : "tarefas"}`;
  const maiuscula = (texto) => texto[0].toUpperCase() + texto.slice(1);
  const caixa = (a, ids, onde = "assunto") => `<input type="checkbox" id="${onde}-${a.id}" data-assunto="${a.id}" data-foco="${a.id}" ${ids.includes(a.id) ? "checked" : ""}>`;

  const telaCobranca = (canal) => ({ selecao, tom }) => {
    const n = contar(selecao);
    const vazio = n === 0;
    const visiveis = F.assuntos.filter((a, i) => i < 3 || selecao.includes(a.id));
    const app = canal === "email" ? "e-mail" : "WhatsApp";
    return `
      ${titulo("Cobrança para a Girassol",
        vazio ? "Nenhum assunto escolhido."
          : `${EXTENSO[selecao.length]} ${selecao.length === 1 ? "assunto soma" : "assuntos somam"} ${n} das ${TOTAL_PARADAS} tarefas paradas.`,
        "", '<a class="ligacao" href="#assuntos">Ver os 11</a>')}
      <section class="cartao vidro" aria-label="Assuntos da mensagem"><ul class="linhas">${visiveis.map((a) => `
        <li class="linha marcavel">${caixa(a, selecao)}<label for="assunto-${a.id}" class="texto"><span class="nome">${a.nome}</span><span class="apoio"><span class="so-computador">${maiuscula(a.itens)}, desde ${a.prazo}</span><span class="so-celular">${tarefas(a.n)}: ${a.itens}</span></span></label>
          <span class="dado so-computador">${tarefas(a.n)}</span></li>`).join("")}</ul></section>
      ${secao("Mensagem", `
        <nav class="seletor" aria-label="Canal da mensagem">
          <a href="#cobranca" ${canal === "whatsapp" ? 'aria-current="page"' : ""}>WhatsApp</a>
          <a href="#cobranca-email" ${canal === "email" ? 'aria-current="page"' : ""}>E-mail</a>
        </nav>`)}
      <section class="cartao vidro alto mensagem ${canal}" aria-label="Texto da mensagem">
        ${botaoIcone("lapis", "Editar mensagem")}
        ${vazio ? "<p>Escolha ao menos um assunto para montar a mensagem.</p>" : corpoMensagem(canal, mensagem(canal, tom, selecao))}
      </section>
      ${rodape(frase("Você confere e envia", vazio ? "Falta escolher um assunto" : `Ao abrir, a data fica registrada ${n === 1 ? "na tarefa" : `nas ${n} tarefas`}`),
        botao("Copiar", { attr: vazio ? "disabled" : "data-inerte" }) + botao(`Abrir no ${app}`, { tipo: "principal", attr: vazio ? "disabled" : "data-inerte" }))}`;
  };

  // ---------- Tarefa aberta ----------
  const acoesTarefa = () => `<span class="salvo">${icone("certo")}Salvo</span>${botaoIcone("elo", "Copiar link")}${botaoIcone("pontos", "Mais ações")}`;
  const campo = (rotulo, valor) => `<div><dt>${rotulo}</dt><dd>${valor}</dd></div>`;
  const telaTarefa = ({ cliente, cod, nome, n, caixaTipo = "", falta = "", proxima, bloqueada, campos: outros, prazo, descricao, resto, subtarefa, historico }) => ({ lerTudo }) => `
    <article class="tarefa cartao vidro alto">
      <div class="tarefa-topo"><p class="apoio"><span>${cliente}</span><span>${cod}</span></p><div class="tarefa-acoes">${acoesTarefa()}<a class="so-icone" href="#tarefas" aria-label="Fechar" title="Fechar">${icone("fechar")}</a></div></div>
      <h1 tabindex="-1">${nome}</h1>
      <section class="caixa-etapa bloco" aria-label="Etapa">
        <div class="cabeca-etapa">${etapa(n, true)}<button type="button" class="troca-etapa" data-inerte>${ETAPAS[n]}${icone("divisa")}</button><span class="apoio">etapa ${n + 1} de 8</span></div>
        <div class="tracos" aria-hidden="true">${ETAPAS.map((_, i) => `<i class="${i <= n ? "cheio" : ""}"></i>`).join("")}</div>
        ${falta && `<p class="falta" data-falta role="status">${falta}</p>`}${caixaTipo}
        ${botao(`Avançar para ${proxima}`, { tipo: "principal", attr: `data-inerte data-avancar ${bloqueada ? "disabled" : ""}` })}
      </section>
      <dl class="campos bloco">${campo("Prazo", prazo)}${outros}</dl>
      <section><h2>Descrição</h2><div class="descricao bloco">${descricao.map((p) => `<p>${p}</p>`).join("")}
        ${resto ? (lerTudo ? `<p>${resto}</p>` : "") + `<button type="button" class="quieto" data-ler data-foco="ler">${lerTudo ? "Ler menos" : "Ler tudo"}</button>` : ""}</div></section>
      ${subtarefa ? `<section><h2>Subtarefas <span class="apoio">1 de 1</span></h2><p class="subtarefa bloco">${etapa(7, true)}<span>${subtarefa.titulo}</span><span class="apoio">${subtarefa.prazo}</span></p></section>` : ""}
      <div class="tarefa-pe"><button type="button" class="quieto" data-inerte>${icone("mais", "leve")}Adicionar</button>
        <details><summary class="quieto">Histórico${icone("divisa", "leve gira")}</summary><ul>${historico.map((h) => `<li>${h}</li>`).join("")}</ul></details></div>
    </article>`;
  const pessoa = (nome, iniciais) => `<span class="pessoa">${avatar(iniciais)}${nome}</span>`;

  // ---------- Tarefas ----------
  const ABAS = [["atrasadas", "Atrasadas", "tarefas"], ["a-vencer", "A vencer", "tarefas/a-vencer"], ["sem-prazo", "Sem prazo", "tarefas/sem-prazo"], ["com-cliente", "Com o cliente", "tarefas/com-cliente"]];
  const telaTarefas = (aba) => () => {
    const itens = F.listas[aba];
    const total = F.grupos[aba];
    const faltam = total - 6;
    const corpo = aba === "atrasadas"
      ? cartao(itens.urgentes.map((cod) => F.hoje.find((t) => t.cod === cod)).map((t, i) => daTarefa(t, { marca: etapa(t.etapa, i === 0) })).join(""), { titulo: "Urgentes", linhas: "baixas", alto: true })
        + cartao(itens.recentes.map((t) => daTarefa(t)).join(""), { titulo: "Mais recentes", linhas: "baixas" })
      : cartao(itens.map((t) => daTarefa(t)).join(""), { titulo: { "a-vencer": "Do prazo mais próximo", "sem-prazo": "Criadas por último", "com-cliente": "Do prazo mais antigo" }[aba], linhas: "baixas", alto: true });
    const resumo = contas(aba === "atrasadas" ? "4 paradas há mais de 6 meses" : `${total} neste grupo`);
    return `
      ${titulo("Tarefas", "", `<button type="button" class="so-icone so-celular" aria-label="Filtrar" data-inerte>${icone("funil")}</button>`)}
      <div class="barra-abas"><nav class="abas-tarefas" aria-label="Grupos de tarefas">${ABAS.map(([id, nome, rota]) =>
        `<a href="#${rota}" ${id === aba ? 'aria-current="page"' : ""}><span>${nome}</span> <span class="quantas">${F.grupos[id]}</span></a>`).join("")}</nav>
        <button type="button" class="filtrar so-computador" data-inerte>${icone("funil")}Filtrar</button></div>
      ${corpo}
      ${rodape(resumo, faltam > 0 ? botao(`Mostrar mais ${faltam}`) : "", "fino")}`;
  };

  // ---------- Telas ----------
  const marca = (texto) => `<span class="iniciais" aria-hidden="true">${texto}</span>`;
  const DIVISAO_GASTO = `<ul class="barra-gasto">${F.gasto.map(([nome, curto, pct], i) => `
    <li style="--parte:${pct};--largura:${(pct / F.gasto[0][2]) * 100}%" class="${i === 0 ? "maior" : ""}"><span class="quem"><span class="so-computador">${nome}</span><span class="so-celular">${curto}</span></span><span class="fatia"></span><strong>${pct}%</strong></li>`).join("")}</ul>`;

  const CORPO = {
    hoje: () => `
      ${titulo("Nada vence hoje", "O próximo prazo é na quinta: Vitrine de outono, da Padaria Três Trigos.")}
      ${cartao(semana(F.semana), { classe: "caixa-semana", rotulo: "Prazos da semana" })}
      ${cartao(F.hoje.map((t, i) => daTarefa(t, { marca: etapa(t.etapa, i === 0), dado: `era para ${t.prazo}`, junto: `, era para ${t.prazo}`, acao: i === 0 ? botao("Continuar", { ir: "tarefa", tipo: "principal" }) : "" })).join(""),
        { titulo: "Bom momento para retomar uma destas", linhas: "altas", alto: true })}
      ${rodape(contas(`${F.grupos.atrasadas - 3} outras atrasadas`, `${F.grupos["com-cliente"]} com o cliente`, `${F.grupos["sem-prazo"]} sem prazo`), botao("Ver todas", { ir: "tarefas" }))}`,

    "hoje-cheio": () => `
      ${titulo("Hoje está cheio", "São 9 prazos, e amanhã está livre.")}
      ${cartao(semana(F.semanaCheia), { classe: "caixa-semana", rotulo: "Prazos da semana" })}
      ${cartao(F.cheio.map((t, i) => daTarefa(t, { marca: etapa(t.etapa, i === 0), dado: "vence hoje", junto: ", vence hoje", acao: i === 0 ? botao("Começar", { ir: "tarefa", tipo: "principal" }) : "" })).join(""),
        { titulo: "Comece por estas três", linhas: "altas", alto: true })}
      ${rodape(contas("Mais 6 para hoje"), botao("Ver todas", { ir: "tarefas" }))}`,

    tarefas: telaTarefas("atrasadas"),
    "tarefas/a-vencer": telaTarefas("a-vencer"),
    "tarefas/sem-prazo": telaTarefas("sem-prazo"),
    "tarefas/com-cliente": telaTarefas("com-cliente"),

    tarefa: telaTarefa({
      cliente: "Clínica Girassol", cod: "IN-9001", nome: F.hoje[0].titulo, n: 3, proxima: "Aprovação interna",
      prazo: '9 mar <span class="apoio">há 12 dias</span>',
      campos: campo("Responsável", pessoa(F.eu.nome, F.eu.iniciais)) + campo("Prioridade", "Urgente") + campo("Frente", "Mídia paga"),
      ...F.tarefa,
    }),
    "tarefa-sem-tipo": telaTarefa({
      cliente: "Livraria Capivara", cod: "IN-9004", nome: "Campanha de inverno", n: 1, proxima: "A fazer", bloqueada: true,
      falta: "Escolha o tipo de atividade para avançar.",
      caixaTipo: `<div class="escolha"><select data-tipo aria-label="Tipo de atividade"><option value="">Tipo de atividade</option><option>Campanha</option><option>Peça avulsa</option><option>Relatório</option></select>${icone("divisa", "leve")}</div>`,
      prazo: '30 mar <span class="apoio">em 9 dias</span>',
      campos: campo("Responsável", pessoa("Carla Amostra", "CA")) + campo("Prioridade", "Normal") + campo("Frente", "Conteúdo"),
      ...F.tarefaSemTipo,
    }),

    alertas: () => `
      ${titulo("Duas contas sem gasto", "As duas são da Clínica Girassol. Não há outro alerta aberto.")}
      <section class="cartao vidro alto alertas" aria-label="Alertas abertos">${F.alertas.map((a, i) => `
        <details name="alerta" ${i === 0 ? "open" : ""}><summary class="linha">${icone("pausa")}<span class="texto"><span class="nome">${a.conta}</span><span class="apoio">Sem gasto desde ${a.desde}</span></span><span class="dado">${a.dias} dias</span>${icone("divisa", "leve gira")}</summary>
          <div class="orientacao"><p>${a.texto}</p><div class="acoes">${botao("Criar tarefa", { tipo: "principal" })}${botao("Abrir conta")}<button type="button" class="quieto" data-inerte>Marcar como visto</button></div></div></details>`).join("")}</section>
      ${cartao(F.resolvidos.map((r) => `<li class="linha">${icone("visto")}<div class="texto"><span class="nome">${r.titulo}</span><span class="apoio">${r.como}</span></div><span class="dado">${r.quando}</span></li>`).join(""),
        { titulo: "Resolvidos", extra: '<button type="button" class="ligacao" data-inerte>Ver os 8</button>', linhas: "baixas" })}
      ${rodape(frase(`Verificado hoje às ${F.checou}`, "Dados até 20 de março"), botao("Verificar agora"))}`,

    clientes: () => `
      ${titulo("Clientes", "São 18. Comece por estes três.", botao("Novo cliente"))}
      <section class="cartao vidro alto" aria-label="Por onde começar"><ul class="linhas baixas">${F.clientes.map((c, i) =>
        linha({ marca: marca(c.iniciais), titulo: c.nome, apoio: c.motivo, dado: c.prazo, ir: "cliente", acao: i === 0 ? botao("Ver alertas", { ir: "alertas", tipo: "principal" }) : "" })).join("")}</ul></section>
      ${cartao(F.esperando.map((c) => linha({ marca: marca(c.iniciais), titulo: c.nome, apoio: `Prazo mais antigo: ${c.desde}`, dado: tarefas(c.n), ir: "cliente" })).join(""),
        { titulo: "Esperando resposta do cliente", extra: '<a class="ligacao" href="#tarefas/com-cliente">Ver os 9</a>', linhas: "baixas" })}
      ${rodape(`<label class="busca">${icone("lupa")}<span class="oculto">Buscar cliente pelo nome</span><input type="search" placeholder="Buscar cliente pelo nome"></label>`, botao("Ver todos"))}`,

    cliente: () => `
      ${titulo("Clínica Girassol", "A maior parte do que atrasou espera resposta do cliente.", `<span class="so-computador mais-acoes">${botaoIcone("pontos", "Mais ações")}</span>`)}
      ${cartao(`<h2 class="apoio">Com quem estão os 26 atrasos</h2>
        <ul class="dividida"><li style="--parte:8"><strong>8</strong> <span>Com a agência</span></li><li style="--parte:18"><strong>18</strong> <span>Esperando a clínica</span></li></ul>`, { classe: "caixa-barra" })}
      ${cartao(
        linha({ marca: icone("pausa"), titulo: "Duas contas sem gasto", apoio: "Desde 1 e 18 de março", ir: "alertas", acao: botao("Ver alertas", { ir: "alertas", tipo: "principal" }) })
        + daTarefa(F.hoje[0], { apoio: "Em Fazendo, com você" })
        + linha({ marca: icone("relogio"), titulo: "Semana da Saúde", apoio: "4 tarefas esperam resposta", dado: "desde 12 jan", junto: ", desde 12 jan", ir: "cobranca" }),
        { titulo: "Próximos passos", linhas: "altas", alto: true })}
      ${rodape(contas("39 tarefas abertas", "3 contas de anúncio", "R$ 3,1 mil em março"), botao("Ver tarefas", { ir: "tarefas" }))}`,

    cobranca: telaCobranca("whatsapp"),
    "cobranca-email": telaCobranca("email"),

    assuntos: ({ selecao, ordem }) => {
      const itens = [...F.assuntos].sort((a, b) => (ordem === "antigos" ? a.ordem - b.ordem : b.n - a.n || a.ordem - b.ordem));
      const n = contar(selecao);
      const opcao = (id, nome) => `<button type="button" data-ordem="${id}" data-foco="ordem-${id}" aria-pressed="${ordem === id}">${nome}</button>`;
      return `
        ${titulo("Assuntos parados", "11 assuntos esperam resposta da Girassol.", "", `<div class="seletor" role="group" aria-label="Ordem dos assuntos">${opcao("mais", "Mais tarefas")}${opcao("antigos", "Mais antigos")}</div>`)}
        <section class="cartao vidro alto caixa-tabela so-computador" aria-label="Assuntos"><div class="tabela" tabindex="0" role="region" aria-label="Lista de assuntos"><table>
          <thead><tr><th scope="col">Assunto</th><th scope="col">Tarefas</th><th scope="col">Primeiro prazo</th></tr></thead>
          <tbody>${itens.map((a) => `<tr><th scope="row"><span class="marcavel">${caixa(a, selecao)}<label for="assunto-${a.id}">${a.nome}</label></span></th><td>${a.n}</td><td>${a.prazo}</td></tr>`).join("")}</tbody>
        </table></div></section>
        <section class="cartao vidro alto so-celular" aria-label="Assuntos"><ul class="linhas">${itens.map((a) => `
          <li class="linha marcavel">${caixa(a, selecao, "linha")}<label for="linha-${a.id}" class="texto"><span class="nome">${a.nome}</span><span class="apoio">${tarefas(a.n)}, ${a.n === 1 ? "venceu" : "a primeira venceu"} em ${a.prazo}</span></label></li>`).join("")}</ul></section>
        ${rodape(`<div role="status">${frase(`${selecao.length} ${selecao.length === 1 ? "assunto" : "assuntos"}<span class="so-computador"> na mensagem</span>`, `${n} das ${TOTAL_PARADAS} tarefas<span class="so-computador"> paradas</span>`)}</div>`,
          selecao.length ? botao("Usar na mensagem", { ir: "cobranca", tipo: "principal" }) : botao("Usar na mensagem", { tipo: "principal", attr: "disabled" }), "solto")}`;
    },

    diretoria: () => `
      ${titulo("Março até aqui", "R$ 64 mil em anúncios no Meta, em 9 clientes.")}
      ${cartao(`<h2 class="apoio">Como o gasto se divide, até 20 de março</h2>${DIVISAO_GASTO}`, { classe: "caixa-barra" })}
      ${cartao(
        linha({ titulo: "5 contas sem verba", apoio: "Sem ela, não dá para ver o ritmo do mês", ir: "diretoria", acao: botao("Definir verbas", { tipo: "principal" }) })
        + linha({ titulo: "Clínica Girassol", apoio: "18 dos 26 atrasos esperam o cliente", dado: "26 atrasos", ir: "cliente" })
        + linha({ titulo: "Móveis Jatobá", apoio: "Tudo venceu há mais de 30 dias", dado: "4 atrasos", ir: "clientes" }),
        { titulo: "Para decidir", linhas: "altas", alto: true })}
      ${rodape(frase("Quatro em cada dez tarefas abertas estão atrasadas", `${F.emAtraso} de ${F.abertas}: ${F.grupos.atrasadas} com a agência e ${F.grupos["com-cliente"]} com o cliente`), botao("Ver por cliente"))}`,
  };

  // ---------- Agente: recado por tela ----------
  const recadoCobranca = ({ tom }) => ({
    curto: "Escolhi os três assuntos com mais tarefas paradas.",
    recado: "Escolhi os três assuntos com mais tarefas paradas. Se preferir, a mensagem pode ficar mais formal.",
    acao: botao(tom === "formal" ? "Voltar ao tom normal" : "Deixar mais formal", { attr: 'data-tom data-foco="tom"' }),
  });
  const conversa = {
    curto: "Plano de mídia de Páscoa depende só de você.",
    recado: `<span class="pergunta">Qual urgente depende só de mim?</span>O plano de mídia da Páscoa. Está com você, em Fazendo.
      <a class="citada" href="#tarefa">${etapa(3)}<span><strong>Plano de mídia de Páscoa</strong><span class="apoio">IN-9001, Clínica Girassol</span></span></a>`,
  };
  const RECADO = {
    hoje: { curto: "Duas contas da Clínica Girassol estão sem gasto.", recado: "Duas contas da Clínica Girassol estão sem gasto: uma desde 1 de março, a outra desde o dia 18.", acao: botao("Ver contas", { ir: "alertas" }) },
    "hoje-cheio": { curto: "Três das 6 que sobraram dá para fazer juntas amanhã.", recado: "Das 6 que sobraram, três são revisões de campanha. Dá para fazer juntas amanhã.", acao: botao("Ver as três") },
    tarefas: conversa,
    "tarefas/a-vencer": conversa,
    "tarefas/sem-prazo": conversa,
    "tarefas/com-cliente": conversa,
    tarefa: { curto: "Os canais somam R$ 4 mil, mas a verba é de R$ 5 mil.", recado: "Uma conta não fecha na descrição: a verba total é de R$ 5 mil, mas os canais somam R$ 4 mil." },
    "tarefa-sem-tipo": { curto: "Falta o tipo de atividade para a tarefa avançar.", recado: "O tipo de atividade define o caminho da tarefa. Pela descrição, parece uma campanha." },
    alertas: { curto: "As duas contas são da mesma clínica.", recado: "As duas contas são da Clínica Girassol. Vale conferir primeiro a forma de pagamento, que pode ser a mesma." },
    clientes: { curto: "Três clientes somam 24 das 31 tarefas sem resposta.", recado: "Clínica Girassol, Escola Monte Azul e Ótica Farol somam 24 das 31 tarefas que esperam resposta.", acao: botao("Preparar mensagens", { ir: "cobranca" }) },
    cliente: { curto: "Um assunto espera resposta desde 28 de novembro.", recado: "Fachada da recepção é o assunto parado há mais tempo: espera resposta desde 28 de novembro.", acao: botao("Preparar cobrança", { ir: "cobranca" }) },
    cobranca: recadoCobranca,
    "cobranca-email": recadoCobranca,
    assuntos: ({ selecao }) => (["fachada", "pesquisa"].every((id) => selecao.includes(id))
      ? { curto: "Os dois assuntos mais antigos já entram na mensagem.", recado: "Os dois assuntos mais antigos já entram na mensagem." }
      : { curto: "Os dois assuntos mais antigos ficaram de fora.", recado: "Os dois assuntos mais antigos ficaram de fora: Fachada da recepção e Pesquisa de satisfação.", acao: botao("Incluir os dois", { attr: 'data-incluir data-foco="incluir"' }) }),
    diretoria: { curto: "O cliente com maior gasto está sem verba definida.", recado: "Livraria Capivara tem o maior gasto de março, R$ 18 mil, e está sem verba definida.", acao: botao("Definir verbas") },
  };
  const estadoAgente = `<div><p class="agente-nome">Agente</p><p class="apoio">Ativo, checou às ${F.checou}</p></div>`;
  const pergunta = (onde) => `<form class="pergunte"><label class="oculto" for="pergunta-${onde}">Pergunte ao agente</label><input id="pergunta-${onde}" placeholder="Pergunte ao agente" autocomplete="off"><button aria-label="Enviar pergunta">${icone("cima", "leve")}</button></form>`;

  // ---------- Moldura ----------
  const DESTINOS = [["hoje", "Hoje", "sol"], ["tarefas", "Tarefas", "visto"], ["clientes", "Clientes", "pessoas"], ["alertas", "Alertas", "triangulo"], ["diretoria", "Diretoria", "barras"]];
  const DESTINO_DE = { "hoje-cheio": "hoje", tarefa: "tarefas", "tarefa-sem-tipo": "tarefas", cliente: "clientes", cobranca: "clientes", "cobranca-email": "clientes", assuntos: "clientes" };
  const VOLTAR = { tarefa: ["tarefas", "Tarefas"], "tarefa-sem-tipo": ["tarefas/a-vencer", "Tarefas"], cliente: ["clientes", "Clientes"], cobranca: ["cliente", "Clínica Girassol"], "cobranca-email": ["cliente", "Clínica Girassol"], assuntos: ["cobranca", "Cobrança"] };

  const moldura = (rota, estado) => {
    const ativo = DESTINO_DE[rota] ?? rota.split("/")[0];
    const volta = VOLTAR[rota];
    const linkVolta = volta ? `<a class="voltar" href="#${volta[0]}">${icone("volta", "leve")}${volta[1]}</a>` : "";
    const recado = typeof RECADO[rota] === "function" ? RECADO[rota](estado) : RECADO[rota];
    const abertos = F.alertas.length;
    const destinos = (selo) => DESTINOS.map(([id, nome, ic]) =>
      `<li><a href="#${id}" ${id === ativo ? 'aria-current="page"' : ""}>${icone(ic)}<span>${nome}</span>${id === "alertas" ? `<span class="${selo}">${abertos}<span class="oculto"> abertos</span></span>` : ""}</a></li>`).join("");
    const recadoCheio = `<div class="recado">${recado.recado}</div>${recado.acao ?? ""}`;
    const perfil = (classe, conteudo) => `<button type="button" class="${classe}" popovertarget="perfil" aria-label="Perfil de ${F.eu.nome}">${conteudo}</button>`;
    return `
    <div class="moldura ${volta ? "detalhe" : ""} tela-${rota.split("/")[0]}">
      <nav class="menu vidro" aria-label="Principal" data-atras>
        <a class="casa" href="#hoje" aria-label="Inout, ir para Hoje">${logo()}</a>
        <ul>${destinos("contagem")}</ul>
        ${perfil("eu", `${avatar(F.eu.iniciais)}<span>${F.eu.nome}</span>`)}
      </nav>
      <header class="topo" data-atras>
        <a class="casa so-celular" href="#hoje" aria-label="Inout, ir para Hoje">${logo()}</a>
        <div class="so-celular topo-detalhe">${linkVolta}<div class="tarefa-acoes">${rota.startsWith("tarefa") && volta ? acoesTarefa() : rota === "cliente" ? `<button type="button" class="nova botao contorno" data-inerte aria-label="Nova tarefa">${icone("mais")}</button>${botaoIcone("pontos", "Mais ações")}` : ""}</div></div>
        <button type="button" class="buscar" data-inerte aria-label="Buscar">${icone("lupa")}<span class="so-computador">Buscar</span></button>
        <button type="button" class="nova botao contorno" data-inerte aria-label="Nova tarefa"><span class="so-celular">${icone("mais")}</span><span class="so-computador">Nova tarefa</span></button>
        ${perfil("eu so-celular", avatar(F.eu.iniciais))}
      </header>
      <main class="centro" id="conteudo" data-atras><div class="folha">
        ${linkVolta && !rota.startsWith("tarefa") ? `<div class="so-computador volta-centro">${linkVolta}</div>` : ""}
        ${CORPO[rota](estado)}
      </div></main>
      <aside class="agente vidro" aria-label="Agente" data-atras>
        <div class="agente-cabeca">${simbolo()}${estadoAgente}</div>
        <div class="agente-meio">${recadoCheio}</div>
        ${pergunta("lado")}
      </aside>
      <div class="veu" data-agente="fechar" hidden></div>
      <section class="doca" aria-label="Agente e navegação">
        <button type="button" class="doca-recado" data-agente="abrir" aria-haspopup="dialog">${simbolo()}<span><span class="oculto">Abrir o agente: </span>${recado.curto}</span>${icone("abrir", "leve")}</button>
        <div class="doca-agente" hidden>
          <div class="agente-cabeca">${simbolo()}${estadoAgente}<button type="button" class="so-icone" data-agente="fechar" aria-label="Fechar o agente">${icone("fechar")}</button></div>
          ${recadoCheio}
          ${pergunta("doca")}
        </div>
        <nav class="abas" aria-label="Principal"><ul>${destinos("selo")}</ul></nav>
      </section>
      <div class="perfil" id="perfil" popover>
        <button type="button" data-tema-trocar>Trocar tema</button>
        <button type="button" data-inerte>Tipos de atividade</button>
        <button type="button" data-inerte>Sair</button>
        <hr>
        <a href="#">Lista das 12 telas</a>
        <a href="#fundamentos">Fundamentos</a>
      </div>
    </div>`;
  };

  // ---------- Fundamentos ----------
  // Os valores saem das variáveis do estilo.css, para esta página nunca dizer outra coisa.
  const CORES = [
    ["--fundo", "Fundo da página"], ["--mancha-lilas", "Mancha lilás, no centro"], ["--mancha-ciano", "Mancha ciano, no centro"],
    ["--solida", "Superfície sólida"], ["--titulo", "Título"], ["--texto", "Texto"], ["--apoio", "Texto de apoio"],
    ["--principal", "Botão principal"], ["--principal-texto", "Texto do botão principal"],
    ["--segundo", "Botão secundário"], ["--segundo-texto", "Texto do botão secundário"], ["--segundo-agente", "Botão secundário no agente"],
    ["--desligado", "Botão desabilitado"], ["--destaque", "Destaque"], ["--barra-etapa", "Barra de etapa"], ["--barra-vazia", "Barra de etapa vazia"],
    ["--ligacao", "Link"], ["--marcador", "Marcador do item ativo e selo de Alertas"], ["--ativo", "Fundo do item ativo"], ["--divisor", "Divisor"],
    ["--avatar", "Avatar"], ["--campo", "Campo de texto"], ["--passado", "Dia que já passou"], ["--neutra", "Barra neutra"], ["--foco", "Foco do teclado"], ["--erro", "Erro de formulário e de sistema"], ["--atencao", "Atenção"],
  ];
  const fundamentos = () => {
    const css = getComputedStyle(document.documentElement);
    const valor = (nome) => css.getPropertyValue(nome).trim().replace(/\s+/g, " ");
    const par = (nome) => valor(nome).match(/^light-dark\((.+?), ?(#.+|rgb.+)\)$/)?.slice(1) ?? [valor(nome), valor(nome)];
    const dupla = (conteudo) => `<div class="dupla"><div class="amostra" data-tema="claro">${conteudo}</div><div class="amostra" data-tema="escuro">${conteudo}</div></div>`;
    const modelo = (canal, tom, nome) => `<section class="modelo"><h3>${nome} <span class="proposta">Proposta</span></h3>${corpoMensagem(canal, mensagem(canal, tom, ["saude", "videos", "folheto"]))}</section>`;
    return `<main class="papel" id="conteudo">
      <p><a href="#">Lista das 12 telas</a></p>
      <h1 tabindex="-1">Fundamentos</h1>
      <p class="sub">O que a issue #160 não traz por escrito, medido nos quadros aprovados.</p>
      <p><button type="button" class="botao segundo" data-tema-trocar>Trocar tema</button></p>

      <h2>Cores</h2>
      <div class="rola" tabindex="0" role="region" aria-label="Tabela de cores"><table class="valores"><thead><tr><th scope="col">Papel</th><th scope="col">Claro</th><th scope="col">Escuro</th></tr></thead><tbody>
        ${CORES.map(([nome, papel]) => { const [c, e] = par(nome); return `<tr><th scope="row">${papel}<code>${nome}</code></th><td><i style="background:${c}"></i>${c}</td><td><i style="background:${e}"></i>${e}</td></tr>`; }).join("")}
      </tbody></table></div>
      <p>O contorno de “Nova tarefa” usa a cor do botão principal. As iniciais do avatar são escuras nos dois temas.</p>

      <h2>Símbolo do agente e degradê</h2>
      <div class="marcas">${simbolo(108)}${simbolo(36)}<div class="degrade" aria-hidden="true"></div></div>
      <p>Quadrado de 36 px com raio 9. Degradê linear de duas cores, da esquerda para a direita: #b479ff a #45ffff. Dentro, dois ângulos opostos em #101426, cada um com 7,8 x 16,2 px. O da esquerda é o polígono (7,8 18), (12,6 9,9), (15,6 9,9), (11,3 18), (15,6 26,1), (12,6 26,1), com as duas quinas de fora levemente arredondadas; o da direita é o espelho. Aparece uma vez por tela.</p>
      <p><strong>Provisório:</strong> o uso deste desenho como logo Sintaxe espera a confirmação do dono.</p>
      <h3>Logo Inout</h3>
      ${dupla(logo())}
      <p>Quadrado de 20 px com raio 5 e duas barras: a esquerda cheia, a direita só com contorno.</p>

      <h2>Letra</h2>
      <p class="exemplo-titulo">Nada vence hoje</p>
      <p>Títulos e rótulos fortes pedem a Noir Pro. Ela espera a confirmação da licença; até lá, vale a Montserrat 800. O corpo é Montserrat 400.</p>
      <ul><li>Título da tela: 44 px no computador, 28 px no celular. Tarefa aberta: 28 px.</li><li>Subtítulo: 18 px e 16 px.</li><li>Título de seção: 18 px no computador e 16 px no celular, sempre fora do cartão. Descrição da tarefa: 16 px com 25 de entrelinha. Nome da linha e botão: 16 px. Apoio e menu: 14 px. Aba da doca: 11 px.</li><li>Item e aba ativos mudam de cor e de fundo, nunca de peso.</li></ul>

      <h2>Sombra</h2>
      ${dupla([1, 2, 3].map((n) => `<div class="sombra" style="box-shadow:var(--sombra-${n}),var(--fio)">Nível ${n}</div>`).join(""))}
      <ul><li>Nível 1, cartão comum: some em cerca de 30 px.</li><li>Nível 2, o cartão em destaque: um só por tela, some em cerca de 45 px.</li><li>Nível 3, doca, agente aberto e barra solta no celular. O valor é uma proposta: os quadros não deram a medida dele.</li></ul>
      <dl class="codigos">${[1, 2, 3].map((n) => `<dt>Nível ${n}</dt><dd><code>${valor(`--sombra-${n}`)}</code></dd>`).join("")}</dl>

      <h2>Ícones das 8 etapas</h2>
      ${dupla(`<ul class="etapas">${ETAPAS.map((nome, i) => `<li>${etapa(i)}${etapa(i, true)}<span>${nome}</span></li>`).join("")}</ul>`)}
      <p>Círculo de traço 2 com a fatia proporcional à etapa: Briefing 1/8, A fazer 2/8, Fazendo 3/8, Aprovação interna 4/8, Aprovação cliente 5/8, Aguardando cliente 6/8. Cinza por padrão; colorido só na etapa em andamento em destaque.</p>
      <h3>Outros ícones de linha</h3>
      <ul class="etapas soltas"><li>${icone("pausa")}<span>Conta sem gasto</span></li><li>${icone("relogio")}<span>Esperando resposta</span></li><li>${icone("visto")}<span>Resolvido</span></li></ul>

      <h2>Vidro e fundo</h2>
      <ul>
        <li>Fundo: duas elipses do roxo #b479ff e do ciano #45ffff, da opacidade da tabela até zero, em linha reta. Em 1440 x 900, a lilás tem centro em (354, 782) e raios de 710 e 525 px; a ciano, centro em (1140, 486) e raios de 832 e 627 px. As posições são em porcentagem da janela.</li>
        <li>Cartão, quase opaco no escuro: <code>${valor("--vidro")}</code></li><li>Menu e agente, de cima para baixo: <code>${valor("--vidro-painel")}</code></li>
        <li>Desfoque de 28 px e saturação de 1,5, só na caixa de fora, nunca uma dentro da outra.</li>
        <li>Borda de cima clara, sem contorno em volta. Raio 16; na doca, 24.</li>
        <li>Sem suporte ao efeito, com transparência reduzida ou com mais contraste, a caixa fica sólida.</li>
      </ul>

      <h2>Medidas</h2>
      <h3>Computador, 1440 x 900</h3>
      <ul>
        <li>Margem 60, menu 256, intervalo 64, centro 680, intervalo 64, agente 256, margem 60. Menu e agente de y 88 a 816.</li>
        <li>Até 1280 px, margem e intervalo encolhem para 20 e 24; as caixas não mudam de largura.</li>
        <li>Título centrado em y 114, subtítulo em y 165 e o primeiro cartão em y 218. “Voltar” em y 44; a Tarefa aberta não tem, porque tem o X.</li>
        <li>Título de seção: 39 px abaixo do cartão de cima e 15 acima do próprio cartão; em Tarefas, 27 e 11. O link “Ver os N” fica na mesma linha.</li>
        <li>Linha de lista: 88 px em Hoje, Página do cliente, Diretoria e alerta fechado; 68 px em Tarefas, Clientes e Cobrança; 52 px em Assuntos. O divisor vai de borda a borda.</li>
        <li>Rodapé de 88 px (68 em Tarefas), que termina sempre em y 816, 24 px abaixo do último cartão.</li>
        <li>Menu: logo centrado em y 128, primeiro item de 168 a 212 e os demais a cada 48. Cartão da semana e cartões de barra: 144 px.</li>
        <li>Tarefa aberta: respiro lateral de 32 px, linha de ações centrada em y 122, título em y 179, cartão da etapa de y 220 a 371 e os quatro campos em x 412, 574, 752 e 848.</li>
        <li>Seletor em pílula de 40 px. Caixa de marcar de 20 px com raio 4 e contorno de 1,5. Barras de proporção de 28 px com raio 4.</li>
      </ul>
      <h3>Doca, 390 x 844</h3>
      <ul>
        <li>De x 12 a 378 e de y 690 a 821, raio 24, sombra nível 3.</li>
        <li>Recado de 70 px de altura, divisor e cinco abas com rótulo de 11 px. A aba ativa tem fundo, raio 12 e um traço de 20 x 3 no topo.</li>
        <li>O selo de Alertas usa a cor do marcador, com número escuro. O conteúdo some num degradê antes de chegar nela. Em Assuntos, uma barra solta fica 12 px acima.</li>
      </ul>
      <h3>Agente aberto</h3>
      <ul>
        <li>A doca cresce para cima, e a altura segue o texto: com 3 linhas e botão, o topo fica perto de y 473.</li>
        <li>Cabeçalho com símbolo, estado e fechar; recado inteiro; um botão, se houver; campo de 48 px. Fundo sólido.</li>
        <li>Véu sobre o resto: #101426 a 9% no claro, #090b18 a 55% no escuro. Esc fecha e devolve o foco.</li>
      </ul>

      <h2>Textos de cobrança</h2>
      <p>Quatro modelos fixos, sem IA. São uma proposta: a redação final se decide aqui ou na issue #181.</p>
      <div class="modelos">${modelo("whatsapp", "normal", "WhatsApp, tom normal")}${modelo("whatsapp", "formal", "WhatsApp, tom formal")}${modelo("email", "normal", "E-mail, tom normal")}${modelo("email", "formal", "E-mail, tom formal")}</div>

      <h2>Onde o desenho e a issue #160 divergem</h2>
      <p>Na regra e na acessibilidade vale a #160; na aparência, os quadros.</p>
      <ul>
        <li><strong>Seguiu a #160:</strong> seletor com 44 px de altura no celular, e não 40, pelo alvo de toque; “Histórico” em vez de “Comentários e histórico”, porque o Inout não guarda comentários; e “paradas há mais de 6 meses” em vez de 9, porque a regra é de 180 dias.</li>
        <li><strong>Seguiu os quadros:</strong> peso 800 nos títulos (a #160 diz 600), raio 24 na doca (diz 22), cartões quase opacos no escuro (a #160 dá um vidro só), divisor #e3e4ea e #313656 (diz #E1E1E6 e #2A3160) e “Ver todas” no dia cheio (diz “Ver as N”).</li>
        <li><strong>A decidir:</strong> os recados em Hoje em dia cheio, Tarefa aberta e Tarefa sem tipo leem o texto das tarefas, o que a #160 deixa fora de escopo; e “Ampliar” a conversa, que a #160 pede, não está nos quadros.</li>
      </ul>
    </main>`;
  };

  const ROTAS = {
    hoje: "Hoje", "hoje-cheio": "Hoje em dia cheio", tarefas: "Tarefas", "tarefas/a-vencer": "Tarefas a vencer", "tarefas/sem-prazo": "Tarefas sem prazo", "tarefas/com-cliente": "Tarefas com o cliente",
    tarefa: "Tarefa aberta", "tarefa-sem-tipo": "Tarefa sem tipo de atividade", alertas: "Alertas", clientes: "Clientes", cliente: "Clínica Girassol",
    cobranca: "Cobrança por WhatsApp", "cobranca-email": "Cobrança por e-mail", assuntos: "Assuntos parados", diretoria: "Diretoria", fundamentos: "Fundamentos",
  };
  // Valor em reais nunca quebra no meio.
  const juntarReais = (html) => html.replace(/R\$ ([\d,]+)(?: mil)?/g, (valor) => valor.replaceAll(" ", "&nbsp;"));
  const desenhar = (rota, estado) => juntarReais(rota === "fundamentos" ? fundamentos() : moldura(rota, estado));
  return { ROTAS, desenhar };
})();
