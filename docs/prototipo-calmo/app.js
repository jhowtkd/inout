// Rotas por hash, tema, agente e os poucos controles que funcionam de verdade.
(() => {
  const { desenhar, ROTAS } = window.TELAS;
  const app = document.getElementById("app");
  const lista = document.getElementById("lista");
  const aviso = document.getElementById("aviso");
  const largo = matchMedia("(min-width: 1280px)");
  const estado = {
    rota: "",
    agente: new URLSearchParams(location.search).get("agente") === "aberto",
    selecao: ["saude", "videos", "folheto"],
    ordem: "mais",
    tom: "normal",
    lerTudo: false,
  };

  const trocarParametro = (nome, valor) => {
    const url = new URL(location.href);
    if (valor) url.searchParams.set(nome, valor);
    else url.searchParams.delete(nome);
    try { history.replaceState(null, "", url); } catch { /* file:// em alguns navegadores não deixa trocar a URL */ }
  };

  const escuroAgora = () =>
    document.documentElement.dataset.tema === "escuro" ||
    (!document.documentElement.dataset.tema && matchMedia("(prefers-color-scheme: dark)").matches);

  let relogio;
  const avisar = (texto) => {
    clearTimeout(relogio);
    aviso.textContent = texto;
    relogio = setTimeout(() => { aviso.textContent = ""; }, 4000);
  };

  // Com o agente aberto no celular, o resto da página sai do teclado e do leitor de tela.
  const aplicarAgente = () => {
    const doca = app.querySelector(".doca");
    if (!doca) return;
    const aberto = estado.agente && !largo.matches;
    doca.classList.toggle("aberta", aberto);
    doca.querySelector(".doca-recado").hidden = aberto;
    doca.querySelector(".doca-agente").hidden = !aberto;
    app.querySelector(".veu").hidden = !aberto;
    for (const parte of app.querySelectorAll("[data-atras]")) parte.inert = aberto;
    if (aberto) { doca.setAttribute("role", "dialog"); doca.setAttribute("aria-modal", "true"); }
    else { doca.removeAttribute("role"); doca.removeAttribute("aria-modal"); }
  };

  const abrirAgente = (aberto) => {
    estado.agente = aberto;
    trocarParametro("agente", aberto && "aberto");
    aplicarAgente();
    // O véu também fecha o agente, mas só o botão recebe foco.
    app.querySelector(aberto ? "button[data-agente=fechar]" : "button[data-agente=abrir]")?.focus();
  };

  // Redesenha no lugar, sem perder a rolagem nem o foco (que volta pelo data-foco).
  const redesenhar = () => {
    const foco = document.activeElement?.closest?.("[data-foco]")?.dataset.foco;
    const tabela = app.querySelector(".tabela")?.scrollTop ?? 0;
    const centro = app.querySelector(".centro")?.scrollTop ?? 0;
    app.innerHTML = desenhar(estado.rota, estado);
    aplicarAgente();
    if (app.querySelector(".tabela")) app.querySelector(".tabela").scrollTop = tabela;
    if (app.querySelector(".centro")) app.querySelector(".centro").scrollTop = centro;
    if (foco) [...app.querySelectorAll(`[data-foco="${foco}"]`)].find((e) => e.offsetParent)?.focus({ preventScroll: true });
  };

  // As rotas só têm letra, hífen e barra; endereço quebrado ou desconhecido cai na lista de telas.
  const navegar = (inicial) => {
    const pedida = location.hash.slice(1);
    estado.rota = Object.hasOwn(ROTAS, pedida) ? pedida : "";
    if (!inicial && estado.agente) { estado.agente = false; trocarParametro("agente"); }
    lista.hidden = Boolean(estado.rota);
    app.innerHTML = estado.rota ? desenhar(estado.rota, estado) : "";
    document.title = `${ROTAS[estado.rota] ?? "Protótipo do redesenho calmo"} · Inout`;
    aplicarAgente();
    scrollTo(0, 0);
    if (inicial) return;
    (estado.rota ? app.querySelector("h1") : lista).focus({ preventScroll: true });
  };

  document.addEventListener("click", (evento) => {
    const alvo = evento.target.closest("a, button, .veu");
    if (!alvo) return;
    const { dataset } = alvo;
    if ("pular" in dataset) {
      evento.preventDefault();
      (app.querySelector("h1") ?? lista).focus();
    } else if ("temaTrocar" in dataset) {
      const novo = escuroAgora() ? "claro" : "escuro";
      document.documentElement.dataset.tema = novo;
      trocarParametro("tema", novo);
    } else if (dataset.agente) {
      abrirAgente(dataset.agente === "abrir");
    } else if (dataset.ordem) {
      estado.ordem = dataset.ordem;
      redesenhar();
    } else if ("ler" in dataset) {
      estado.lerTudo = !estado.lerTudo;
      redesenhar();
    } else if ("tom" in dataset) {
      estado.tom = estado.tom === "normal" ? "formal" : "normal";
      redesenhar();
      avisar(estado.tom === "formal" ? "Mensagem mais formal." : "Mensagem no tom normal.");
    } else if ("incluir" in dataset) {
      estado.selecao = [...new Set([...estado.selecao, "fachada", "pesquisa"])];
      redesenhar();
      avisar("Dois assuntos incluídos na mensagem.");
    } else if ("inerte" in dataset) {
      avisar(`“${alvo.getAttribute("aria-label") ?? alvo.textContent.trim()}” não funciona no protótipo.`);
    }
  });

  document.addEventListener("change", (evento) => {
    const { dataset, checked, value } = evento.target;
    if (dataset.assunto) {
      estado.selecao = checked ? [...estado.selecao, dataset.assunto] : estado.selecao.filter((id) => id !== dataset.assunto);
      redesenhar();
    } else if ("tipo" in dataset) {
      app.querySelector("[data-avancar]").disabled = !value;
      app.querySelector("[data-falta]").textContent = value ? "Tudo certo para avançar." : "Escolha o tipo de atividade para avançar.";
    }
  });

  document.addEventListener("submit", (evento) => {
    evento.preventDefault();
    avisar("O agente não responde no protótipo.");
  });

  document.addEventListener("keydown", (evento) => {
    if (!estado.agente || largo.matches) return;
    if (evento.key === "Escape") return abrirAgente(false);
    if (evento.key !== "Tab") return;
    // O foco dá a volta dentro do agente aberto.
    const itens = [...app.querySelectorAll(".doca a, .doca button, .doca input")].filter((e) => e.offsetParent);
    const ponta = evento.shiftKey ? itens[0] : itens.at(-1);
    if (document.activeElement === ponta) {
      evento.preventDefault();
      (evento.shiftKey ? itens.at(-1) : itens[0]).focus();
    }
  });

  largo.addEventListener("change", aplicarAgente);
  addEventListener("hashchange", () => navegar(false));
  navegar(true);
})();
