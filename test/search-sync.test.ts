import { describe, expect, it } from "vitest";
import {
  initialSearchSync,
  markSearchSubmitted,
  resolveSearchSync,
  type SearchSyncState,
} from "@/app/_components/workspace/searchSync";

describe("search sync", () => {
  it("keeps text typed after a previous search left (the reported overwrite)", () => {
    // Typed "sal", waited for the debounce, then typed "saldo": when the late "sal" landing arrives, the field
    // keeps "saldo" instead of going back to "sal"
    let state: SearchSyncState = initialSearchSync("");
    state = markSearchSubmitted(state, "sal");
    const late = resolveSearchSync(state, "sal");
    expect(late.fieldText).toBeNull();
    expect(late.state).toEqual({ syncedSearch: "sal", submitted: [] });

    state = markSearchSubmitted(late.state, "saldo");
    const current = resolveSearchSync(state, "saldo");
    expect(current.fieldText).toBeNull();
    expect(current.state).toEqual({ syncedSearch: "saldo", submitted: [] });
  });

  it("drops a superseded submission when a later search lands first", () => {
    let state: SearchSyncState = initialSearchSync("");
    state = markSearchSubmitted(state, "sal");
    state = markSearchSubmitted(state, "saldo");
    // The URL went straight to "saldo": "sal" never lands and must not linger
    const landed = resolveSearchSync(state, "saldo");
    expect(landed.fieldText).toBeNull();
    expect(landed.state).toEqual({ syncedSearch: "saldo", submitted: [] });
  });

  it("adopts a search that came from outside: clearing the filters, back/forward", () => {
    let state: SearchSyncState = initialSearchSync("saldo");
    const cleared = resolveSearchSync(state, "");
    expect(cleared.fieldText).toBe("");
    expect(cleared.state.syncedSearch).toBe("");

    state = cleared.state;
    state = markSearchSubmitted(state, "novo");
    const back = resolveSearchSync(state, "antigo");
    expect(back.fieldText).toBe("antigo");
  });

  it("does not resurrect a cleared search when our own landing arrives after the clear", () => {
    // Submitted "xyz", then cleared the filters before it landed: the URL never left "", so there is no URL
    // change to adopt (the component clears the field directly), and the late "xyz" landing is consumed
    let state: SearchSyncState = initialSearchSync("");
    state = markSearchSubmitted(state, "xyz");
    const cleared = resolveSearchSync(state, "");
    expect(cleared).toEqual({ state, fieldText: null });
    const late = resolveSearchSync(cleared.state, "xyz");
    expect(late.fieldText).toBeNull();
    expect(late.state).toEqual({ syncedSearch: "xyz", submitted: [] });
  });

  it("does nothing when the URL search did not change", () => {
    const state: SearchSyncState = initialSearchSync("saldo");
    expect(resolveSearchSync(state, "saldo")).toEqual({ state, fieldText: null });
  });

  it("records each submitted search once", () => {
    let state: SearchSyncState = initialSearchSync("");
    state = markSearchSubmitted(state, "sal");
    expect(markSearchSubmitted(state, "sal")).toBe(state);
  });
});
