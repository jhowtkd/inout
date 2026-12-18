import { describe, expect, it } from "vitest";
import {
  createQuickCreateState,
  hiddenClientErrorNotice,
  quickCreateDestinationId,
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
  return quickCreateReducer(state, { type: "titleChanged", title });
}

function choose(state: QuickCreateState, clientId: string): QuickCreateState {
  return quickCreateReducer(state, { type: "clientChosen", clientId });
}

function send(state: QuickCreateState): QuickCreateState {
  return quickCreateReducer(state, { type: "submitSucceeded" });
}

function destination(state: QuickCreateState): string | null {
  return quickCreateDestinationId(state);
}

describe("quickCreateReducer", () => {
  it("R1-1: reordering the list does not move the draft destination", () => {
    let state = start([CLINICA, LOJA], null);
    state = choose(state, CLINICA);
    state = typeTitle(state, "tarefa");
    expect(destination(state)).toBe(CLINICA);
    state = sync(state, [LOJA, CLINICA], null);
    expect(destination(state)).toBe(CLINICA);
    expect(state.kind).toBe("chosen");
  });

  it("without a draft it follows the page client and leaves home without an automatic destination", () => {
    let state = start([CLINICA, LOJA], null);
    expect(destination(state)).toBeNull();
    state = sync(state, [CLINICA, LOJA], LOJA);
    expect(destination(state)).toBe(LOJA);
    state = sync(state, [CLINICA, LOJA], null);
    expect(destination(state)).toBeNull();
    state = sync(state, [LOJA, CLINICA], null);
    expect(destination(state)).toBeNull();
  });

  it("R2-1 / R3-1: archiving the page client loses the draft instead of falling back to the initial client", () => {
    let state = start([LOJA, CLINICA], LOJA);
    state = typeTitle(state, "tarefa da loja");
    // List refresh after the archive: address still names the shop, list no longer has it.
    state = syncAddress(state, [CLINICA], "loja");
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
    // Clearing the filter ("Minhas Tarefas") does not give the destination back.
    state = sync(state, [CLINICA], null);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("R3-1 variant: a choice made before opening the page does not resurface when the page client is archived", () => {
    let state = start([PADARIA, CLINICA, LOJA], null);
    state = choose(state, PADARIA);
    // Opening the shop page before typing replaces the earlier pick with the page destination.
    state = sync(state, [PADARIA, CLINICA, LOJA], LOJA);
    state = typeTitle(state, "tarefa da loja");
    expect(destination(state)).toBe(LOJA);
    state = syncAddress(state, [PADARIA, CLINICA], "loja");
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("R4-1: clicking Minhas Tarefas first still loses the draft when address and list arrive together", () => {
    let state = start([LOJA, CLINICA], LOJA);
    state = typeTitle(state, "tarefa da loja");
    // One sync: address already has no client and the updated list already has no shop.
    state = sync(state, [CLINICA], null);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("without a draft, a pick on an unchanged archived address survives a list update", () => {
    // Open the archived shop address, pick the clinic before typing, then another client is archived
    // elsewhere and the refreshed list arrives on the same address.
    let state = start([CLINICA, PADARIA], null, "loja");
    expect(destination(state)).toBeNull();
    state = choose(state, CLINICA);
    expect(destination(state)).toBe(CLINICA);
    state = syncAddress(state, [CLINICA], "loja");
    expect(state.kind).toBe("chosen");
    expect(destination(state)).toBe(CLINICA);
  });

  it("without a draft, arriving at an archived address clears a previous pick", () => {
    let state = start([CLINICA, PADARIA], null);
    state = choose(state, CLINICA);
    expect(destination(state)).toBe(CLINICA);
    // Navigating to the archived shop address is a new address, not a list update on the same one.
    state = syncAddress(state, [CLINICA, PADARIA], "loja");
    expect(state.kind).toBe("auto");
    expect(destination(state)).toBeNull();
  });

  it("without a draft, a pick on an archived address is cleared when the pick leaves the list", () => {
    let state = start([CLINICA, PADARIA], null, "loja");
    state = choose(state, CLINICA);
    state = syncAddress(state, [PADARIA], "loja");
    expect(destination(state)).toBeNull();
  });

  it("R4-1 orders: list-first and address-first interleavings both end lost", () => {
    // List arrives first, then the address is cleared.
    let listFirst = start([LOJA, CLINICA], LOJA);
    listFirst = typeTitle(listFirst, "tarefa");
    listFirst = syncAddress(listFirst, [CLINICA], "loja");
    expect(destination(listFirst)).toBeNull();
    listFirst = sync(listFirst, [CLINICA], null);
    expect(listFirst.kind).toBe("lost");
    expect(destination(listFirst)).toBeNull();

    // Address is cleared first (draft stays pinned to the shop), then the list arrives without it.
    let addressFirst = start([LOJA, CLINICA], LOJA);
    addressFirst = typeTitle(addressFirst, "tarefa");
    addressFirst = sync(addressFirst, [LOJA, CLINICA], null);
    expect(destination(addressFirst)).toBe(LOJA);
    addressFirst = sync(addressFirst, [CLINICA], null);
    expect(addressFirst.kind).toBe("lost");
    expect(destination(addressFirst)).toBeNull();
  });

  it("R4-3: navigating to another client page while lost does not release the draft", () => {
    let state = start([LOJA, CLINICA], LOJA);
    state = typeTitle(state, "tarefa da loja");
    state = syncAddress(state, [CLINICA], "loja");
    expect(state.kind).toBe("lost");
    state = sync(state, [CLINICA], CLINICA);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
    // Only an explicit pick releases it.
    state = choose(state, CLINICA);
    expect(state.kind).toBe("chosen");
    expect(destination(state)).toBe(CLINICA);
  });

  it("starting to draft on home without picking a client leaves the draft without a destination", () => {
    let state = start([CLINICA, LOJA], null);
    expect(destination(state)).toBeNull();
    state = typeTitle(state, "tarefa");
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
    state = sync(state, [LOJA], null);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("archiving the chosen client while drafting loses the draft", () => {
    let state = start([CLINICA, LOJA], null);
    state = choose(state, LOJA);
    state = typeTitle(state, "tarefa");
    state = sync(state, [CLINICA], null);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("two losses in a row: loss, explicit pick, then that pick is archived", () => {
    let state = start([LOJA, CLINICA, PADARIA], LOJA);
    state = typeTitle(state, "primeira");
    state = syncAddress(state, [CLINICA, PADARIA], "loja");
    expect(state.kind).toBe("lost");
    state = choose(state, PADARIA);
    expect(destination(state)).toBe(PADARIA);
    state = sync(state, [CLINICA], null);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("R4-2: a second archiving after a recovered send does not reuse the previous pick", () => {
    let state = start([LOJA, CLINICA, PADARIA], LOJA);
    state = typeTitle(state, "primeira");
    state = syncAddress(state, [CLINICA, PADARIA], "loja");
    state = choose(state, PADARIA);
    state = send(state);
    // Draft ended: back to automatic (address still names the missing shop, so no automatic client).
    expect(state.hasDraft).toBe(false);
    expect(state.kind).toBe("auto");
    // Open the clinic page with no draft, type there, then the clinic is archived.
    state = sync(state, [CLINICA, PADARIA], CLINICA);
    expect(destination(state)).toBe(CLINICA);
    state = typeTitle(state, "segunda");
    state = syncAddress(state, [PADARIA], "clinica");
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("loss, pick, send: returns to the automatic destination and the pick is forgotten", () => {
    let state = start([CLINICA, LOJA, PADARIA], LOJA);
    state = typeTitle(state, "tarefa");
    state = sync(state, [CLINICA, PADARIA], null);
    expect(state.kind).toBe("lost");
    state = choose(state, PADARIA);
    expect(destination(state)).toBe(PADARIA);
    state = send(state);
    expect(state.hasDraft).toBe(false);
    expect(state.kind).toBe("auto");
    // Home has no automatic client, and the pick used for the sent draft is forgotten.
    expect(destination(state)).toBeNull();
    state = typeTitle(state, "outra tarefa");
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
  });

  it("clearing the title ends the draft and restores automatic behaviour", () => {
    let state = start([CLINICA, LOJA], LOJA);
    state = typeTitle(state, "tarefa");
    state = sync(state, [CLINICA], null);
    expect(state.kind).toBe("lost");
    state = typeTitle(state, "");
    expect(state.hasDraft).toBe(false);
    expect(state.kind).toBe("auto");
    expect(destination(state)).toBeNull();
    // Returning to an active client page without a draft restores that page as automatic destination.
    state = sync(state, [CLINICA], CLINICA);
    expect(destination(state)).toBe(CLINICA);
    state = typeTitle(state, "nova tarefa");
    expect(destination(state)).toBe(CLINICA);
  });

  it("clearing the title while the page is still missing keeps no destination until navigation without a draft", () => {
    let state = start([LOJA, CLINICA], LOJA);
    state = typeTitle(state, "tarefa");
    state = syncAddress(state, [CLINICA], "loja");
    state = typeTitle(state, "");
    expect(state.kind).toBe("auto");
    expect(destination(state)).toBeNull();
    state = sync(state, [CLINICA], CLINICA);
    expect(destination(state)).toBe(CLINICA);
  });

  it("a draft started without a selected destination is lost from the start", () => {
    let state = start([CLINICA], null);
    state = sync(state, [LOJA], null);
    // Without a draft on home the selector stays blank until a client is chosen.
    expect(destination(state)).toBeNull();
    state = typeTitle(state, "tarefa");
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
    state = choose(state, LOJA);
    expect(destination(state)).toBe(LOJA);
  });

  it("a draft lost to an empty list stays lost when a new client arrives, until an explicit pick", () => {
    let state = start([LOJA], LOJA);
    state = typeTitle(state, "tarefa da loja");
    // The last active client is archived: the list arrives empty and the draft loses its destination.
    state = syncAddress(state, [], "loja");
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
    // Registering a new client does not take the draft over: even landing on its page, the destination
    // stays empty until the person picks it for this draft.
    state = sync(state, [PADARIA], PADARIA);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
    state = choose(state, PADARIA);
    expect(destination(state)).toBe(PADARIA);
  });

  it("an explicit pick after a loss that later disappears returns to lost, repeatedly", () => {
    let state = start([LOJA, CLINICA, PADARIA], LOJA);
    state = typeTitle(state, "tarefa");
    state = syncAddress(state, [CLINICA, PADARIA], "loja");
    state = choose(state, CLINICA);
    expect(destination(state)).toBe(CLINICA);
    state = sync(state, [PADARIA], null);
    expect(state.kind).toBe("lost");
    state = choose(state, PADARIA);
    expect(destination(state)).toBe(PADARIA);
    state = sync(state, [], null);
    expect(state.kind).toBe("lost");
    expect(destination(state)).toBeNull();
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
  it("never allows a send to a client outside the list or not accepted for this draft", () => {
    const ALL = [LOJA, CLINICA, PADARIA];
    const SLUGS: (string | null)[] = [null, "loja", "clinica", "padaria"];

    for (let sequenceIndex = 0; sequenceIndex < 300; sequenceIndex++) {
      const rng = mulberry32(0x9e3779b9 + sequenceIndex * 7919);
      let state = start(ALL, rng() < 0.5 ? LOJA : null);
      // One single expected destination for the current draft: set from the destination in effect when
      // the draft starts, replaced by each valid pick, zeroed when it leaves the list, and reset when
      // the draft ends. The reducer result must equal this value exactly while a draft exists.
      let expectedDestination: string | null = null;
      // Whether a title exists, tracked by this model from the events alone: what was typed and a
      // successful send. Syncs and picks never clear the field (the bar keeps the text apart from the
      // reducer), so they leave this untouched. The reducer never decides this value.
      let modelHasDraft = false;
      const history: string[] = [`init available=${state.availableClientIds.join(",")} page=${state.pageClientId}`];

      const check = (step: string) => {
        const dest = destination(state);
        if (state.hasDraft !== modelHasDraft) {
          throw new Error(
            `hasDraft differs from the title tracked by the test at ${step}\nstate=${JSON.stringify(state)} modelHasDraft=${modelHasDraft}\nsequence:\n${history.join("\n")}`,
          );
        }
        if (modelHasDraft && dest !== expectedDestination) {
          throw new Error(
            `draft destination differs from the single expected destination at ${step}\nstate=${JSON.stringify(state)} expected=${expectedDestination} dest=${dest}\nsequence:\n${history.join("\n")}`,
          );
        }
      };
      check("init");

      for (let stepIndex = 0; stepIndex < 40; stepIndex++) {
        const roll = rng();
        let event: QuickCreateEvent;
        if (roll < 0.4) {
          const available = ALL.filter(() => rng() < 0.75);
          // Shuffle to exercise reorderings.
          for (let i = available.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [available[i], available[j]] = [available[j], available[i]];
          }
          const pageSlug = SLUGS[Math.floor(rng() * SLUGS.length)];
          const pageClientId = pageSlug ? (available.find((id) => SLUG[id] === pageSlug) ?? null) : null;
          event = { type: "sync", availableClientIds: available, pageClientId, pageClientSlug: pageSlug };
        } else if (roll < 0.65) {
          const titles = ["", "tarefa", "x"];
          event = { type: "titleChanged", title: titles[Math.floor(rng() * titles.length)] };
        } else if (roll < 0.85) {
          const selectorVisible =
            state.clientId === null || state.pageClientId === null || state.clientId !== state.pageClientId;
          if (!selectorVisible || state.availableClientIds.length === 0) {
            event = { type: "titleChanged", title: modelHasDraft ? "tarefa" : "" };
          } else {
            const clientId = state.availableClientIds[Math.floor(rng() * state.availableClientIds.length)];
            event = { type: "clientChosen", clientId };
          }
        } else if (modelHasDraft && destination(state) !== null) {
          event = { type: "submitSucceeded" };
        } else {
          event = { type: "titleChanged", title: "tarefa" };
        }

        const prev = state;
        const prevModelHasDraft = modelHasDraft;
        state = quickCreateReducer(state, event);
        history.push(`${stepIndex}: ${JSON.stringify(event)} -> kind=${state.kind} dest=${destination(state)} draft=${state.hasDraft}`);

        // The model learns whether a title exists from the event alone, before any check below.
        if (event.type === "titleChanged") {
          modelHasDraft = event.title.length > 0;
        } else if (event.type === "submitSucceeded") {
          modelHasDraft = false;
        }

        // Update the single expected destination from the previous state and the event alone. The
        // sync loss is judged against the list that came in the event, never the list the reducer
        // returned, so a destination the reducer resurrects cannot validate itself.
        if (event.type === "titleChanged" && !prevModelHasDraft && event.title.length > 0) {
          const startDestination = destination(prev);
          expectedDestination =
            startDestination !== null && prev.availableClientIds.includes(startDestination)
              ? startDestination
              : null;
        } else if (event.type === "titleChanged" && event.title.length === 0) {
          expectedDestination = null;
        } else if (event.type === "submitSucceeded") {
          expectedDestination = null;
        } else if (event.type === "clientChosen" && prevModelHasDraft) {
          expectedDestination =
            event.clientId !== null && prev.availableClientIds.includes(event.clientId)
              ? event.clientId
              : null;
        } else if (event.type === "sync" && prevModelHasDraft) {
          if (expectedDestination !== null && !event.availableClientIds.includes(expectedDestination)) {
            expectedDestination = null;
          }
        }
        check(`sequence ${sequenceIndex} step ${stepIndex}`);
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
