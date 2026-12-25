// Interface wording (pt-BR) of "Clientes" (#177). Presentation only: every number comes from getClientsOverview.
import type { ClientListRow, ClientReason, ClientsOverview } from "@/data/types";
import { foldForSearch } from "@/search-text";
import { alertsTitle } from "./alertPhrases";
import { formatDayKeyPlain, toDayKey } from "./dates";
import { formatCount, plural } from "./labels";
import { whenIs } from "./todayCopy";

const START_HERE = ["Nenhum pede atenção agora.", "Comece por este.", "Comece por estes dois.", "Comece por estes três."];

/** The line under the title: how many there are and where to begin. */
export function clientsSentence({ clients, start }: ClientsOverview): string {
  if (clients.length === 0) return "Nenhum cliente cadastrado ainda.";
  const active = clients.filter(({ archivedAt }) => !archivedAt).length;
  if (active === 0) return "Nenhum cliente ativo: todos estão arquivados.";
  const howMany = active === 1 ? "É um só." : `São ${formatCount(active)}.`;
  const where = active === 1 && start.length === 1 ? "Ele pede atenção." : START_HERE[start.length];
  return `${howMany} ${where}`;
}

/** Why the client is there, in one phrase; late is a fact in neutral words. */
export function startReason(reason: ClientReason, today: string): string {
  if (reason.kind === "alert") return alertsTitle(reason.alerts);
  if (reason.kind === "urgent_late") return `${reason.title} é urgente e atrasou`;
  const day = toDayKey(reason.dueAt);
  return `${reason.title} vence ${day === today ? "hoje" : whenIs(day, today)}`;
}

/** The deadline behind the reason; an alert has none. */
export function startDate(reason: ClientReason, today: string): string | null {
  return reason.kind === "alert" ? null : formatDayKeyPlain(toDayKey(reason.dueAt), today);
}

const CONNECTORS = new Set(["a", "as", "da", "das", "de", "do", "dos", "e", "o", "os"]);

/** Two letters for the mark of a client: the first and the last word of the name. */
export function clientInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const meaningful = words.filter((word) => !CONNECTORS.has(word.toLocaleLowerCase("pt-BR")));
  const [first = "", ...others] = meaningful.length > 0 ? meaningful : words;
  return `${[...first][0] ?? ""}${[...(others.at(-1) ?? "")][0] ?? ""}`.toLocaleUpperCase("pt-BR");
}

/** How many the list shows, the archived ones apart: the line under the title counts only the active ones. */
export function countSentence(active: number, archived: number, isSearch: boolean): string {
  if (isSearch) return plural(active + archived, "cliente encontrado", "clientes encontrados");
  if (archived === 0) return plural(active, "cliente", "clientes");
  if (active === 0) return plural(archived, "cliente arquivado", "clientes arquivados");
  return `${plural(active, "ativo", "ativos")} e ${plural(archived, "arquivado", "arquivados")}`;
}

export function openTasksLabel(count: number, isAgencyWide: boolean): string {
  if (isAgencyWide) return count === 0 ? "Nenhuma tarefa aberta" : plural(count, "tarefa aberta", "tarefas abertas");
  return count === 0 ? "Nenhuma tarefa sua" : plural(count, "tarefa sua", "tarefas suas");
}

/** The clients whose name has the text, accents and case aside; no text brings all of them. */
export function findClients(clients: readonly ClientListRow[], text: string): ClientListRow[] {
  const query = foldForSearch(text.trim());
  return clients.filter(({ name }) => foldForSearch(name).includes(query));
}
