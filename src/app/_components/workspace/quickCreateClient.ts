// Quick create bar: one draft per client, as an explicit state machine.
//
// The draft on screen is stored under the key the bar shows, and the send takes both from the same place,
// so the bar never shows one client and sends to another. The destination is the page client on a listed
// client page; elsewhere it is only what the person picked in the selector (never an automatic one).
// Switching client, by navigation or by the selector, swaps drafts: nothing is carried over, and coming
// back brings the earlier draft back.
//
// Text moves between keys in two cases only, both leaving no client on screen or starting from none:
// - typed with no client, it follows the person's pick, unless that client already has a text of its own;
// - when the destination leaves the client list, it stays on screen with no destination until a new pick.
//   It moves to the no-client key, or stays held under its own when that key already has a text.
//
// The home pick is remembered across pages while that client's draft has a title or a due date.

import type { ComponentProps } from "react";
import type { DateInput } from "@astryxdesign/core/DateInput";
import type { TaskPriority } from "@/data/types";

// The day format DateInput works with (YYYY-MM-DD), as in TaskEditor.
export type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

export interface QuickCreateDraft {
  title: string;
  /** Null until the person chooses one: shown and sent as "normal". */
  priority: TaskPriority | null;
  workstreamId: string | null;
  dueDay: IsoDay | undefined;
}

type DraftField = keyof QuickCreateDraft;

/** Draft key while there is no destination. */
export const NO_CLIENT_KEY = "";

const EMPTY_DRAFT: QuickCreateDraft = { title: "", priority: null, workstreamId: null, dueDay: undefined };

export interface QuickCreateState {
  /** Explicit pick in the selector, used where there is no page client; always a listed client. */
  pickedClientId: string | null;
  /** Drafts by client id, plus NO_CLIENT_KEY. */
  drafts: Readonly<Record<string, QuickCreateDraft>>;
  /** Field errors of the last refused send, by the same keys: they never show under another draft. */
  errors: Readonly<Record<string, Record<string, string>>>;
  /** The send on the way: where its draft is now, and the fields edited since it left. */
  sending: { key: string; edited: readonly DraftField[] } | null;
  /** Draft of a client that left the list, shown with no destination while NO_CLIENT_KEY is taken. */
  heldKey: string | null;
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
  | { type: "submitBlocked"; message: string }
  | { type: "submitStarted" }
  | { type: "submitSucceeded" }
  | { type: "submitFailed"; fieldErrors: Record<string, string> };

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Whether the draft holds something written for one task; priority and front stick between tasks. */
function hasText(draft: QuickCreateDraft | undefined): boolean {
  return draft !== undefined && (draft.title !== "" || draft.dueDay !== undefined);
}

/** Whether there is anything to carry along; an emptied field is nothing. */
function isPristine(draft: QuickCreateDraft): boolean {
  return !hasText(draft) && draft.priority === null && draft.workstreamId === null;
}

/** The draft field a server field error speaks about. */
function draftField(errorField: string): string {
  return errorField === "dueAt" ? "dueDay" : errorField;
}

/** Whether any refused field was edited after the send left, so the error no longer describes it. */
export function refusalIsStale(state: QuickCreateState, fieldErrors: Record<string, string>): boolean {
  const edited: readonly string[] = state.sending?.edited ?? [];
  return Object.keys(fieldErrors).some((field) => edited.includes(draftField(field)));
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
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
    errors: {},
    sending: null,
    heldKey: null,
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

/** The key of the draft on screen. */
export function quickCreateDraftKey(state: QuickCreateState): string {
  return quickCreateDestinationId(state) ?? state.heldKey ?? NO_CLIENT_KEY;
}

/** The draft on screen: what the bar shows and what a send takes. */
export function quickCreateDraft(state: QuickCreateState): QuickCreateDraft {
  return state.drafts[quickCreateDraftKey(state)] ?? EMPTY_DRAFT;
}

/**
 * Moves a draft to another key, with its send on the way. Its front stays behind, since a front belongs
 * to one client, and the key's own priority stays unless the draft has a chosen one.
 */
function moveDraft(state: QuickCreateState, from: string, to: string): QuickCreateState {
  const source = state.drafts[from] ?? EMPTY_DRAFT;
  const target = state.drafts[to];
  const drafts = without(state.drafts, from);
  drafts[to] = {
    ...source,
    priority: source.priority ?? target?.priority ?? null,
    workstreamId: target?.workstreamId ?? null,
  };
  const errors = without(state.errors, from);
  const fieldErrors = without(state.errors[from] ?? {}, "clientId");
  if (Object.keys(fieldErrors).length > 0) errors[to] = fieldErrors;
  let { sending } = state;
  if (sending?.key === from) sending = { ...sending, key: to };
  // Text arriving where a send is on the way is not the text that was sent: the success must leave it.
  else if (sending?.key === to) sending = { ...sending, edited: [...sending.edited, "title", "dueDay"] };
  return { ...state, drafts, errors, sending };
}

export function quickCreateReducer(state: QuickCreateState, event: QuickCreateEvent): QuickCreateState {
  switch (event.type) {
    case "sync": {
      const pageChanged =
        state.pageClientId !== event.pageClientId || state.pageClientSlug !== event.pageClientSlug;
      if (!pageChanged && sameIds(state.availableClientIds, event.availableClientIds)) return state;

      const listed = (clientId: string | null) => clientId !== null && event.availableClientIds.includes(clientId);
      const previous = quickCreateDestinationId(state);
      let pickedClientId = listed(state.pickedClientId) ? state.pickedClientId : null;
      let heldKey = pageChanged ? null : state.heldKey;
      let next = state;

      if (pageChanged && event.pageClientId === null) {
        // Back home the pick returns with its draft; an address naming an unlisted client starts blank.
        const keeps =
          event.pageClientSlug === null && pickedClientId !== null && hasText(state.drafts[pickedClientId]);
        if (!keeps) pickedClientId = null;
      }
      if (previous !== null && !listed(previous)) {
        pickedClientId = null;
        if (hasText(state.drafts[previous])) {
          if (hasText(state.drafts[NO_CLIENT_KEY])) heldKey = previous;
          else next = moveDraft(state, previous, NO_CLIENT_KEY);
        }
      }
      return {
        ...next,
        pickedClientId,
        heldKey,
        pageClientId: event.pageClientId,
        pageClientSlug: event.pageClientSlug,
        availableClientIds: [...event.availableClientIds],
      };
    }
    case "draftChanged": {
      const key = quickCreateDraftKey(state);
      const fields = Object.keys(event.patch) as DraftField[];
      let fieldErrors = state.errors[key] ?? {};
      for (const field of Object.keys(fieldErrors)) {
        if (fields.includes(draftField(field) as DraftField)) fieldErrors = without(fieldErrors, field);
      }
      return {
        ...state,
        drafts: { ...state.drafts, [key]: { ...quickCreateDraft(state), ...event.patch } },
        errors: { ...state.errors, [key]: fieldErrors },
        sending:
          state.sending?.key === key
            ? { key, edited: [...state.sending.edited, ...fields] }
            : state.sending,
      };
    }
    case "clientChosen": {
      const { clientId } = event;
      const pickedClientId =
        clientId !== null && state.availableClientIds.includes(clientId) ? clientId : null;
      if (pickedClientId === state.pickedClientId) return state;
      const from = quickCreateDraftKey(state);
      const adopts =
        quickCreateDestinationId(state) === null &&
        pickedClientId !== null &&
        !isPristine(state.drafts[from] ?? EMPTY_DRAFT) &&
        !hasText(state.drafts[pickedClientId]);
      // The pick answers the "choose a client" error of the draft that was on screen.
      const answered = {
        ...state,
        errors: { ...state.errors, [from]: without(state.errors[from] ?? {}, "clientId") },
      };
      const moved = adopts ? moveDraft(answered, from, pickedClientId) : answered;
      return { ...moved, pickedClientId, heldKey: null };
    }
    case "submitBlocked": {
      const key = quickCreateDraftKey(state);
      return { ...state, errors: { ...state.errors, [key]: { clientId: event.message } } };
    }
    case "submitStarted":
      return { ...state, sending: { key: quickCreateDraftKey(state), edited: [] } };
    case "submitSucceeded": {
      if (!state.sending) return state;
      const { key, edited } = state.sending;
      const draft = state.drafts[key] ?? EMPTY_DRAFT;
      const rest: QuickCreateDraft = {
        ...draft,
        title: edited.includes("title") ? draft.title : "",
        dueDay: edited.includes("dueDay") ? draft.dueDay : undefined,
      };
      const over = !hasText(rest);
      return {
        ...state,
        sending: null,
        drafts: { ...state.drafts, [key]: rest },
        errors: without(state.errors, key),
        // A sent pick is over: home goes back to asking for the destination.
        pickedClientId: over && state.pickedClientId === key ? null : state.pickedClientId,
        heldKey: over && state.heldKey === key ? null : state.heldKey,
      };
    }
    case "submitFailed": {
      if (!state.sending) return state;
      const { key, edited } = state.sending;
      const fieldErrors = Object.fromEntries(
        Object.entries(event.fieldErrors).filter(
          ([field]) => !(edited as readonly string[]).includes(draftField(field)),
        ),
      );
      return { ...state, sending: null, errors: { ...state.errors, [key]: fieldErrors } };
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
