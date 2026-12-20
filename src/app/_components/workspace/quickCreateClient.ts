// Quick create bar: one draft per client, as an explicit state machine.
//
// The draft on screen is the one stored under the destination client, and the send takes both from the same
// place, so the bar never shows one client and sends to another. The destination is the page client on a
// listed client page; elsewhere it is only what the person picked in the selector (never an automatic one).
// Switching client, by navigation or by the selector, swaps drafts: nothing is carried over, and coming
// back brings the earlier draft back.
//
// Text moves between keys in two cases only, both leaving no client on screen or starting from none:
// - typed with no client, it follows the person's pick, unless that client already has a text of its own;
// - when the destination leaves the client list, it stays on screen with no destination until a new pick.
//
// The home pick is remembered across pages while that client's draft has a title or a due date.

import type { ComponentProps } from "react";
import type { DateInput } from "@astryxdesign/core/DateInput";
import type { TaskPriority } from "@/data/types";

// The day format DateInput works with (YYYY-MM-DD), as in TaskEditor.
export type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

export interface QuickCreateDraft {
  title: string;
  priority: TaskPriority;
  workstreamId: string | null;
  dueDay: IsoDay | undefined;
}

/** Draft key while there is no destination. */
export const NO_CLIENT_KEY = "";

const EMPTY_DRAFT: QuickCreateDraft = { title: "", priority: "normal", workstreamId: null, dueDay: undefined };

export interface QuickCreateState {
  /** Explicit pick in the selector, used where there is no page client; always a listed client. */
  pickedClientId: string | null;
  /** Drafts by client id, plus NO_CLIENT_KEY. */
  drafts: Readonly<Record<string, QuickCreateDraft>>;
  /** Page client from the latest sync; null when the address names no listed client. */
  pageClientId: string | null;
  /** Slug from the address from the latest sync, kept even when that client left the list. */
  pageClientSlug: string | null;
  /** Active client ids from the latest sync, in display order. */
  availableClientIds: readonly string[];
}

export type QuickCreateEvent =
  | {
      type: "sync";
      availableClientIds: readonly string[];
      pageClientId: string | null;
      pageClientSlug: string | null;
    }
  | { type: "draftChanged"; patch: Partial<QuickCreateDraft> }
  | { type: "clientChosen"; clientId: string | null }
  /** Carries what was sent: the person may have switched client, or typed, while it was on the way. */
  | { type: "submitSucceeded"; clientId: string; title: string; dueDay: IsoDay | undefined };

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Whether the draft holds something written for one task; priority and front stick between tasks. */
function hasText(draft: QuickCreateDraft | undefined): boolean {
  return draft !== undefined && (draft.title !== "" || draft.dueDay !== undefined);
}

/** Whether there is anything to carry along; an emptied field is nothing. */
function isPristine(draft: QuickCreateDraft): boolean {
  return !hasText(draft) && draft.priority === "normal" && draft.workstreamId === null;
}

/** Initial state for the props the bar is first rendered with; no draft exists yet. */
export function createQuickCreateState(args: {
  availableClientIds: readonly string[];
  pageClientId: string | null;
  pageClientSlug: string | null;
}): QuickCreateState {
  return {
    pickedClientId: null,
    drafts: {},
    pageClientId: args.pageClientId,
    pageClientSlug: args.pageClientSlug,
    availableClientIds: [...args.availableClientIds],
  };
}

/** The client a send would target right now; null blocks the send. */
export function quickCreateDestinationId(state: QuickCreateState): string | null {
  if (state.pageClientId === null) return state.pickedClientId;
  return state.availableClientIds.includes(state.pageClientId) ? state.pageClientId : null;
}

/** The draft of the current destination: what the bar shows and what a send takes. */
export function quickCreateDraft(state: QuickCreateState): QuickCreateDraft {
  return state.drafts[quickCreateDestinationId(state) ?? NO_CLIENT_KEY] ?? EMPTY_DRAFT;
}

/** Moves a draft to another key. Its front stays behind, since a front belongs to one client. */
function moveDraft(
  drafts: QuickCreateState["drafts"],
  from: string,
  to: string,
): QuickCreateState["drafts"] {
  const next = { ...drafts, [to]: { ...drafts[from], workstreamId: drafts[to]?.workstreamId ?? null } };
  delete next[from];
  return next;
}

export function quickCreateReducer(state: QuickCreateState, event: QuickCreateEvent): QuickCreateState {
  switch (event.type) {
    case "sync": {
      const pageChanged =
        state.pageClientId !== event.pageClientId || state.pageClientSlug !== event.pageClientSlug;
      if (!pageChanged && sameIds(state.availableClientIds, event.availableClientIds)) return state;

      const availableClientIds = [...event.availableClientIds];
      const listed = (clientId: string | null) => clientId !== null && availableClientIds.includes(clientId);
      const previous = quickCreateDestinationId(state);
      let { drafts } = state;
      let pickedClientId = listed(state.pickedClientId) ? state.pickedClientId : null;

      if (pageChanged && event.pageClientId === null) {
        // Back home the pick returns with its draft; an address naming an unlisted client starts blank.
        const keeps = event.pageClientSlug === null && pickedClientId !== null && hasText(drafts[pickedClientId]);
        if (!keeps) pickedClientId = null;
      }
      if (previous !== null && !listed(previous)) {
        pickedClientId = null;
        if (hasText(drafts[previous]) && !hasText(drafts[NO_CLIENT_KEY])) {
          drafts = moveDraft(drafts, previous, NO_CLIENT_KEY);
        }
      }
      return {
        pickedClientId,
        drafts,
        pageClientId: event.pageClientId,
        pageClientSlug: event.pageClientSlug,
        availableClientIds,
      };
    }
    case "draftChanged": {
      const key = quickCreateDestinationId(state) ?? NO_CLIENT_KEY;
      return { ...state, drafts: { ...state.drafts, [key]: { ...quickCreateDraft(state), ...event.patch } } };
    }
    case "clientChosen": {
      const { clientId } = event;
      const pickedClientId =
        clientId !== null && state.availableClientIds.includes(clientId) ? clientId : null;
      if (pickedClientId === state.pickedClientId) return state;
      const adopts =
        quickCreateDestinationId(state) === null &&
        pickedClientId !== null &&
        !isPristine(state.drafts[NO_CLIENT_KEY] ?? EMPTY_DRAFT) &&
        !hasText(state.drafts[pickedClientId]);
      return {
        ...state,
        pickedClientId,
        drafts: adopts ? moveDraft(state.drafts, NO_CLIENT_KEY, pickedClientId) : state.drafts,
      };
    }
    case "submitSucceeded": {
      const draft = state.drafts[event.clientId] ?? EMPTY_DRAFT;
      const rest: QuickCreateDraft = {
        ...draft,
        title: draft.title === event.title ? "" : draft.title,
        dueDay: draft.dueDay === event.dueDay ? undefined : draft.dueDay,
      };
      return {
        ...state,
        drafts: { ...state.drafts, [event.clientId]: rest },
        // A sent pick is over: home goes back to asking for the destination.
        pickedClientId:
          state.pickedClientId === event.clientId && !hasText(rest) ? null : state.pickedClientId,
      };
    }
  }
}

/**
 * The client field error that has no field to sit under: on a client page the selector is hidden, so a
 * "Cliente arquivado" failure surfaces as a general notice instead of an invisible inline error.
 */
export function hiddenClientErrorNotice(
  selectorVisible: boolean,
  fieldErrors: Record<string, string>,
): string | null {
  if (selectorVisible) return null;
  return fieldErrors.clientId ?? null;
}
