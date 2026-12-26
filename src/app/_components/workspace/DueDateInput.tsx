"use client";

import { useRef, type ComponentProps, type RefObject } from "react";
import { DateInput } from "@astryxdesign/core/DateInput";
import { formatDayKeyBR, parseDayKey } from "./dates";
import { errorStatus } from "./fieldErrors";

/** The day format DateInput works with (YYYY-MM-DD); toDayKey produces exactly that. */
export type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

/** What `rejected` holds for the browser's own date field (touch), which does not tell what was typed. */
const UNREADABLE = "";

/**
 * The due date field of the quick create bar and of the task editor. Text that is not a date takes the place
 * of the day that was there: the caller keeps it as `rejected`, with no day, and must not send until a date or
 * an emptied field replaces it. The field shows it again when it comes back (another client, another view).
 */
export function DueDateInput({
  value,
  today,
  rejected,
  onChange,
  onSettle,
  inputRef,
  error,
  ...props
}: Pick<ComponentProps<typeof DateInput>, "size" | "width" | "isLabelHidden" | "isDisabled"> & {
  value: IsoDay | undefined;
  /** The page's São Paulo day: a yearless text resolves against it, not against the clock. */
  today: string;
  /** The typed text that is not a date, while it stands. */
  rejected: string | undefined;
  onChange: (day: IsoDay | undefined, rejected?: string) => void;
  /** The field came to rest: a day picked or cleared, or typed text finished with Enter or by leaving it. */
  onSettle?: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** The server's error for this field. */
  error: string | undefined;
}) {
  // While typed text waits for Enter or blur: the day the caller holds (null: rejected text). Null once settled.
  const typing = useRef<{ day: IsoDay | null | undefined } | null>(null);
  /**
   * Enter or blur, once DateInput did its part. What was typed is read again here because DateInput guesses
   * (05/13 turns into 13 May) and says nothing when the guess is the day it already has.
   */
  const settle = (input: HTMLInputElement) => {
    const typed = typing.current;
    typing.current = null;
    if (input.type === "date") {
      if (input.validity.badInput) onChange(undefined, UNREADABLE);
      else if (rejected === UNREADABLE && !input.value) onChange(undefined);
      return;
    }
    if (!typed) return;
    const text = input.value;
    const day = parseDayKey(text, today) as IsoDay | null;
    if (!text.trim()) onChange(undefined);
    else if (!day) onChange(undefined, text);
    else if (day !== typed.day) onChange(day);
  };

  return (
    <DateInput
      {...props}
      ref={inputRef}
      label="Prazo"
      // DateInput only shows text of ours in the place of a day, so rejected text stands on today's.
      value={rejected ? (today as IsoDay) : value}
      format={(day) => rejected || formatDayKeyBR(day)}
      onInput={() => {
        typing.current ??= { day: rejected === undefined ? value : null };
      }}
      onChange={(day) => {
        const input = inputRef.current;
        // The clear button keeps the focus, and the browser's own field, never rewritten while focused, would
        // give the cleared date back on blur. Already empty it is left alone: writing erases what is half typed.
        if (!day && input?.type === "date" && input.value) input.value = "";
        if (typing.current) typing.current.day = day;
        onChange(day);
        if (!typing.current) onSettle?.();
      }}
      // Only with Enter or blur does the field keep its text while the day is taken away.
      entryErrorBehavior="blur-or-enter"
      // The handler's presence keeps DateInput's entry error controlled: without it DateInput emits a bare
      // onChange on blur, which would clear our rejection and show its own error message in English. The
      // verdict itself is never consulted — parseDayKey alone decides in settle.
      onEntryErrorChange={() => {}}
      onBlur={(event) => {
        settle(event.currentTarget);
        onSettle?.();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        settle(event.currentTarget);
        onSettle?.();
      }}
      hasClear
      placeholder="Sem prazo"
      status={errorStatus(
        rejected === undefined
          ? error
          : `${rejected ? `“${rejected}”` : "O prazo digitado"} não é uma data válida. Informe outra ou deixe em branco.`,
      )}
    />
  );
}
