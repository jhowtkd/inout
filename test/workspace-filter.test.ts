import { describe, expect, it } from "vitest";
import {
  normalizeSearch,
  parseWorkspaceFilter,
  workspaceFilterQuery,
  type WorkspaceFilter,
} from "@/app/workspace-filter";

const EMPTY: WorkspaceFilter = { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null };
const FRONT_ID = "123e4567-e89b-12d3-a456-426614174000";

function fromQuery(query: string) {
  return parseWorkspaceFilter(Object.fromEntries(new URLSearchParams(query)));
}

describe("parseWorkspaceFilter", () => {
  it("reads valid values from the Portuguese parameters", () => {
    expect(
      parseWorkspaceFilter({
        cliente: "demo-padaria",
        status: "in_progress",
        frente: FRONT_ID,
        busca: "  pixel  ",
        tarefa: "in-123",
      }),
    ).toEqual({
      clientSlug: "demo-padaria",
      status: "in_progress",
      workstreamId: FRONT_ID,
      search: "pixel",
      taskCode: "IN-123",
    });
  });

  it("returns an empty filter for missing parameters", () => {
    expect(parseWorkspaceFilter({})).toEqual(EMPTY);
    expect(parseWorkspaceFilter({ cliente: undefined, status: undefined, busca: undefined })).toEqual(EMPTY);
  });

  it.each([
    ["a slug with capitals", { cliente: "Demo-Padaria" }],
    ["a slug with spaces", { cliente: "demo padaria" }],
    ["a slug with a trailing hyphen", { cliente: "demo-" }],
    ["an empty slug", { cliente: "" }],
    ["a status outside the enum", { status: "blocked" }],
    ["a status in another case", { status: "TODO" }],
    ["a front that is not a uuid", { frente: "graduacao" }],
    ["an empty front", { frente: "" }],
    ["a blank search", { busca: "   " }],
    ["a task code without a number", { tarefa: "IN-" }],
    ["a task code with letters", { tarefa: "IN-12x" }],
    ["a task code from another prefix", { tarefa: "AB-123" }],
    ["an empty task code", { tarefa: "" }],
    ["parameters in English", { client: "demo", search: "x", task: "IN-123" }],
  ])("drops %s", (_case, params) => {
    expect(parseWorkspaceFilter(params)).toEqual(EMPTY);
  });

  it("reads the list by stage from grupo=etapa and drops other values, the old grupo=prazo included", () => {
    expect(parseWorkspaceFilter({ grupo: "etapa" })).toEqual({ ...EMPTY, byStage: true });
    expect(parseWorkspaceFilter({ grupo: ["etapa", "prazo"] })).toEqual({ ...EMPTY, byStage: true });
    expect(parseWorkspaceFilter({ grupo: "Etapa" })).toEqual(EMPTY);
    expect(parseWorkspaceFilter({ grupo: "prazo" })).toEqual(EMPTY);
    expect(parseWorkspaceFilter({ group: "etapa" })).toEqual(EMPTY);
  });

  it("uses the first value of a repeated parameter", () => {
    expect(
      parseWorkspaceFilter({
        cliente: ["demo-a", "demo-b"],
        status: ["blocked", "done"],
        busca: ["um", "dois"],
        tarefa: ["IN-101", "IN-102"],
      }),
    ).toEqual({
      clientSlug: "demo-a",
      status: null,
      workstreamId: null,
      search: "um",
      taskCode: "IN-101",
    });
    expect(parseWorkspaceFilter({ cliente: [], status: [] })).toEqual(EMPTY);
  });

  it("caps the search at 200 characters", () => {
    expect(parseWorkspaceFilter({ busca: "a".repeat(300) }).search).toHaveLength(200);
  });

  it("drops a lone surrogate half when the 200 cap cuts an emoji in two", () => {
    // 🎯 is two UTF-16 code units: 199 letters + the emoji needs 201, so the cap would keep only half.
    const typed = `${"a".repeat(199)}🎯`;
    expect(typed).toHaveLength(201);
    expect(normalizeSearch(typed)).toBe("a".repeat(199));
    expect(normalizeSearch(typed)).toHaveLength(199);
    // No replacement character appears, and the result survives the URL round-trip unchanged, so a
    // late landing still matches the search recorded as submitted.
    const parsed = parseWorkspaceFilter({ busca: typed });
    expect(parsed.search).toBe("a".repeat(199));
    expect(parsed.search).not.toContain("�");
    expect(fromQuery(workspaceFilterQuery(parsed).slice(1))).toEqual(parsed);
    expect(normalizeSearch(normalizeSearch(typed))).toBe("a".repeat(199));
    // An emoji that fits whole inside the cap is kept.
    expect(normalizeSearch(`${"a".repeat(198)}🎯`)).toBe(`${"a".repeat(198)}🎯`);
  });

  it("applies the single shared normalization: trim, then the 200 cap", () => {
    expect(normalizeSearch("  saldo  ")).toBe("saldo");
    expect(normalizeSearch("a".repeat(201))).toHaveLength(200);
    // The cap can land right after a space; the result is trimmed again so it stays stable when applied twice
    expect(normalizeSearch(`${"a".repeat(199)} fim longo`)).toBe("a".repeat(199));
    expect(normalizeSearch(normalizeSearch(`${"a".repeat(199)} fim longo`))).toBe("a".repeat(199));
    // The address parser applies exactly that text, character for character
    expect(parseWorkspaceFilter({ busca: `  ${"a".repeat(201)}  ` }).search).toBe(normalizeSearch("a".repeat(201)));
  });
});

describe("workspaceFilterQuery", () => {
  it("leaves empty values out", () => {
    expect(workspaceFilterQuery(EMPTY)).toBe("");
    expect(workspaceFilterQuery({ ...EMPTY, status: "done" })).toBe("?status=done");
  });

  it("round-trips through the URL, encoding the search", () => {
    const filter: WorkspaceFilter = {
      clientSlug: "demo-loja",
      status: "internal_review",
      workstreamId: FRONT_ID,
      search: "50% & ação #1",
      taskCode: "IN-123",
    };
    const query = workspaceFilterQuery(filter);
    expect(query).toMatch(/^\?cliente=demo-loja&status=internal_review&frente=/);
    expect(query).toContain(`frente=${FRONT_ID}`);
    expect(query).toContain("tarefa=IN-123");
    expect(query).not.toContain(" ");
    expect(fromQuery(query.slice(1))).toEqual(filter);
  });

  it("gives back the same filter when a parsed filter is serialized and parsed again", () => {
    const parsed = parseWorkspaceFilter({ cliente: "demo-x", busca: `${"a".repeat(199)} fim` });
    expect(fromQuery(workspaceFilterQuery(parsed))).toEqual(parsed);
  });

  it("writes grupo=etapa and the open tab, and round-trips", () => {
    const byStage: WorkspaceFilter = { ...EMPTY, clientSlug: "demo-x", search: "campanha", group: "undated", byStage: true };
    const query = workspaceFilterQuery(byStage);
    expect(query).toContain("grupo=etapa");
    expect(query).toContain("lista=sem-prazo");
    expect(fromQuery(query.slice(1))).toEqual(byStage);
    expect(workspaceFilterQuery({ ...EMPTY, byStage: false })).toBe("");
  });
});
