import { parseDayKey } from "./calendar";

const brlFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** 12345 -> "R$ 123,45". */
export function formatCentsBRL(cents: number): string {
  return brlFormat.format(cents / 100);
}

const MONTH_ABBR = ["jan.", "fev.", "mar.", "abr.", "mai.", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."] as const;

/** "2026-12-09" -> "9 de dez.". */
export function formatDayKey(dayKey: string): string {
  const { month, day } = parseDayKey(dayKey);
  return `${day} de ${MONTH_ABBR[month - 1]}`;
}

/** "2026-12" -> "dezembro de 2026". */
export function formatMonthKey(monthKey: string): string {
  const MONTHS = [
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
  ] as const;
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  return `${MONTHS[month - 1]} de ${year}`;
}
