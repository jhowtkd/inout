import { connection } from "next/server";
import { redirect } from "next/navigation";
import { buildClientAlertSeverity } from "@/app/workspace-props";
import { getCurrentSession } from "@/auth/session";
import { getCompanionSummary, listActivityTypes, listAgentAlerts, listClients } from "@/data";
import { ActivityTypesShell } from "./ActivityTypesShell";

export const metadata = {
  title: "Tipos de atividade · Inout",
};

export default async function ActivityTypesPage() {
  // Always rendered per request: the page reads the database
  await connection();
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.user.role !== "admin") redirect("/");

  const [types, clients, summary, alerts] = await Promise.all([
    listActivityTypes({ includeArchived: true }),
    listClients(),
    getCompanionSummary(),
    listAgentAlerts({ state: "open" }),
  ]);

  return (
    <ActivityTypesShell
      user={session.user}
      types={types}
      clients={clients}
      openTaskCount={summary.openRootTaskCount ?? summary.openTaskCount}
      alertCount={alerts.length}
      clientAlertSeverity={buildClientAlertSeverity(alerts)}
    />
  );
}
