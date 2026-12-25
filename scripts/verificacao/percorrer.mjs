// Walks the paths of caminhos.mjs, and the screen the change touched (tela.mjs, when there is one), in a real browser.
// It runs inside the browser container of docs/agents/verificacao.md, started by antes-do-commit.sh.
//
// A path breaks when a step does not happen, a value is not there after reloading, the page or its console reports an
// error, the server answers 5xx or the page asks for something outside the local app. Fix the app, never these rules.
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { PATHS } from "./caminhos.mjs";

const BASE = "http://127.0.0.1:53100";
const STEP_LIMIT = 10_000;
const PATH_LIMIT = 60_000;
// The cookies of the test sign-in. Never print this object nor a value of it.
const sessions = JSON.parse(readFileSync("/sessao/sessoes.json", "utf8"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const firstLines = (error) => String(error?.message ?? error).trim().split("\n").slice(0, 12).join("\n    ");
const stepOf = (error) => [...String(error?.stack).matchAll(/(?:caminhos|tela)\.mjs:\d+/g)].map(([line]) => line).join(", ");

const browser = await chromium.launch();

async function check(walk, file) {
  const problems = [];
  const pages = [];
  let clicks = 0;
  let loads = 0;

  async function open(person, address = "/", options = {}) {
    const context = await browser.newContext({
      baseURL: BASE, viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", locale: "pt-BR", timezoneId: "America/Sao_Paulo", ...options,
    });
    // Playwright's own message may quote the cookie: swap it for a fixed one
    if (person) await context.addCookies([sessions[person]]).catch(() => { throw new Error(`sessão de ${person} recusada pelo navegador`); });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(`${BASE}/`) && !url.startsWith(`${BASE}/api/auth/`)) return route.continue();
      problems.push(`pedido fora do app: ${url}`);
      return route.abort();
    });
    await context.exposeBinding("countVerifyClick", () => { clicks += 1; });
    await context.addInitScript(() => addEventListener("click", (event) => { if (event.isTrusted) window.countVerifyClick(); }, true));
    const page = await context.newPage();
    pages.push(page);
    page.setDefaultTimeout(STEP_LIMIT);
    page.on("load", () => { loads += 1; });
    page.on("pageerror", (error) => problems.push(`erro na página: ${firstLines(error)}`));
    page.on("console", (message) => { if (message.type() === "error") problems.push(`erro no console: ${message.text()}`); });
    page.on("response", (response) => { if (response.status() >= 500) problems.push(`HTTP ${response.status()}: ${response.url()}`); });
    await page.goto(address, { waitUntil: "networkidle" });
    return page;
  }

  const reload = (page) => page.reload({ waitUntil: "networkidle" });

  async function until(what, condition) {
    const limit = Date.now() + STEP_LIMIT;
    let reason = "";
    while (Date.now() < limit) {
      try {
        if (await condition()) return;
        reason = "";
      } catch (error) {
        reason = `\n    ${firstLines(error)}`;
      }
      await sleep(100);
    }
    throw new Error(`não aconteceu: ${what}${reason}`);
  }

  try {
    await Promise.race([
      walk({ open, reload, until }),
      sleep(PATH_LIMIT).then(() => { throw new Error(`passou de ${PATH_LIMIT / 1000} s`); }),
    ]);
    // A photo proves nothing: without a click and a second load, this was only a look at the screen
    if (clicks === 0) problems.push("nenhum clique de verdade");
    if (loads <= pages.length) problems.push("nada foi conferido depois de recarregar");
  } catch (error) {
    problems.push(`${stepOf(error)}: ${firstLines(error)}`);
  }
  for (const [index, page] of pages.entries()) {
    await page.screenshot({ path: `/out/${file}-${index + 1}.png` }).catch(() => problems.push("sem foto: a página não respondeu"));
    await page.context().close();
  }
  return problems;
}

const summary = [];
async function report(label, { name, walk }) {
  const start = Date.now();
  const problems = await check(walk, label.replace(" ", "-"));
  const seconds = ((Date.now() - start) / 1000).toFixed(1);
  return () => {
    summary.push(`${label} ${problems.length ? "QUEBRADO" : "ok"}`);
    console.log([`${summary.at(-1)} (${seconds} s): ${name}`, ...problems.map((problem) => `  - ${problem}`)].join("\n"));
  };
}

// The paths do not depend on each other and walk side by side; the touched screen goes alone, over whatever they left
for (const print of await Promise.all(PATHS.map((path, index) => report(`caminho ${index + 1}`, path)))) print();
if (existsSync("tela.mjs")) {
  // Loaded inside the path: a script that does not load breaks like any other step, and the paths keep their answers
  const walk = async (tools) => (await import("./tela.mjs")).default(tools);
  (await report("tela tocada", { name: "a tela que a mudança tocou", walk }))();
}
await browser.close();
console.log(`RESUMO=${summary.join(", ")}`);
process.exit(summary.some((line) => line.endsWith("QUEBRADO")) ? 1 : 0);
