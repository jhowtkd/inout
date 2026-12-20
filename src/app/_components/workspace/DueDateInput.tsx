"use client";

import { useRef, type ComponentProps, type RefObject } from "react";
import { DateInput } from "@astryxdesign/core/DateInput";
import { formatDayKeyBR, textNamesDay, todayKey } from "./dates";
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
  // Set while the text in the field was typed and not yet settled by Enter or blur; a calendar pick is not typed.
  const isTyped = useRef(false);
  // DateInput only shows text of ours in the place of a day, so rejected text stands on today's.
  const standIn = todayKey() as IsoDay;

  /** Enter or blur, once DateInput did its part. */
  const settle = (input: HTMLInputElement) => {
    const wasTyped = isTyped.current;
    isTyped.current = false;
    if (input.validity.badInput) onChange(undefined, UNREADABLE);
    else if (rejected === UNREADABLE && !input.value) onChange(undefined);
    // DateInput does not report the day it believes it already has.
    else if (rejected && wasTyped && textNamesDay(input.value, standIn)) onChange(standIn);
  };

  return (
    <DateInput
      {...props}
      ref={inputRef}
      label="Prazo"
      value={rejected ? standIn : value}
      format={(day) => rejected || formatDayKeyBR(day)}
      onInput={() => {
        isTyped.current = true;
      }}
      onChange={(day) => {
        const input = inputRef.current;
        const text = input?.value ?? "";
        // The clear button keeps the focus, and the browser's own field, never rewritten while focused, would
        // give the cleared date back on blur.
        if (!day && input?.type === "date") input.value = "";
        // DateInput guesses when the text is not a date as written here: 05/13 turns into 13 May.
        if (day && isTyped.current && !textNamesDay(text, day)) onChange(undefined, text);
        else onChange(day);
      }}
      // Only with Enter or blur does the field keep its text while the day is taken away.
      entryErrorBehavior="blur-or-enter"
      // The end of the error needs nothing: what ended it, a day or an emptied field, comes through onChange.
      onEntryErrorChange={(entryError) => {
        if (entryError) onChange(undefined, entryError.text);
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
