import { describe, expect, it } from "vitest";
import {
  NO_CLIENT_KEY,
  createQuickCreateState,
  hiddenClientErrorNotice,
  quickCreateDestinationId,
  quickCreateDraft,
  quickCreateReducer,
  type QuickCreateEvent,
  type QuickCreateState,
} from "@/app/_components/workspace/quickCreateClient";

const LOJA = "loja-id";
const CLINICA = "clinica-id";
const PADARIA = "padaria-id";

const SLUG: Record<string, string> = { [LOJA]: "loja", [CLINICA]: "clinica", [PADARIA]: "padaria" };

function start(available: string[], pageClientId: string | null, pageClientSlug: string | null = pageClientId ? SLUG[pageClientId] : null): QuickCreateState {
  return createQuickCreateState({ availableClientIds: available, pageClientId, pageClientSlug });
}

function sync(state: QuickCreateState, available: string[], pageClientId: string | null, pageClientSlug: string | null = pageClientId ? SLUG[pageClientId] : null): QuickCreateState {
  return quickCreateReducer(state, { type: "sync", availableClientIds: available, pageClientId, pageClientSlug });
}

/** Sync as the page would produce it for an address slug: the page client is listed only when still active. */
function syncAddress(state: QuickCreateState, available: string[], pageSlug: string | null): QuickCreateState {
  const pageClientId = pageSlug ? (available.find((id) => SLUG[id] === pageSlug) ?? null) : null;
  return sync(state, available, pageClientId, pageSlug);
}

function typeTitle(state: QuickCreateState, title: string): QuickCreateState {
  return quickCreateReducer(state, { type: "draftChanged", patch: { title } });
}

function choose(state: QuickCreateState, clientId: string): QuickCreateState {
  return quickCreateReducer(state, { type: "clientChosen", clientId });
}

function send(state: QuickCreateState): QuickCreateState {
  const { title, dueDay } = quickCreateDraft(state);
  return quickCreateReducer(state, { type: "submitSucceeded", clientId: quickCreateDestinationId(state)!, title, dueDay });
}

function shown(state: QuickCreateState): [string | null, string] {
  return [quickCreateDestinationId(state), quickCreateDraft(state).title];
}

const ALL = [LOJA, CLINICA, PADARIA];

describe("quickCreateReducer", () => {
  it("keeps one draft per client page: A, B, then A again", () => {
    let state = start(ALL, LOJA);
    state = quickCreateReducer(state, {
      type: "draftChanged",
      patch: { title: "da loja", priority: "urgent", workstreamId: "frente-loja", dueDay: "2026-12-20" },
    });
    const draft = quickCreateDraft(state);
    state = sync(state, ALL, CLINICA);
    expect(quickCreateDraft(state)).toEqual({ title: "", priority: "normal", workstreamId: null, dueDay: undefined });
    state = typeTitle(state, "da clínica");
    state = sync(state, ALL, LOJA);
    expect(quickCreateDraft(state)).toEqual(draft);
    state = sync(state, ALL, CLINICA);
    expect(shown(state)).toEqual([CLINICA, "da clínica"]);
  });

  it("home has no automatic client, and remembers the pick while its draft has text", () => {
    let state = start(ALL, null);
    expect(quickCreateDestinationId(state)).toBeNull();
    state = choose(state, CLINICA);
    state = typeTitle(state, "da clínica");
    state = sync(state, ALL, PADARIA);
    expect(shown(state)).toEqual([PADARIA, ""]);
    state = sync(state, ALL, null);
    expect(shown(state)).toEqual([CLINICA, "da clínica"]);

    // Without text the pick is not brought back.
    state = typeTitle(state, "");
    expect(quickCreateDestinationId(state)).toBe(CLINICA);
    state = sync(state, ALL, PADARIA);
    state = sync(state, ALL, null);
    expect(quickCreateDestinationId(state)).toBeNull();
  });

  it("reordering the list does not move the destination or the draft", () => {
    let state = start([CLINICA, LOJA], null);
    state = typeTitle(choose(state, CLINICA), "tarefa");
    state = sync(state, [LOJA, CLINICA], null);
    expect(shown(state)).toEqual([CLINICA, "tarefa"]);
  });

  it("the selector swaps drafts", () => {
    let state = start(ALL, null);
    state = typeTitle(choose(state, LOJA), "da loja");
    state = choose(state, CLINICA);
    expect(shown(state)).toEqual([CLINICA, ""]);
    state = choose(state, LOJA);
    expect(shown(state)).toEqual([LOJA, "da loja"]);
  });

  it("a draft with no client follows the pick, but never over that client's own text", () => {
    let state = start(ALL, CLINICA);
    state = typeTitle(state, "da clínica");
    state = sync(state, ALL, null);
    state = typeTitle(state, "sem cliente");
    state = choose(state, CLINICA);
    expect(shown(state)).toEqual([CLINICA, "da clínica"]);
    expect(state.drafts[NO_CLIENT_KEY]?.title).toBe("sem cliente");

    let free = typeTitle(start(ALL, null), "sem cliente");
    free = choose(free, LOJA);
    expect(shown(free)).toEqual([LOJA, "sem cliente"]);
    expect(free.drafts[NO_CLIENT_KEY]).toBeUndefined();
  });

  it("an emptied draft with no client does not reset the picked client's sticky priority", () => {
    let state = start(ALL, LOJA);
    state = quickCreateReducer(state, { type: "draftChanged", patch: { title: "x", priority: "high" } });
    state = send(state);
    state = sync(state, ALL, null);
    state = typeTitle(typeTitle(state, "x"), "");
    state = choose(state, LOJA);
    expect(quickCreateDraft(state).priority).toBe("high");
  });

  it.each([
    ["list first", [["loja"], [null]]],
    ["address and list together", [[null]]],
  ] as const)("archiving the page client keeps the text with no destination (%s)", (_name, steps) => {
    let state = start([LOJA, CLINICA], LOJA);
    state = quickCreateReducer(state, {
      type: "draftChanged",
      patch: { title: "da loja", workstreamId: "frente-loja" },
    });
    for (const [slug] of steps) state = syncAddress(state, [CLINICA], slug);
    expect(shown(state)).toEqual([null, "da loja"]);
    // The front belongs to the archived client and does not travel.
    expect(quickCreateDraft(state).workstreamId).toBeNull();
    // Another client's page shows its own draft, and only an explicit pick takes the text.
    const onPage = sync(state, [CLINICA], CLINICA);
    expect(shown(onPage)).toEqual([CLINICA, ""]);
    expect(shown(choose(state, CLINICA))).toEqual([CLINICA, "da loja"]);
  });

  it("archiving the picked client on home keeps the text with no destination", () => {
    let state = start([CLINICA, LOJA], null);
    state = typeTitle(choose(state, LOJA), "tarefa");
    state = sync(state, [CLINICA], null);
    expect(shown(state)).toEqual([null, "tarefa"]);
  });

  it("an archived address clears the pick, and a pick made there survives a list update", () => {
    let state = typeTitle(choose(start([CLINICA, PADARIA], null), CLINICA), "tarefa");
    state = syncAddress(state, [CLINICA, PADARIA], "loja");
    expect(quickCreateDestinationId(state)).toBeNull();
    state = choose(state, PADARIA);
    state = syncAddress(state, [PADARIA], "loja");
    expect(quickCreateDestinationId(state)).toBe(PADARIA);
  });

  it("a send clears title and due date, keeps priority and front, and forgets the home pick", () => {
    let state = choose(start(ALL, null), LOJA);
    state = quickCreateReducer(state, {
      type: "draftChanged",
      patch: { title: "tarefa", priority: "high", workstreamId: "frente-loja", dueDay: "2026-12-20" },
    });
    state = send(state);
    expect(quickCreateDestinationId(state)).toBeNull();
    expect(state.drafts[LOJA]).toEqual({ title: "", priority: "high", workstreamId: "frente-loja", dueDay: undefined });
  });

  it("a send that lands late leaves newer text and another client's draft alone", () => {
    let state = typeTitle(start(ALL, LOJA), "enviada");
    state = typeTitle(state, "enviada e editada");
    state = sync(state, ALL, CLINICA);
    state = typeTitle(state, "da clínica");
    state = quickCreateReducer(state, { type: "submitSucceeded", clientId: LOJA, title: "enviada", dueDay: undefined });
    expect(shown(state)).toEqual([CLINICA, "da clínica"]);
    expect(state.drafts[LOJA]?.title).toBe("enviada e editada");
  });
});

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("quickCreateReducer property", () => {
  it("never shows, under a client, a title that was not typed there or taken there by an explicit pick", () => {
    const SLUGS: (string | null)[] = [null, "loja", "clinica", "padaria"];

    for (let sequenceIndex = 0; sequenceIndex < 500; sequenceIndex++) {
      const rng = mulberry32(0x9e3779b9 + sequenceIndex * 7919);
      let state = start(ALL, rng() < 0.5 ? LOJA : null);
      // Owner of every title, decided from the events alone: the client on screen when it was typed
      // (NO_CLIENT_KEY with none). Only two events may change it, both checked below.
      const owner = new Map<string, string>();
      const history: string[] = [`init page=${state.pageClientId}`];
      const fail = (reason: string) => {
        throw new Error(`sequence ${sequenceIndex}: ${reason}\nstate=${JSON.stringify(state)}\n${history.join("\n")}`);
      };

      for (let step = 0; step < 40; step++) {
        const roll = rng();
        let event: QuickCreateEvent;
        if (roll < 0.35) {
          const available = ALL.filter(() => rng() < 0.75);
          // Shuffle to exercise reorderings.
          for (let i = available.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [available[i], available[j]] = [available[j], available[i]];
          }
          const pageClientSlug = SLUGS[Math.floor(rng() * SLUGS.length)];
          const pageClientId = pageClientSlug ? (available.find((id) => SLUG[id] === pageClientSlug) ?? null) : null;
          event = { type: "sync", availableClientIds: available, pageClientId, pageClientSlug };
        } else if (roll < 0.65) {
          event = { type: "draftChanged", patch: { title: rng() < 0.2 ? "" : `t${step}` } };
        } else if (roll < 0.85 && state.pageClientId === null && state.availableClientIds.length > 0) {
          const clientId = state.availableClientIds[Math.floor(rng() * state.availableClientIds.length)];
          event = { type: "clientChosen", clientId };
        } else {
          const [clientId, title] = shown(state);
          if (clientId === null) continue;
          event = { type: "submitSucceeded", clientId, title, dueDay: quickCreateDraft(state).dueDay };
        }

        const [before, titleBefore] = shown(state);
        state = quickCreateReducer(state, event);
        history.push(`${step}: ${JSON.stringify(event)} -> ${JSON.stringify(shown(state))}`);
        const [destination, title] = shown(state);

        if (destination !== null && !state.availableClientIds.includes(destination)) fail("unlisted destination");
        if (state.pageClientId !== null && destination !== state.pageClientId) fail("page client is not the destination");
        if (event.type === "draftChanged" && title) owner.set(title, destination ?? NO_CLIENT_KEY);
        // The explicit pick from no client takes the draft on screen along.
        if (event.type === "clientChosen" && before === null && titleBefore && title === titleBefore) {
          owner.set(title, destination ?? NO_CLIENT_KEY);
        }
        // A client that left the list leaves its text on screen with no destination.
        if (event.type === "sync" && before !== null && !event.availableClientIds.includes(before)) {
          if (state.drafts[NO_CLIENT_KEY]?.title === titleBefore && titleBefore) owner.set(titleBefore, NO_CLIENT_KEY);
        }
        if (title && owner.get(title) !== (destination ?? NO_CLIENT_KEY)) fail("title shown under another client");
        for (const [key, draft] of Object.entries(state.drafts)) {
          if (draft.title && owner.get(draft.title) !== key) fail(`title stored under another client: ${key}`);
        }
      }
    }
  });
});

describe("hiddenClientErrorNotice", () => {
  const ARCHIVED = "Cliente arquivado não recebe tarefas novas.";

  it("surfaces the client error as a notice when the selector is hidden", () => {
    expect(hiddenClientErrorNotice(false, { clientId: ARCHIVED })).toBe(ARCHIVED);
  });

  it("stays quiet when the selector shows the error inline or no client error came", () => {
    expect(hiddenClientErrorNotice(true, { clientId: ARCHIVED })).toBeNull();
    expect(hiddenClientErrorNotice(false, {})).toBeNull();
    expect(hiddenClientErrorNotice(false, { title: "Título: obrigatório." })).toBeNull();
  });
});
