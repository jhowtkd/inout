"use client";

import { useRef, type ComponentProps, type RefObject } from "react";
import { DateInput } from "@astryxdesign/core/DateInput";
import { formatDayKeyBR, parseDayKey, todayKey } from "./dates";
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
  rejected,
  onChange,
  inputRef,
  error,
  ...props
}: Pick<ComponentProps<typeof DateInput>, "size" | "width" | "isLabelHidden" | "isDisabled"> & {
  value: IsoDay | undefined;
  /** The typed text that is not a date, while it stands. */
  rejected: string | undefined;
  onChange: (day: IsoDay | undefined, rejected?: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** The server's error for this field. */
  error: string | undefined;
}) {
  // While typed text waits for Enter or blur: the day the caller holds (null: rejected text). Null once settled.
  const typing = useRef<{ day: IsoDay | null | undefined } | null>(null);
  // DateInput's entry verdict, kept only so its entry error stays in controlled mode (without the handler it
  // emits a bare onChange on blur that would clear our rejection). It never vetoes settle: on Enter it is
  // already true before parseDayKey gets to read a text like "may 5 2027" that only parseDayKey recognizes.
  const isRefused = useRef(false);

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
    const day = parseDayKey(text) as IsoDay | null;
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
      value={rejected ? (todayKey() as IsoDay) : value}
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
      }}
      // Only with Enter or blur does the field keep its text while the day is taken away.
      entryErrorBehavior="blur-or-enter"
      onEntryErrorChange={(entryError) => {
        isRefused.current = entryError !== null;
      }}
      onBlur={(event) => settle(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter") settle(event.currentTarget);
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
