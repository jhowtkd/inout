"use client";

import { useRef, type ComponentProps, type RefObject } from "react";
import { DateInput } from "@astryxdesign/core/DateInput";
import { formatDayKeyBR } from "./dates";
import { errorStatus } from "./fieldErrors";

/** The day format DateInput works with (YYYY-MM-DD); toDayKey produces exactly that. */
export type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

/**
 * The due date field of the quick create bar and of the task editor. Text that is not a date takes the place
 * of the day that was there: the caller keeps it as `rejected`, with no day, and must not send until it is
 * gone. It outlives the field (another client, another view), which then comes back empty with the message.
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
  const rejectedIn = useRef<HTMLInputElement | null>(null);
  return (
    <DateInput
      {...props}
      ref={inputRef}
      label="Prazo"
      value={value}
      onChange={(day) => onChange(day)}
      // Only with Enter or blur does the field keep its text while the day is taken away.
      entryErrorBehavior="blur-or-enter"
      onEntryErrorChange={(entryError) => {
        if (entryError) {
          rejectedIn.current = inputRef.current;
          onChange(undefined, entryError.text);
        } else if (inputRef.current === rejectedIn.current) {
          onChange(undefined);
        }
        // Otherwise the field left the screen with the text still wrong, which corrects nothing.
      }}
      onBlur={(event) => {
        // A field that came back empty: leaving it so is the choice of no due date.
        if (rejected !== undefined && !event.target.value.trim()) onChange(undefined);
      }}
      hasClear
      // Read back as typed: without the year, an edit would fall in the current one.
      format={formatDayKeyBR}
      placeholder="Sem prazo"
      status={errorStatus(
        rejected === undefined ? error : `“${rejected}” não é uma data válida. Informe outra ou deixe em branco.`,
      )}
    />
  );
}
