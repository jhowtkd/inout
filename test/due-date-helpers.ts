import { act } from "react";

/** Opens the calendar of the due date field inside `scope` and clicks a day of the month on screen; returns its key. */
export async function pickDay(scope: HTMLElement, day: number): Promise<string> {
  await act(async () => scope.querySelector<HTMLElement>('button[aria-label="Abrir calendário"]')!.click());
  const cell = [...scope.querySelectorAll<HTMLElement>("[data-date]")].find((element) =>
    element.dataset.date!.endsWith(`-${String(day).padStart(2, "0")}`),
  )!;
  await act(async () => cell.click());
  return cell.dataset.date!;
}
