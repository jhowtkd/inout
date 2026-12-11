import { AGENT_TIME_ZONE, parseDayKey } from "./calendar";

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

// hourCycle "h23" keeps midnight as 00 (hour12: false can print 24 on some ICU builds).
const syncStampFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: AGENT_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** An instant as the alerts name a sync, in the agency zone: "11/12 às 06:05". */
export function formatSyncStamp(date: Date): string {
  const parts = syncStampFormat.formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("day")}/${value("month")} às ${value("hour")}:${value("minute")}`;
}
