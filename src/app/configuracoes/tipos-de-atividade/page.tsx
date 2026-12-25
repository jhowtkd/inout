import { connection } from "next/server";
import { redirect } from "next/navigation";
import { buildClientAlertSeverity } from "@/app/workspace-props";
import { assistantQuota, currentChat } from "@/assistant/history";
import { assistantEnabled } from "@/assistant/openai";
import { getCurrentSession } from "@/auth/session";
import {
  getCompanionSummary,
  getLastAgentRun,
  listActivityTypes,
  listAgentAlerts,
  listClients,
  listWorkstreams,
} from "@/data";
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

  const assistant = assistantEnabled();
  const [types, clients, workstreams, summary, alerts, agentRun, chat, quota] = await Promise.all([
    listActivityTypes({ includeArchived: true }),
    listClients(),
    listWorkstreams(),
    getCompanionSummary(),
    listAgentAlerts({ state: "open" }),
    getLastAgentRun("meta_ads"),
    assistant ? currentChat(session.user.id) : null,
    assistant ? assistantQuota(session.user.id) : null,
  ]);

  return (
    <ActivityTypesShell
      user={session.user}
      types={types}
      clients={clients}
      workstreams={workstreams}
      openTaskCount={summary.openRootTaskCount ?? summary.openTaskCount}
      alertCount={alerts.length}
      clientAlertSeverity={buildClientAlertSeverity(alerts)}
      agentRun={agentRun}
      agentRunReadAt={new Date()}
      initialChat={chat}
      initialQuota={quota}
    />
  );
}
