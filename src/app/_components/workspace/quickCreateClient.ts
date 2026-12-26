// Quick create bar: one draft per client, as an explicit state machine.
//
// The draft on screen is stored under the key the bar shows, and the send takes both from the same place,
// so the bar never shows one client and sends to another. The destination is the page client on a screen
// of one listed client (Workspace.tsx says which); elsewhere it is only what the person picked in the selector
// (never an automatic one).
// Switching client, by navigation or by the selector, swaps drafts: nothing is carried over, and coming
// back brings the earlier draft back.
//
// Text moves between keys in two cases only, both leaving no client on screen or starting from none:
// - typed with no client, it follows the person's pick, unless that client already has a text of its own;
// - when the destination leaves the client list, it stays on screen with no destination until a new pick.
//   It moves to the no-client key, or stays under its own when that key already has a text, and then shows
//   on that client's address.
//
// The home pick is remembered across pages while that client's draft has a title or a due date.

import type { TaskPriority } from "@/data/types";
import type { IsoDay } from "./DueDateInput";

export interface QuickCreateDraft {
  title: string;
  /** Null until the person chooses one: shown and sent as "normal". */
  priority: TaskPriority | null;
  workstreamId: string | null;
  dueDay: IsoDay | undefined;
  /** Text in the due date field that is not a date: there is no day, and the draft is not sent. */
  rejectedDue?: string;
}

type DraftField = keyof QuickCreateDraft;
/** A part of what was sent: a draft field, or the client. */
type SentField = DraftField | "clientId";

/** Draft key while there is no destination. */
export const NO_CLIENT_KEY = "";

/** The entry of `held` for the view on screen; it lasts while that view does. */
const THIS_VIEW = "";

const EMPTY_DRAFT: QuickCreateDraft = { title: "", priority: null, workstreamId: null, dueDay: undefined };

export interface QuickCreateState {
  /** Explicit pick in the selector, used where there is no page client; always a listed client. */
  pickedClientId: string | null;
  /** Drafts by client id, plus NO_CLIENT_KEY. */
  drafts: Readonly<Record<string, QuickCreateDraft>>;
  /** Field errors of the last refused send, by the same keys: they never show under another draft. */
  errors: Readonly<Record<string, Record<string, string>>>;
  /** The send on the way: where its draft is now, and what changed in it since it left. */
  sending: { key: string; edited: readonly SentField[] } | null;
  /**
   * Drafts of clients that left the list while NO_CLIENT_KEY was taken, shown with no destination: by
   * THIS_VIEW for the one on screen, and by client slug for its address on a later visit.
   */
  held: Readonly<Record<string, string>>;
  /** Page client from the latest sync; null when the address names no listed client. */
  pageClientId: string | null;
  /** Slug from the address from the latest sync, kept even when that client left the list. */
  pageClientSlug: string | null;
  /**
   * The latest page client. Archiving it leaves its screen before the list comes without it, and its text must
   * not go with it.
   */
  lastPage: { clientId: string; slug: string | null } | null;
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
  return draft !== undefined && (draft.title !== "" || draft.dueDay !== undefined || draft.rejectedDue !== undefined);
}

/** Whether there is anything to carry along; an emptied field is nothing. */
function isPristine(draft: QuickCreateDraft): boolean {
  return !hasText(draft) && draft.priority === null && draft.workstreamId === null;
}

/** The draft field a server field error speaks about. */
function draftField(errorField: string): string {
  return errorField === "dueAt" ? "dueDay" : errorField;
}

/** Adds what is not listed yet; the same list when nothing is new. */
function addEdited(edited: readonly SentField[], fields: readonly SentField[]): readonly SentField[] {
  const fresh = fields.filter((field) => !edited.includes(field));
  return fresh.length === 0 ? edited : [...edited, ...fresh];
}

/** What the bar has on screen; null while the form is not. */
export interface QuickCreateShown {
  key: string;
  destinationId: string | null;
  hasClientSelector: boolean;
  frontId: string | null;
}

/**
 * Whether a refusal can be read on the bar as it is when the answer arrives: the sent draft is on screen for
 * the same client, and each refused field is there with the value sent. A client error whose selector was
 * hidden at send and still is counts too: it has its own notice (hiddenClientErrorNotice).
 */
export function refusalIsOnScreen({
  state,
  shown,
  sent,
  fieldErrors,
}: {
  state: QuickCreateState;
  shown: QuickCreateShown | null;
  sent: { clientId: string; frontId: string | null; hasClientSelector: boolean };
  fieldErrors: Record<string, string>;
}): boolean {
  if (!shown || shown.destinationId !== sent.clientId) return false;
  const { sending } = state;
  if (sending && sending.key !== sent.clientId) return false;
  const edited: readonly string[] = sending?.edited ?? [];
  return Object.keys(fieldErrors).every((field) => {
    if (edited.includes(draftField(field))) return false;
    if (field === "title" || field === "dueAt") return true;
    if (field === "workstreamId") return sent.frontId !== null && shown.frontId === sent.frontId;
    if (field === "clientId") return shown.hasClientSelector || !sent.hasClientSelector;
    // A field the bar has no place for.
    return false;
  });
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
    held: {},
    pageClientId: args.pageClientId,
    pageClientSlug: args.pageClientSlug,
    lastPage: args.pageClientId === null ? null : { clientId: args.pageClientId, slug: args.pageClientSlug },
    availableClientIds: [...args.availableClientIds],
  };
}

/** The client a send would target right now; null blocks the send. */
export function quickCreateDestinationId(state: QuickCreateState): string | null {
  if (state.pageClientId === null) return state.pickedClientId;
  return state.availableClientIds.includes(state.pageClientId) ? state.pageClientId : null;
}

/** The held draft of this address, unless its client is back in the list. */
function heldDraftKey(state: QuickCreateState): string | null {
  const key = state.held[THIS_VIEW] ?? state.held[state.pageClientSlug ?? THIS_VIEW];
  return key !== undefined && !state.availableClientIds.includes(key) ? key : null;
}

/** The key of the draft on screen. */
export function quickCreateDraftKey(state: QuickCreateState): string {
  return quickCreateDestinationId(state) ?? heldDraftKey(state) ?? NO_CLIENT_KEY;
}

/** Drops the links to a key whose draft moved away or ended. */
function unhold(held: QuickCreateState["held"], key: string): QuickCreateState["held"] {
  return Object.fromEntries(Object.entries(held).filter(([, heldKey]) => heldKey !== key));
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
  // Title and due date errors come with the draft, even when it has none. The target's other errors stay
  // only for a value the move left as it was. Client and front errors stay behind with their client.
  const kept = Object.entries(state.errors[to] ?? {}).filter(([field]) => {
    if (field === "title" || field === "dueAt" || field === "clientId") return false;
    const name = draftField(field) as DraftField;
    return drafts[to][name] === target?.[name];
  });
  const brought = without(without(state.errors[from] ?? {}, "clientId"), "workstreamId");
  const fieldErrors = { ...Object.fromEntries(kept), ...brought };
  const errors = without(state.errors, from);
  if (Object.keys(fieldErrors).length > 0) errors[to] = fieldErrors;
  else delete errors[to];

  let { sending } = state;
  // A send that changes key no longer speaks about the client and front on screen.
  if (sending?.key === from) sending = { key: to, edited: addEdited(sending.edited, ["clientId", "workstreamId"]) };
  // Text arriving where a send is on the way is not the text that was sent: the success must leave it.
  else if (sending?.key === to) sending = { key: to, edited: addEdited(sending.edited, ["title", "dueDay"]) };
  return { ...state, drafts, errors, sending, held: unhold(state.held, from) };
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
      let next = state;

      if (pageChanged) {
        // Leaving the view lets go of what it held, and of any address whose draft has nothing left to take.
        const held = Object.entries(state.held).filter(
          ([slug, key]) => slug !== THIS_VIEW && hasText(state.drafts[key]),
        );
        next = { ...state, held: Object.fromEntries(held) };
      }
      if (pageChanged && event.pageClientId === null) {
        // Back home the pick returns with its draft; an address naming an unlisted client starts blank.
        const keeps =
          event.pageClientSlug === null && pickedClientId !== null && hasText(state.drafts[pickedClientId]);
        if (!keeps) pickedClientId = null;
      }
      const { lastPage } = state;
      const gone = [previous, lastPage?.clientId ?? null].find((clientId) => clientId !== null && !listed(clientId));
      if (gone) {
        if (gone === previous) pickedClientId = null;
        if (hasText(state.drafts[gone])) {
          if (hasText(state.drafts[NO_CLIENT_KEY])) {
            const held = { ...next.held };
            // Where the person is now, when no other client is named there, and on its own page's address.
            if (gone === previous && event.pageClientId === null) held[THIS_VIEW] = gone;
            if (gone === lastPage?.clientId && lastPage.slug !== null) held[lastPage.slug] = gone;
            next = { ...next, held };
          } else {
            next = moveDraft(next, gone, NO_CLIENT_KEY);
          }
        }
      }
      return {
        ...next,
        pickedClientId,
        pageClientId: event.pageClientId,
        pageClientSlug: event.pageClientSlug,
        lastPage:
          event.pageClientId !== null
            ? { clientId: event.pageClientId, slug: event.pageClientSlug }
            : lastPage && listed(lastPage.clientId)
              ? lastPage
              : null,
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
          state.sending?.key === key ? { key, edited: addEdited(state.sending.edited, fields) } : state.sending,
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
      return { ...moved, pickedClientId, held: without(moved.held, THIS_VIEW) };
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
        held: over ? unhold(state.held, key) : state.held,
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
