import type { RefusedRow } from "./csv";
import type { PeopleRefusal } from "./people";

export interface ImportReport {
  dryRun: boolean;
  records: number;
  clients: { created: string[]; found: string[] };
  workstreams: { created: string[]; found: string[] };
  usersCreated: number;
  tasks: { created: number; updated: number; kept: string[] };
  unknownStatuses: Record<string, number>;
  flattened: string[];
  inheritedDifferences: string[];
  missingUsers: Record<string, number>;
  refused: RefusedRow[];
  refusedPeople: PeopleRefusal[];
}

// Only the report, never a CSV row, database object or error, reaches either output.
export function formatReport(report: ImportReport): string {
  const list = (items: string[]) => items.length + (items.length ? " — " + items.map(item => JSON.stringify(item)).join(", ") : "");
  const counts = (items: Record<string, number>) =>
    Object.entries(items).map(([name, count]) => JSON.stringify(name) + ": " + count).join(", ") || "0";
  const { tasks, clients, workstreams } = report;
  return [
    "Importação ClickUp — " + (report.dryRun ? "ensaio (sem gravar)" : "confirmada"),
    "Registros: " + report.records,
    "Clientes criados: " + list(clients.created),
    "Clientes encontrados: " + list(clients.found),
    "Frentes criadas: " + list(workstreams.created),
    "Frentes encontradas: " + list(workstreams.found),
    "Usuários criados: " + report.usersCreated,
    "Tarefas criadas: " + tasks.created + "; atualizadas: " + tasks.updated,
    "Mantidas, editadas no Hub: " + list(tasks.kept),
    "Status desconhecidos: " + counts(report.unknownStatuses),
    "Hierarquia achatada: " + list(report.flattened),
    "Cliente ou frente divergente (herdado do pai): " + list(report.inheritedDifferences),
    "Responsáveis sem usuário: " + counts(report.missingUsers),
    "Linhas recusadas: " + report.refused.length,
    ...report.refused.map(row => "  Registro " + row.record + (row.id ? " (" + row.id + ")" : "") + ": " + row.reason),
    "Linhas de pessoas recusadas: " + report.refusedPeople.length,
    ...report.refusedPeople.map(row => "  Registro " + row.record + ": " + row.reason),
  ].join("\n");
}
