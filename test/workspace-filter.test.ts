import { describe, expect, it } from "vitest";
import { parseWorkspaceFilter, workspaceFilterQuery, type WorkspaceFilter } from "@/app/workspace-filter";

const EMPTY: WorkspaceFilter = { clientSlug: null, status: null, search: "" };

function fromQuery(query: string) {
  return parseWorkspaceFilter(Object.fromEntries(new URLSearchParams(query)));
}

describe("parseWorkspaceFilter", () => {
  it("reads valid values from the Portuguese parameters", () => {
    expect(parseWorkspaceFilter({ cliente: "demo-padaria", status: "in_progress", busca: "  pixel  " })).toEqual({
      clientSlug: "demo-padaria",
      status: "in_progress",
      search: "pixel",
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
    ["a blank search", { busca: "   " }],
    ["parameters in English", { client: "demo", search: "x" }],
  ])("drops %s", (_case, params) => {
    expect(parseWorkspaceFilter(params)).toEqual(EMPTY);
  });

  it("uses the first value of a repeated parameter", () => {
    expect(parseWorkspaceFilter({ cliente: ["demo-a", "demo-b"], status: ["blocked", "done"], busca: ["um", "dois"] })).toEqual({
      clientSlug: "demo-a",
      status: null,
      search: "um",
    });
    expect(parseWorkspaceFilter({ cliente: [], status: [] })).toEqual(EMPTY);
  });

  it("caps the search at 200 characters", () => {
    expect(parseWorkspaceFilter({ busca: "a".repeat(300) }).search).toHaveLength(200);
  });
});

describe("workspaceFilterQuery", () => {
  it("leaves empty values out", () => {
    expect(workspaceFilterQuery(EMPTY)).toBe("");
    expect(workspaceFilterQuery({ ...EMPTY, status: "done" })).toBe("?status=done");
  });

  it("round-trips through the URL, encoding the search", () => {
    const filter: WorkspaceFilter = { clientSlug: "demo-loja", status: "review", search: "50% & ação #1" };
    const query = workspaceFilterQuery(filter);
    expect(query).toMatch(/^\?cliente=demo-loja&status=review&busca=/);
    expect(query).not.toContain(" ");
    expect(fromQuery(query.slice(1))).toEqual(filter);
  });

  it("gives back the same filter when a parsed filter is serialized and parsed again", () => {
    const parsed = parseWorkspaceFilter({ cliente: "demo-x", busca: `${"a".repeat(199)} fim` });
    expect(fromQuery(workspaceFilterQuery(parsed))).toEqual(parsed);
  });
});
