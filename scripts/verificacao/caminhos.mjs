// The paths that must never break, walked before each commit by the skill .claude/skills/verify/SKILL.md. To swap one,
// change the entry here and the line with the same number in the skill: test/verify-antes-do-commit.test.ts compares them.
//
// `walk` receives (percorrer.mjs):
//   open(person, address = "/", options)  a Playwright page already on that address, signed in as "admin" or "membro"
//                                         (null: nobody). `options` are the ones of browser.newContext, such as viewport
//   reload(page)                          reloads and waits: what shows up next came from the server
//   until(what, condition)                waits until the condition holds, or breaks the path saying what did not happen
// Click for real and check the result after reloading. Every click and wait has a time limit and breaks the path by itself.

/** The steps the open task offers after Briefing, by the name on the button. */
const STEPS_AFTER_BRIEFING = [
  "Avançar para A fazer",
  "Avançar para Fazendo",
  "Avançar para Aprovação interna",
  "Avançar para Aprovação cliente",
  "Avançar para Aguardando cliente",
  "Concluir tarefa",
];

/** The notice of a change the server accepted: it shows on the screen and in the region read aloud. */
const notice = (page, text) => page.getByText(text).first().waitFor();
const panelOf = (page, code) => page.getByRole("region", { name: `Detalhe da tarefa ${code}:` });
/** The open task has nothing on its way to the server and nothing refused. */
const saved = (panel) => panel.locator(".inout-save-state").getByText("Salvo", { exact: true }).waitFor();
const codeIn = (text) => /IN-\d+/.exec(text)[0];

export const PATHS = [
  {
    name: "Entrar e ver Hoje e Tarefas, como administrador e como membro",
    async walk({ open, reload, until }) {
      const stranger = await open(null);
      await until("sem sessão, o endereço leva ao login", () => new URL(stranger.url()).pathname === "/login");

      const ownOnly = "Aqui aparecem só as suas tarefas.";
      const look = async (person) => {
        const page = await open(person);
        const today = async () => {
          // The phrase of the day follows the data: none, one to three, or a full day
          await page.getByRole("heading", { level: 1, name: /^(Nada vence hoje|(Um|Dois|Três) prazos? hoje|Hoje está cheio)$/ }).waitFor();
          await until(`Hoje diz de quem são as tarefas de ${person}`, async () => (await page.getByText(ownOnly, { exact: true }).count()) === (person === "admin" ? 0 : 1));
        };
        const tasks = async () => {
          await page.getByRole("heading", { level: 1, name: "Tarefas", exact: true }).waitFor();
          // The groups show a member only their own tasks: none in the seed, or the one path 2 creates meanwhile
          const row = page.locator("[data-task-row-id]").first();
          if (person === "admin") await row.waitFor();
          else await row.or(page.getByRole("heading", { name: "Nenhuma tarefa está com você" })).waitFor();
          await until(`Tarefas diz de quem são as tarefas de ${person}`, async () => (await page.getByText(ownOnly, { exact: true }).count()) === (person === "admin" ? 0 : 1));
        };
        const menu = page.getByRole("navigation", { name: "Principal" });
        await today();
        // The view changes before its address does, and reloading opens whatever the address says
        await menu.getByRole("button", { name: "Tarefas", exact: true }).click();
        await tasks();
        await page.waitForURL("/?visao=tarefas");
        await reload(page);
        await tasks();
        await menu.getByRole("button", { name: "Hoje", exact: true }).click();
        await today();
        await page.waitForURL("/?visao=hoje");
        await reload(page);
        await today();
        // Only the administrator is offered the settings
        await menu.getByRole("button", { name: /^Perfil de / }).click();
        await page.getByRole("menuitem", { name: "Sair" }).waitFor();
        const settings = page.getByRole("menuitem", { name: "Tipos de atividade" });
        await until(`o menu de administração é o de ${person}`, async () => (await settings.count()) === (person === "admin" ? 1 : 0));
      };
      await Promise.all([look("admin"), look("membro")]);
    },
  },
  {
    name: "Criar uma tarefa e concluí-la",
    async walk({ open, reload, until }) {
      // Only the list by stage has the checkbox and the completed tasks
      const page = await open("membro", "/?visao=tarefas&grupo=etapa");
      const title = `Tarefa da verify ${Date.now()}`;
      const row = page.locator("[data-task-row-id]").filter({ hasText: title });

      await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Nova tarefa" });
      await form.getByRole("textbox", { name: "Nova tarefa" }).fill(title);
      await form.getByRole("combobox", { name: "Cliente", exact: true }).click();
      await page.getByRole("option").first().click();
      await form.getByRole("button", { name: "Adicionar", exact: true }).click();
      await form.waitFor({ state: "hidden" });
      await row.waitFor();
      await reload(page);
      const code = codeIn(await row.innerText());

      // First step on the list's checkbox, the others on the open task, which needs a type to leave Briefing
      await row.getByRole("checkbox").click();
      await notice(page, `${code} → Briefing`);
      await page.goto(`/?visao=tarefas&grupo=etapa&tarefa=${code}`, { waitUntil: "networkidle" });
      const panel = panelOf(page, code);
      await panel.getByRole("button", { name: /^Tipo de atividade/ }).click();
      await page.getByRole("option", { name: "Design", exact: true }).click();
      await saved(panel);
      for (const step of STEPS_AFTER_BRIEFING) await panel.getByRole("button", { name: step, exact: true }).click();
      await panel.getByText("etapa 8 de 8").waitFor();

      await reload(page);
      await panel.getByText("etapa 8 de 8").waitFor();
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: /^Concluído Concluído \d+$/ }).click();
      await until("a tarefa aparece marcada em Concluído", () => row.getByRole("checkbox").isChecked());
    },
  },
  {
    name: "Abrir uma tarefa, editar, salvar, recarregar e ver o valor gravado",
    async walk({ open, reload, until }) {
      const page = await open("admin", "/?visao=tarefas");
      const row = page.locator("[data-task-row-id]");
      await row.first().getByRole("button").click();
      await page.waitForURL(/tarefa=IN-\d+/);
      const code = codeIn(page.url());
      const panel = panelOf(page, code);
      const title = panel.getByRole("textbox", { name: "Título" });
      const description = panel.getByRole("textbox", { name: /^Descrição/ });
      const newTitle = `Título da verify ${Date.now()}`;
      const newDescription = `Descrição da verify\n${Date.now()}`;

      // Each field saves when the person leaves it: there is nothing to press
      await title.fill(newTitle);
      await title.blur();
      await saved(panel);
      if (!(await description.isVisible())) {
        await panel.getByRole("button", { name: "Adicionar campo" }).click();
        await page.getByRole("menuitem", { name: "Descrição" }).click();
      }
      await description.fill(newDescription);
      await description.blur();
      await saved(panel);

      await reload(page);
      await until("o título gravado volta na tarefa", async () => (await title.inputValue()) === newTitle);
      await until("a descrição gravada volta na tarefa", async () => (await description.inputValue()) === newDescription);
      // The open task stands in the place of the list: closing it brings the list back, with the new title
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      await row.filter({ hasText: newTitle }).waitFor();
    },
  },
];
