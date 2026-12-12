import { describe, expect, it } from "vitest";
import {
  CLICKUP_COLUMNS,
  cleanText,
  frontName,
  mapPriority,
  mapStatus,
  nameKey,
  parseAttachments,
  parseBracketList,
  parseChecklists,
  parseComments,
  parseFolderPath,
  parseMillis,
  renderDescription,
} from "@/import/clickup/fields";

// Every name, address and link below is invented.

describe("the ClickUp header", () => {
  it("has the 34 columns of the export, in order", () => {
    expect(CLICKUP_COLUMNS).toHaveLength(34);
    expect(CLICKUP_COLUMNS.slice(0, 6)).toEqual(["Task ID", "Task Link", "Task Type", "Task Name", "Task Content", "Status"]);
    expect(CLICKUP_COLUMNS[19]).toBe("Folder Name/Path");
    expect(CLICKUP_COLUMNS.at(-1)).toBe("Other Locations");
    expect(new Set(CLICKUP_COLUMNS).size).toBe(CLICKUP_COLUMNS.length);
  });
});

describe("status map", () => {
  // The mandatory map, one line per ClickUp status
  it.each([
    ["concluído", "done"],
    ["✅ concluído", "done"],
    ["done", "done"],
    ["complete", "done"],
    ["não iniciado", "not_started"],
    ["backlog", "not_started"],
    ["planejamentos", "not_started"],
    ["briefing", "briefing"],
    ["a fazer", "todo"],
    ["fazendo", "in_progress"],
    ["in progress", "in_progress"],
    ["revisão", "internal_review"],
    ["aprovação cliente", "client_review"],
    ["aguardando cliente", "awaiting_client"],
  ])("maps %j to %s", (clickup, hub) => {
    expect(mapStatus(clickup)).toEqual({ status: hub, known: true });
  });

  it("covers all eight statuses of the Hub", () => {
    const reached = new Set(
      ["concluído", "backlog", "briefing", "a fazer", "fazendo", "revisão", "aprovação cliente", "aguardando cliente"].map(
        (status) => mapStatus(status).status,
      ),
    );
    expect([...reached].sort()).toEqual(
      ["awaiting_client", "briefing", "client_review", "done", "in_progress", "internal_review", "not_started", "todo"].sort(),
    );
  });

  it("ignores letter case, outer and doubled spaces, and the way an accent is encoded", () => {
    expect(mapStatus("  Concluído ")).toEqual({ status: "done", known: true });
    expect(mapStatus("APROVAÇÃO   CLIENTE")).toEqual({ status: "client_review", known: true });
    expect(mapStatus("concluído")).toEqual({ status: "done", known: true });
    expect(mapStatus("✅ concluído")).toEqual({ status: "done", known: true });
  });

  it("sends any other status to todo and says it was not known", () => {
    for (const unknown of ["aprovado pelo jurídico", "", "   ", "revisao", "constructor", "__proto__", "toString"]) {
      expect(mapStatus(unknown), unknown).toEqual({ status: "todo", known: false });
    }
  });
});

describe("priority map", () => {
  it.each([
    ["1", "urgent"],
    ["2", "high"],
    ["3", "normal"],
    ["4", "low"],
    ["null", "normal"],
    ["", "normal"],
    [" 2 ", "high"],
  ])("maps %j to %s", (clickup, hub) => {
    expect(mapPriority(clickup)).toEqual({ priority: hub, known: true });
  });

  it("sends any other value to normal and says it was not known", () => {
    for (const unknown of ["5", "0", "urgente", "-1", "1.5", "toString"]) {
      expect(mapPriority(unknown), unknown).toEqual({ priority: "normal", known: false });
    }
  });
});

describe("names", () => {
  it("compares without case, accents, outer or doubled spaces", () => {
    const same = ["ALFA ", "alfa", " Alfa", "ÁLFA", "álfa"];
    expect(new Set(same.map(nameKey)).size).toBe(1);
    expect(nameKey("Cliente   Alfa")).toBe(nameKey("cliente alfa"));
    expect(nameKey("Pós-graduação")).toBe("pos-graduacao");
  });

  it("keeps different names apart", () => {
    expect(nameKey("Cliente Alfa")).not.toBe(nameKey("Cliente Beta"));
    expect(nameKey("ClienteAlfa")).not.toBe(nameKey("Cliente Alfa"));
  });

  it("removes NUL from text but ignores invisible marks only when comparing", () => {
    expect(cleanText("a\u0000b​c﻿d")).toBe("ab​c﻿d");
    expect(nameKey("ab​c﻿d")).toBe("abcd");
  });
});

describe("lists in brackets", () => {
  it("reads names separated by commas", () => {
    expect(parseBracketList("[Pessoa Um, Pessoa Dois]")).toEqual(["Pessoa Um", "Pessoa Dois"]);
    expect(parseBracketList("[Pessoa Um,Pessoa Dois ,  Pessoa Três]")).toEqual(["Pessoa Um", "Pessoa Dois", "Pessoa Três"]);
  });

  it.each(["[]", "", "  ", "null", "[ ]", "[,]"])("reads %j as nobody", (raw) => {
    expect(parseBracketList(raw)).toEqual([]);
  });

  it("keeps a single name, drops repeats and tolerates quotes or missing brackets", () => {
    expect(parseBracketList("[Pessoa Um]")).toEqual(["Pessoa Um"]);
    expect(parseBracketList("[Pessoa Um, Pessoa Um]")).toEqual(["Pessoa Um"]);
    expect(parseBracketList('["Pessoa Um", "Pessoa Dois"]')).toEqual(["Pessoa Um", "Pessoa Dois"]);
    expect(parseBracketList("Pessoa Um, Pessoa Dois")).toEqual(["Pessoa Um", "Pessoa Dois"]);
  });

  it("reads tags the same way", () => {
    expect(parseBracketList("[social,mensal]")).toEqual(["social", "mensal"]);
  });
});

describe("folder path and front", () => {
  it("reads the path and trims each name", () => {
    expect(parseFolderPath('["Cliente Alfa"]')).toEqual(["Cliente Alfa"]);
    expect(parseFolderPath('["Cliente Beta","Campanhas"]')).toEqual(["Cliente Beta", "Campanhas"]);
    expect(parseFolderPath('["ALFA "]')).toEqual(["ALFA"]);
  });

  it("reads nothing as an empty path and damaged text as unreadable", () => {
    expect(parseFolderPath("")).toEqual([]);
    expect(parseFolderPath("[]")).toEqual([]);
    expect(parseFolderPath("null")).toEqual([]);
    for (const damaged of ["[Cliente", '{"a":1}', '[1, 2]', '"Cliente"', "Cliente Alfa"]) {
      expect(parseFolderPath(damaged), damaged).toBeNull();
    }
  });

  it("names the front after the list, behind the subfolder when there is one", () => {
    expect(frontName(["Cliente Alfa"], "Redes Sociais")).toBe("Redes Sociais");
    expect(frontName(["Cliente Beta", "Campanhas"], "Verão")).toBe("Campanhas / Verão");
    expect(frontName(["Cliente Beta", "Campanhas", "Anual"], "Verão")).toBe("Campanhas / Anual / Verão");
    expect(frontName(["Cliente Beta", "Campanhas"], "")).toBe("Campanhas");
    expect(frontName(["Cliente Alfa"], "  ")).toBeNull();
    expect(frontName([], " Lista ")).toBe("Lista");
  });
});

describe("dates", () => {
  it("reads milliseconds since 1970", () => {
    expect(parseMillis("1795978862000")).toEqual({ kind: "date", date: new Date(1795978862000) });
    expect(parseMillis(" 1795978862000 ")).toEqual({ kind: "date", date: new Date(1795978862000) });
    expect(parseMillis("1795978862000.0")).toEqual({ kind: "date", date: new Date(1795978862000) });
  });

  it("reads nothing as no date", () => {
    expect(parseMillis("")).toEqual({ kind: "none" });
    expect(parseMillis("  ")).toEqual({ kind: "none" });
    expect(parseMillis("null")).toEqual({ kind: "none" });
  });

  it("refuses what is not whole milliseconds within a believable range", () => {
    for (const bad of ["11/30/2026, 4:01:02 PM GMT-3", "abc", "-1", "1.5", "1e12", "99999999999999999", "0", "631151999999", "32503680000000000"]) {
      expect(parseMillis(bad), bad).toEqual({ kind: "invalid" });
    }
    expect(parseMillis("631152000000")).toEqual({ kind: "date", date: new Date("1990-01-01T00:00:00.000Z") });
  });
});

describe("attachments", () => {
  it("reads title and address", () => {
    const parsed = parseAttachments('[{"title":"Briefing.pdf","url":"https://example.com/briefing.pdf"}]');
    expect(parsed).toEqual({ ok: true, items: [{ title: "Briefing.pdf", url: "https://example.com/briefing.pdf" }] });
  });

  it("keeps only the title when the address cannot be opened, and uses the address when there is no title", () => {
    const parsed = parseAttachments(
      '[{"title":"Sem link","url":"javascript:alert(1)"},{"title":"Vazio","url":""},{"url":"https://example.com/a.png"},{"foo":1}]',
    );
    expect(parsed.items).toEqual([
      { title: "Sem link", url: null },
      { title: "Vazio", url: null },
      { title: "https://example.com/a.png", url: "https://example.com/a.png" },
    ]);
  });

  it("reads nothing as no attachment and damaged JSON as unreadable", () => {
    expect(parseAttachments("")).toEqual({ ok: true, items: [] });
    expect(parseAttachments("[]")).toEqual({ ok: true, items: [] });
    expect(parseAttachments("[{")).toEqual({ ok: false, items: [] });
    expect(parseAttachments('{"title":"x"}')).toEqual({ ok: false, items: [] });
  });
});

describe("comments", () => {
  it("keeps author, date and text, in order", () => {
    const parsed = parseComments(
      JSON.stringify([
        { text: "Primeiro\ncom duas linhas", by: "pessoa.um@example.com", date: "11/30/2026, 4:01:02 PM GMT-3", resolved: false, assigned: null },
        { text: "Segundo", by: "pessoa.dois@example.com", date: "12/01/2026, 9:00:00 AM GMT-3", resolved: true, assigned: "x" },
      ]),
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.items).toEqual([
      { author: "pessoa.um@example.com", date: "11/30/2026, 4:01:02 PM GMT-3", text: "Primeiro\ncom duas linhas", resolved: false },
      { author: "pessoa.dois@example.com", date: "12/01/2026, 9:00:00 AM GMT-3", text: "Segundo", resolved: true },
    ]);
  });

  it("tolerates missing fields and skips what has nothing", () => {
    const parsed = parseComments('[{"text":"só texto"},{"by":"a@example.com"},{},"solto",null]');
    expect(parsed.items.map((comment) => comment.text)).toEqual(["só texto", ""]);
    expect(parseComments("não é json")).toEqual({ ok: false, items: [] });
  });
});

describe("checklists", () => {
  it("reads items as text or as objects with a name and a mark", () => {
    const parsed = parseChecklists(
      JSON.stringify({
        "Entrega final": ["Revisar texto", { name: "Subir arquivos", resolved: true }, { text: "Avisar o cliente", checked: false }, { title: "Pagar", done: "true" }],
        Vazia: [],
      }),
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.items).toEqual([
      {
        name: "Entrega final",
        items: [
          { text: "Revisar texto", checked: false },
          { text: "Subir arquivos", checked: true },
          { text: "Avisar o cliente", checked: false },
          { text: "Pagar", checked: true },
        ],
      },
    ]);
  });

  it("reads the other shape too: a list of named lists, and a list holding items", () => {
    const parsed = parseChecklists(JSON.stringify([{ name: "Lista A", items: [{ name: "um", resolved: true }, "dois"] }]));
    expect(parsed.items).toEqual([{ name: "Lista A", items: [{ text: "um", checked: true }, { text: "dois", checked: false }] }]);
    const nested = parseChecklists(JSON.stringify({ "Lista B": { items: ["a", 3] } }));
    expect(nested.items[0]!.items.map((item) => item.text)).toEqual(["a", "3"]);
  });

  it("reads {} and nothing as no checklist and damaged JSON as unreadable", () => {
    expect(parseChecklists("{}")).toEqual({ ok: true, items: [] });
    expect(parseChecklists("")).toEqual({ ok: true, items: [] });
    expect(parseChecklists("{")).toEqual({ ok: false, items: [] });
    expect(parseChecklists('"texto"')).toEqual({ ok: false, items: [] });
  });
});

describe("the description", () => {
  const base = {
    content: "Texto original da tarefa.",
    link: "https://app.clickup.com/t/abc123",
    assignees: [] as string[],
    tags: [] as string[],
    unknownStatus: null,
    checklists: [],
    attachments: [],
    comments: [],
  };

  it("keeps the original content and adds the section below it", () => {
    const text = renderDescription({ ...base, assignees: ["Pessoa Um", "Pessoa Dois"], tags: ["social", "mensal"] })!;
    expect(text.startsWith("Texto original da tarefa.\n\n---\n\n## Do ClickUp\n\n")).toBe(true);
    expect(text).toContain("- Tarefa original: https://app.clickup.com/t/abc123");
    expect(text).toContain("- Responsáveis no ClickUp: Pessoa Um, Pessoa Dois");
    expect(text).toContain("- Etiquetas: social, mensal");
    expect(text).not.toContain("Status no ClickUp");
  });

  it("names the original status only when it was not recognized", () => {
    const text = renderDescription({ ...base, unknownStatus: "aprovado pelo jurídico" })!;
    expect(text).toContain("- Status no ClickUp: aprovado pelo jurídico (sem equivalente no Hub; entrou como A fazer)");
    expect(renderDescription({ ...base, unknownStatus: "" })).toContain("(vazio)");
  });

  it("lists the checklists, the attachments as links and the comments in order", () => {
    const text = renderDescription({
      ...base,
      checklists: [{ name: "Entrega", items: [{ text: "Revisar", checked: true }, { text: "Publicar", checked: false }] }],
      attachments: [
        { title: "Briefing (v2).pdf", url: "https://example.com/a b/briefing.pdf" },
        { title: "Sem link", url: null },
      ],
      comments: [
        { author: "pessoa.um@example.com", date: "11/30/2026, 4:01:02 PM GMT-3", text: "Primeira linha\nsegunda linha", resolved: false },
        { author: "pessoa.dois@example.com", date: "12/01/2026", text: "Ok", resolved: true },
      ],
    })!;
    expect(text).toContain("### Checklists\n\nEntrega\n- [x] Revisar\n- [ ] Publicar");
    expect(text).toContain("### Anexos\n\n- [Briefing (v2).pdf](https://example.com/a%20b/briefing.pdf)\n- Sem link");
    expect(text).toContain(
      "### Comentários\n\n- pessoa.um@example.com, 11/30/2026, 4:01:02 PM GMT-3: Primeira linha\n  segunda linha\n- pessoa.dois@example.com, 12/01/2026 (resolvido): Ok",
    );
    expect(text.indexOf("Checklists")).toBeLessThan(text.indexOf("Anexos"));
    expect(text.indexOf("Anexos")).toBeLessThan(text.indexOf("Comentários"));
  });

  it("escapes what would break a link", () => {
    const text = renderDescription({
      ...base,
      attachments: [{ title: "a]b[c", url: "https://example.com/x(1).png" }],
    })!;
    expect(text).toContain("- [a\\]b\\[c](https://example.com/x%281%29.png)");
  });

  it("is the same text every time for the same row", () => {
    const source = { ...base, assignees: ["Pessoa Um"], comments: [{ author: "a@example.com", date: "d", text: "t", resolved: false }] };
    expect(renderDescription(source)).toBe(renderDescription({ ...source }));
  });

  it("has no section when there is nothing to put in it, and no rule when there is no content", () => {
    expect(renderDescription({ ...base, link: "" })).toBe("Texto original da tarefa.");
    const only = renderDescription({ ...base, content: "  \n " })!;
    expect(only.startsWith("## Do ClickUp")).toBe(true);
    expect(only).not.toContain("---");
    expect(renderDescription({ ...base, content: "", link: "" })).toBeNull();
  });

  it("turns line breaks into \\n and removes bytes the database cannot store", () => {
    expect(renderDescription({ ...base, content: "a\r\nb\rc\u0000d", link: "" })).toBe("a\nb\ncd");
  });
});
