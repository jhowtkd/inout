import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { assistantQuota, currentChat } from "@/assistant/history";
import { assistantEnabled } from "@/assistant/openai";
import { getCurrentSession } from "@/auth/session";
import {
  getLastAgentRun,
  listActivityTypes,
  listAgentAlerts,
  listClients,
  listWorkstreams,
} from "@/data";
import { WorkspaceLoading } from "@/app/_components/workspace/WorkspaceLoading";
import { partReader } from "@/app/workspace-parts";
import type { AuthUser } from "@/auth/users";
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

  return (
    <Suspense fallback={<WorkspaceLoading user={session.user} navView="activityTypes" title="Tipos de atividade" />}>
      <ActivityTypes user={session.user} />
    </Suspense>
  );
}

/** Each part on its own, like the home page: one that fails says so and leaves the others whole (#167). */
async function ActivityTypes({ user }: { user: AuthUser }) {
  const { read, failed } = partReader();
  const [types, catalog, alerts, agentRun, assistant] = await Promise.all([
    read("activityTypes", listActivityTypes({ includeArchived: true })),
    read("catalog", Promise.all([listClients(), listWorkstreams()])),
    read("alerts", listAgentAlerts({ state: "open" })),
    read("agent", getLastAgentRun("meta_ads")),
    assistantEnabled() ? read("assistant", Promise.all([currentChat(user.id), assistantQuota(user.id)])) : null,
  ]);
  const [clients, workstreams] = catalog ?? [[], []];
  const [chat, quota] = assistant ?? [null, null];

  return (
    <ActivityTypesShell
      failedParts={[...failed]}
      user={user}
      types={types ?? []}
      clients={clients}
      workstreams={workstreams}
      alertCount={alerts?.length ?? null}
      agentRun={failed.has("agent") ? "failed" : agentRun}
      agentRunReadAt={new Date()}
      initialChat={chat}
      initialQuota={quota}
    />
  );
}
