import { describe, expect, it } from "vitest";
import { parseWorkspaceFilter, workspaceFilterQuery, type WorkspaceFilter } from "@/app/workspace-filter";
import {
  filterClickNavigation,
  filterClickRequest,
  initialFilterSync,
  markFilterRequested,
  navigationBase,
  resolveFilterLanding,
  sameWorkspaceFilter,
  type FilterSyncState,
} from "@/app/_components/workspace/filterSync";
import { initialSearchSync, markSearchSubmitted, resolveSearchSync } from "@/app/_components/workspace/searchSync";

const EMPTY: WorkspaceFilter = { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null };
const LOJA: WorkspaceFilter = { clientSlug: "demo-loja-vento-sul", status: null, workstreamId: null, search: "", taskCode: null };
const LOJA_BUSCA: WorkspaceFilter = { clientSlug: "demo-loja-vento-sul", status: null, workstreamId: null, search: "saldo", taskCode: null };

describe("sameWorkspaceFilter", () => {
  it("compares every field of the filter", () => {
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY })).toBe(true);
    expect(sameWorkspaceFilter(EMPTY, LOJA)).toBe(false);
    expect(sameWorkspaceFilter(LOJA, LOJA_BUSCA)).toBe(false);
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY, status: "done" })).toBe(false);
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY, workstreamId: "123e4567-e89b-12d3-a456-426614174000" })).toBe(false);
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY, taskCode: "IN-123" })).toBe(false);
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY, byStage: true })).toBe(false);
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY, group: "undated" })).toBe(false);
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY, late: "paradas" })).toBe(false);
    // Omitted and off are the same list.
    expect(sameWorkspaceFilter(EMPTY, { ...EMPTY, byStage: false })).toBe(true);
  });
});

describe("navigationBase", () => {
  it("uses the last filter asked for while a navigation is in flight", () => {
    let state: FilterSyncState = initialFilterSync(EMPTY);
    state = markFilterRequested(state, LOJA);
    // The URL still shows the old filter, but the next navigation builds on the requested one
    expect(navigationBase(state, EMPTY)).toEqual(LOJA);
  });

  it("falls back to the landed filter when nothing is in flight", () => {
    const state = initialFilterSync(LOJA);
    expect(navigationBase(state, LOJA)).toEqual(LOJA);
  });
});

describe("markFilterRequested", () => {
  it("keeps every request in order and ignores a repeated one", () => {
    let state: FilterSyncState = initialFilterSync(EMPTY);
    state = markFilterRequested(state, LOJA);
    state = markFilterRequested(state, LOJA_BUSCA);
    expect(state.requested).toEqual([LOJA, LOJA_BUSCA]);
    expect(markFilterRequested(state, LOJA_BUSCA)).toBe(state);
  });
});

describe("resolveFilterLanding", () => {
  it("consumes our own landing and whatever it superseded", () => {
    let state: FilterSyncState = initialFilterSync(EMPTY);
    state = markFilterRequested(state, LOJA);
    state = markFilterRequested(state, LOJA_BUSCA);
    // The URL went straight to the second request: the first never lands and must not linger
    const landed = resolveFilterLanding(state, LOJA_BUSCA);
    expect(landed).toEqual({ syncedFilter: LOJA_BUSCA, requested: [] });
  });

  it("keeps a newer request when an older one lands first", () => {
    let state: FilterSyncState = initialFilterSync(EMPTY);
    state = markFilterRequested(state, LOJA);
    state = markFilterRequested(state, LOJA_BUSCA);
    const landed = resolveFilterLanding(state, LOJA);
    expect(landed).toEqual({ syncedFilter: LOJA, requested: [LOJA_BUSCA] });
  });

  it("adopts a filter that came from outside and drops every request", () => {
    let state: FilterSyncState = initialFilterSync(EMPTY);
    state = markFilterRequested(state, LOJA_BUSCA);
    // Browser back/forward to a filter nobody asked for: the URL wins
    const landed = resolveFilterLanding(state, { ...EMPTY, status: "done" });
    expect(landed).toEqual({ syncedFilter: { ...EMPTY, status: "done" }, requested: [] });
  });

  it("does nothing when the landed filter did not change", () => {
    const state: FilterSyncState = initialFilterSync(LOJA);
    expect(resolveFilterLanding(state, { ...LOJA })).toBe(state);
  });
});

describe("filterClickNavigation", () => {
  it("carries the current search text on a filter click (the reported overwrite)", () => {
    // Typed "saldo" and clicked Loja Vento Sul before the search was sent: the click navigates with both,
    // so a late search send can never replace it with a clientless filter
    expect(filterClickNavigation(EMPTY, { clientSlug: "demo-loja-vento-sul" }, "saldo")).toEqual(LOJA_BUSCA);
  });

  it.each([{ byStage: true }, { group: "undated" as const }])("carries %j on a filter click", (shown) => {
    expect(filterClickNavigation({ ...EMPTY, ...shown }, { status: "todo" }, "")).toEqual({
      ...EMPTY,
      status: "todo",
      ...shown,
    });
  });

  it("builds on the last requested filter and trims the search", () => {
    const pending: WorkspaceFilter = { clientSlug: null, status: "internal_review", workstreamId: null, search: "", taskCode: null };
    expect(filterClickNavigation(pending, { clientSlug: "demo-loja-vento-sul" }, "  saldo  ")).toEqual({
      clientSlug: "demo-loja-vento-sul",
      status: "internal_review",
      workstreamId: null,
      search: "saldo",
      taskCode: null,
    });
  });
});

describe("filterClickRequest", () => {
  it("submits the clicked search so its late landing keeps text typed after the click", () => {
    // Typed "sal", clicked Loja Vento Sul, finished "saldo" while the page loaded: the click response lands
    // with "sal" and the field keeps "saldo" instead of going back to "sal"
    const { next, submittedSearch } = filterClickRequest(EMPTY, { clientSlug: "demo-loja-vento-sul" }, "sal");
    expect(next).toEqual({ clientSlug: "demo-loja-vento-sul", status: null, workstreamId: null, search: "sal", taskCode: null });
    const sync = markSearchSubmitted(initialSearchSync(""), submittedSearch);
    expect(resolveSearchSync(sync, next.search).fieldText).toBeNull();
  });

  it("submits exactly the search the navigation carries", () => {
    const { next, submittedSearch } = filterClickRequest(EMPTY, { status: "done" }, "  sal  ");
    expect(next.search).toBe("sal");
    expect(submittedSearch).toBe(next.search);
  });

  it("recognizes the late landing of a 201-character search, so it keeps the text typed after the click", () => {
    // Pasted 201 characters, clicked the shop, then typed "saldo" while the page loaded. The address the
    // click sends and the search recorded as submitted are the normalized 200 characters, so when the
    // server lands with those same 200 the landing is recognized as our own and the field keeps "saldo".
    const { next, submittedSearch } = filterClickRequest(EMPTY, { clientSlug: "demo-loja-vento-sul" }, "a".repeat(201));
    expect(next.search).toHaveLength(200);
    expect(submittedSearch).toBe(next.search);

    // The page that lands parses the address with the same normalization, applying exactly that text
    const landed = parseWorkspaceFilter(
      Object.fromEntries(new URLSearchParams(workspaceFilterQuery(next).slice(1))),
    ).search;
    expect(landed).toBe(submittedSearch);

    const sync = markSearchSubmitted(initialSearchSync(""), submittedSearch);
    expect(resolveSearchSync(sync, landed).fieldText).toBeNull();
  });
});
