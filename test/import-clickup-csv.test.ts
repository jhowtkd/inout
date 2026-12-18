import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { ClickUpFileError, parseClickUpCsv, readClickUpFile } from "@/import/clickup/csv";
import { parsePeopleCsv, readPeopleFile } from "@/import/clickup/people";
import { CLICKUP_COLUMNS } from "@/import/clickup/fields";
import { child, csvText, day, HEADER_LINE, recordOf, task } from "./clickup-csv";

const SAMPLE = fileURLToPath(new URL("./fixtures/clickup-sample.csv", import.meta.url));
const PEOPLE = fileURLToPath(new URL("./fixtures/clickup-people.csv", import.meta.url));

const scratch = mkdtemp(join(tmpdir(), "clickup-csv-test-"));
afterAll(async () => rm(await scratch, { recursive: true, force: true }));

async function writeScratch(name: string, content: string | Uint8Array): Promise<string> {
  const path = join(await scratch, name);
  await writeFile(path, content);
  return path;
}

describe("the sample export", () => {
  it("has the exact header, a BOM and fields with commas, quotes and line breaks", async () => {
    const bytes = await (await import("node:fs/promises")).readFile(SAMPLE);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.toString("utf8");
    expect(text.slice(1).startsWith(HEADER_LINE + "\n")).toBe(true);
    expect(text).toContain('""tom de voz""');
    expect(text).toContain("Segunda linha, com vírgula");
  });

  it("reads every row of the sample without refusing any", async () => {
    const parsed = await readClickUpFile(SAMPLE);
    expect(parsed.records).toBe(18);
    expect(parsed.tasks).toHaveLength(18);
    expect(parsed.refused).toEqual([]);
  });

  it("reads the fields of the richest row", async () => {
    const { tasks } = await readClickUpFile(SAMPLE);
    const first = tasks.find((candidate) => candidate.id === "86aa00001")!;
    expect(first).toMatchObject({
      record: 1,
      link: "https://app.clickup.com/t/86aa00001",
      title: "Calendário de postagens de dezembro",
      status: "todo",
      statusKnown: true,
      priority: "high",
      parentId: null,
      assignees: ["Pessoa Um", "Pessoa Dois"],
      tags: ["social", "mensal"],
      listName: "Redes Sociais",
      folderPath: ["Cliente Alfa"],
      unreadable: [],
    });
    expect(first.createdAt).toEqual(new Date(Date.UTC(2026, 9, 2, 12)));
    expect(first.dueAt).toEqual(new Date(Date.UTC(2026, 11, 20, 12)));
    // The content keeps its quotes, commas and line breaks
    expect(first.content).toContain('revisão do "tom de voz".\nSegunda linha, com vírgula');
    expect(first.content.split("\n")).toHaveLength(4);
    expect(first.attachments).toEqual([{ title: "Briefing de dezembro.pdf", url: "https://example.com/arquivos/briefing-dezembro.pdf" }]);
    expect(first.comments.map((comment) => [comment.author, comment.resolved])).toEqual([
      ["pessoa.um@example.com", false],
      ["pessoa.dois@example.com", true],
    ]);
    expect(first.comments[0]!.text).toBe("Pessoal, o cliente pediu mais destaque para a promoção.\nPodemos usar a arte antiga, sem custo?");
    expect(first.checklists).toEqual([
      {
        name: "Entrega final",
        items: [
          { text: "Revisar o texto das legendas", checked: false },
          { text: "Subir os arquivos na pasta", checked: true },
          { text: "Avisar o cliente", checked: false },
        ],
      },
    ]);
  });

  it("covers the formats the importer has to know", async () => {
    const { tasks } = await readClickUpFile(SAMPLE);
    const byId = new Map(tasks.map((candidate) => [candidate.id, candidate]));
    // A form response with nobody assigned and no date
    expect(byId.get("86aa00007")).toMatchObject({ assignees: [], dueAt: null, priority: "normal", status: "not_started" });
    // A status the map does not know keeps its text
    expect(byId.get("86aa00009")).toMatchObject({ status: "todo", statusKnown: false, statusText: "aprovado pelo jurídico" });
    // A subfolder, and a folder written with an extra space
    expect(byId.get("86ab00001")!.folderPath).toEqual(["Cliente Beta", "Campanhas"]);
    expect(byId.get("86ac00001")!.folderPath).toEqual(["Cliente Gama"]);
    // Five levels: every link of the chain is read as written
    expect(["86aa00002", "86aa00003", "86aa00004", "86aa00005", "86aa00006"].map((id) => byId.get(id)!.parentId)).toEqual([
      "86aa00001",
      "86aa00002",
      "86aa00003",
      "86aa00004",
      "86aa00005",
    ]);
    // Every ClickUp status of the map shows up in the sample
    expect(new Set(tasks.map((candidate) => candidate.status)).size).toBe(8);
  });
});

describe("a file that is not an export", () => {
  it("refuses an empty file", () => {
    expect(() => parseClickUpCsv("")).toThrow(ClickUpFileError);
    expect(() => parseClickUpCsv("﻿")).toThrow("falta o cabeçalho");
  });

  it("refuses a header with columns missing, naming them but never the content", () => {
    const text = `Task ID,Task Name\nsegredo-da-linha,Texto confidencial da tarefa\n`;
    try {
      parseClickUpCsv(text);
      throw new Error("expected a failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ClickUpFileError);
      expect((error as Error).message).toContain("faltam colunas");
      expect((error as Error).message).toContain("Task Link");
      expect((error as Error).message).not.toContain("segredo-da-linha");
      expect((error as Error).message).not.toContain("confidencial");
    }
  });

  it("refuses a required column that appears twice", () => {
    const header = [...CLICKUP_COLUMNS, "Task ID"].join(",");
    expect(() => parseClickUpCsv(`${header}\n`)).toThrow('repete a coluna "Task ID"');
  });

  it("refuses a CSV with an open quote, without quoting it", () => {
    const text = `${HEADER_LINE}\n${recordOf(task({ "Task ID": "a1" }))}\n"aberta,sem fechar`;
    expect(() => parseClickUpCsv(text)).toThrow(ClickUpFileError);
    try {
      parseClickUpCsv(text);
    } catch (error) {
      expect((error as Error).message).not.toContain("aberta");
    }
  });

  it("accepts a file without the BOM, with CRLF line ends, extra columns and another column order", () => {
    const columns = [...CLICKUP_COLUMNS].reverse();
    const row = task({ "Task ID": "inv1", "Task Name": "Colunas invertidas" });
    const text = `${[...columns, "Coluna Nova"].join(",")}\r\n${[...columns.map((column) => row[column] ?? ""), "x"].join(",")}\r\n`;
    const parsed = parseClickUpCsv(text);
    expect(parsed.refused).toEqual([]);
    expect(parsed.tasks.map((candidate) => candidate.id)).toEqual(["inv1"]);
    expect(parsed.tasks[0]!.title).toBe("Colunas invertidas");
    expect(parseClickUpCsv(csvText([task({ "Task ID": "sem-bom" })], { bom: false })).tasks).toHaveLength(1);
  });
});

describe("a row that cannot be used", () => {
  function refusals(rows: Parameters<typeof csvText>[0]) {
    const parsed = parseClickUpCsv(csvText(rows));
    return { tasks: parsed.tasks.map((candidate) => candidate.id), refused: parsed.refused };
  }

  it("is refused with its reason and the other rows are read", () => {
    const good = task({ "Task ID": "bom1" });
    const { tasks, refused } = refusals([
      good,
      task({ "Task ID": "" }),
      task({ "Task ID": "tem espaço" }),
      task({ "Task ID": "sem-titulo", "Task Name": "   " }),
      task({ "Task ID": "sem-criacao", "Date Created": "" }),
      task({ "Task ID": "criacao-ruim", "Date Created": "ontem" }),
      task({ "Task ID": "entrega-ruim", "Due Date": "11/30/2026" }),
      task({ "Task ID": "pai-ruim", "Parent ID": "pai com espaço" }),
      task({ "Task ID": "bom2" }),
    ]);
    expect(tasks).toEqual(["bom1", "bom2"]);
    expect(refused).toEqual([
      { record: 2, id: null, reason: "Task ID vazio" },
      { record: 3, id: null, reason: "Task ID com formato inválido" },
      { record: 4, id: "sem-titulo", reason: "título vazio" },
      { record: 5, id: "sem-criacao", reason: "data de criação ausente" },
      { record: 6, id: "criacao-ruim", reason: "data de criação inválida" },
      { record: 7, id: "entrega-ruim", reason: "data de entrega inválida" },
      { record: 8, id: "pai-ruim", reason: "Parent ID com formato inválido" },
    ]);
  });

  it("refuses titles made only of invisible characters and spaces", () => {
    const { tasks, refused } = refusals([
      task({ "Task ID": "zero", "Task Name": "\u200b" }),
      task({ "Task ID": "misto", "Task Name": "\u200c \u200d \ufeff \u2060" }),
    ]);
    expect(refused).toEqual([
      { record: 1, id: "zero", reason: "título vazio" },
      { record: 2, id: "misto", reason: "título vazio" },
    ]);
    expect(tasks).toEqual([]);
  });

  it.each(["200E", "200F", "00AD", "2066", "2067", "2068", "2069", "2800"])("refuses U+%s as the entire title", (hex) => {
    const title = String.fromCodePoint(parseInt(hex, 16));
    const { tasks, refused } = refusals([task({ "Task ID": hex, "Task Name": title })]);
    expect(refused).toEqual([{ record: 1, id: hex, reason: "título vazio" }]);
    expect(tasks).toEqual([]);
  });

  it("refuses every default-ignorable or whitespace code point as the entire title", () => {
    const rows = [];
    for (let code = 0; code <= 0x10ffff; code += 1) {
      const title = String.fromCodePoint(code);
      if (/[\p{Default_Ignorable_Code_Point}\p{White_Space}]/u.test(title)) {
        rows.push(task({ "Task ID": code.toString(16), "Task Name": title }));
      }
    }
    const { tasks, refused } = refusals(rows);
    expect(tasks).toHaveLength(0);
    expect(refused).toEqual(rows.map((row, index) => ({ record: index + 1, id: row["Task ID"], reason: "título vazio" })));
  });

  it.each([
    ["a ZWJ emoji", "👩‍💻"],
    ["U+2060 before a ZWJ emoji", "\u2060👩‍💻"],
  ])("preserves the UTF-8 bytes of a title with %s", (_, title) => {
    const { tasks } = parseClickUpCsv(csvText([task({ "Task ID": "emoji", "Task Name": title })]));
    expect(Buffer.from(tasks[0]!.title)).toEqual(Buffer.from(title));
  });

  it("keeps a zero-width space inside a visible title", () => {
    const title = "Revisar\u200b texto";
    const { tasks } = parseClickUpCsv(csvText([task({ "Task ID": "texto", "Task Name": title })]));
    expect(tasks[0]!.title).toBe(title);
  });

  it("is refused when the Task ID repeats, keeping the first", () => {
    const { tasks, refused } = refusals([
      task({ "Task ID": "dup", "Task Name": "Primeira" }),
      task({ "Task ID": "outra" }),
      task({ "Task ID": "dup", "Task Name": "Segunda" }),
    ]);
    expect(tasks).toEqual(["dup", "outra"]);
    expect(refused).toEqual([{ record: 3, id: "dup", reason: "Task ID repetido (a primeira ocorrência é o registro 1)" }]);
  });

  it("is refused when it has more or fewer fields than the header", () => {
    const short = recordOf(task({ "Task ID": "curta" })).split(",").slice(0, 10).join(",");
    const text = `${HEADER_LINE}\n${short}\n${recordOf(task({ "Task ID": "inteira" }))}\n`;
    const parsed = parseClickUpCsv(text);
    expect(parsed.tasks.map((candidate) => candidate.id)).toEqual(["inteira"]);
    expect(parsed.refused).toHaveLength(1);
    expect(parsed.refused[0]).toMatchObject({ record: 1, id: "curta" });
    expect(parsed.refused[0]!.reason).toMatch(/^número de colunas diferente do cabeçalho \(esperado 34, veio 10\)$/);
  });

  it("never prints text that is not an id: a shifted row carries content where the id should be", () => {
    const shifted = task({ "Task ID": "Texto longo de uma descrição que escorregou para a primeira coluna, com informação do cliente" });
    const { refused } = refusals([shifted]);
    expect(refused).toEqual([{ record: 1, id: null, reason: "Task ID com formato inválido" }]);
  });

  it("does not stop a child with unreadable JSON, only flags the field", () => {
    const mother = task({ "Task ID": "mae" });
    const parsed = parseClickUpCsv(
      csvText([
        mother,
        child(mother, { "Task ID": "filha", Comments: "[{quebrado", "Folder Name/Path": "[Cliente", Attachments: "{", Checklists: "[[" }),
      ]),
    );
    expect(parsed.refused).toEqual([]);
    const filha = parsed.tasks.find((candidate) => candidate.id === "filha")!;
    expect(filha.unreadable.sort()).toEqual(["attachments", "checklists", "comments", "folder"]);
    expect(filha.folderPath).toBeNull();
    expect(filha.comments).toEqual([]);
  });

  it("puts a title written on several lines on one line", () => {
    const parsed = parseClickUpCsv(csvText([task({ "Task ID": "t", "Task Name": "Linha um\nlinha dois\r\n  linha três" })]));
    expect(parsed.tasks[0]!.title).toBe("Linha um linha dois linha três");
  });

  it("keeps a date due later than the creation and without a due date as nothing", () => {
    const parsed = parseClickUpCsv(csvText([task({ "Task ID": "t", "Due Date": day(10), "Date Created": day(0) })]));
    expect(parsed.tasks[0]!.dueAt).toEqual(new Date(Number(day(10))));
    expect(parseClickUpCsv(csvText([task({ "Task ID": "u", "Due Date": "" })])).tasks[0]!.dueAt).toBeNull();
  });
});

describe("the file on disk", () => {
  it("refuses bytes that are not UTF-8 instead of turning them into question marks", async () => {
    const path = await writeScratch("latin1.csv", Buffer.from([...Buffer.from(HEADER_LINE + "\n"), 0xe7, 0xe3, 0x6f, 0x0a]));
    await expect(readClickUpFile(path)).rejects.toThrow("UTF-8");
  });

  it("explains a missing file without echoing the path", async () => {
    const path = join(await scratch, "nao-existe-ninguem.csv");
    await expect(readClickUpFile(path)).rejects.toThrow(ClickUpFileError);
    await expect(readClickUpFile(path)).rejects.not.toThrow("nao-existe-ninguem");
  });
});

describe("the people file", () => {
  it("reads the sample", async () => {
    const parsed = await readPeopleFile(PEOPLE);
    expect(parsed.refused).toEqual([]);
    expect(parsed.people.map((person) => [person.name, person.email])).toEqual([
      ["Pessoa Um", "pessoa.um@example.com"],
      ["Pessoa Dois", "pessoa.dois@example.com"],
      ["Pessoa Três", "pessoa.tres@example.org"],
      ["Pessoa Cinco", "pessoa.cinco@example.com"],
    ]);
  });

  it("finds a person by name without case, accents or extra spaces, and lowercases the address", () => {
    const parsed = parsePeopleCsv("Nome,E-mail\n  Pessoa   Três ,Pessoa.Tres@Example.ORG\n");
    expect(parsed.byName.get("pessoa tres")).toEqual({ name: "Pessoa Três", email: "pessoa.tres@example.org" });
  });

  it("accepts a BOM, extra columns and the English header", () => {
    const parsed = parsePeopleCsv("﻿name,email,cargo\nPessoa Um,pessoa.um@example.com,Atendimento\n");
    expect(parsed.people).toEqual([{ name: "Pessoa Um", email: "pessoa.um@example.com" }]);
  });

  it("refuses rows with a missing name, a bad address or the wrong width, and goes on", () => {
    const parsed = parsePeopleCsv(
      ["nome,email", ",sem.nome@example.com", "Pessoa Dois,isto-nao-e-email", "Pessoa Três,duas@example.com;tres@example.com", "Pessoa Um", "Pessoa Um,pessoa.um@example.com"].join("\n"),
    );
    expect(parsed.refused).toEqual([
      { record: 1, reason: "nome vazio" },
      { record: 2, reason: "e-mail inválido" },
      { record: 3, reason: "e-mail inválido" },
      { record: 4, reason: "número de colunas diferente do cabeçalho" },
    ]);
    expect(parsed.people.map((person) => person.name)).toEqual(["Pessoa Um"]);
  });

  it("refuses a name made only of invisible marks as empty", () => {
    const parsed = parsePeopleCsv("nome,email\n\u200b\u200b,pessoa@example.com\nPessoa Um,um@example.com\n");
    expect(parsed.refused).toEqual([{ record: 1, reason: "nome vazio" }]);
    expect(parsed.people.map((person) => person.name)).toEqual(["Pessoa Um"]);
  });

  it("treats the same name with two different addresses as ambiguous: nobody gets tasks by that name", () => {
    const parsed = parsePeopleCsv("nome,email\nPessoa Um,um@example.com\nPessoa Dois,dois@example.com\npessoa um,outro@example.com\n");
    expect(parsed.byName.has("pessoa um")).toBe(false);
    expect(parsed.byName.get("pessoa dois")?.email).toBe("dois@example.com");
    expect(parsed.refused).toEqual([{ record: 1, reason: "o mesmo nome aparece com e-mails diferentes (ninguém recebe tarefas por esse nome)" }]);
  });

  it("lets two names share one address and a repeated line count once", () => {
    const parsed = parsePeopleCsv("nome,email\nPessoa Um,um@example.com\nPessoa 1,um@example.com\nPessoa Um,UM@example.com\n");
    expect(parsed.refused).toEqual([]);
    expect(parsed.byName.get("pessoa um")?.email).toBe("um@example.com");
    expect(parsed.byName.get("pessoa 1")?.email).toBe("um@example.com");
  });

  it("refuses a file without the nome and email columns, without quoting its content", () => {
    for (const text of ["", "email\nx@example.com\n", "a;b\nPessoa Um;um@example.com\n"]) {
      expect(() => parsePeopleCsv(text), text).toThrow("colunas nome,email");
    }
  });
});
