import { connection } from "next/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getCurrentSession } from "@/auth/session";
import { assistantQuota, currentChat } from "@/assistant/history";
import { assistantEnabled } from "@/assistant/openai";
import { getTaskByCode, listActiveClientRefs } from "@/data";
import { parseWorkspaceFilter, parseWorkspaceView } from "./workspace-filter";
import { formatTodayTitle, todayKey } from "./_components/workspace/dates";
import { sliceTitle } from "./_components/workspace/todayCopy";
import { Workspace } from "./_components/workspace/Workspace";
import { getWorkspaceProps } from "./workspace-props";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Tab title from the address (#116): the view (or overdue list, or client) the URL names, so a reload,
 * a new tab or a landed navigation never shows "Tarefas" over another screen. The client lookup
 * is best-effort: without a name the workspace title effect still sets it after mount.
 */
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const params = await searchParams;
  const filter = parseWorkspaceFilter(params);
  const view = parseWorkspaceView(params);
  let ownerName: string | null = null;
  if (filter.clientSlug && (await getCurrentSession())) {
    try {
      ownerName = (await listActiveClientRefs()).find((client) => client.slug === filter.clientSlug)?.name ?? null;
    } catch {
      // No name available: keep the generic title; the client effect replaces it on mount.
    }
  }
  let base = "Tarefas";
  if (filter.overdue) {
    const scope = ownerName ?? (filter.otherClients ? "outros clientes" : null);
    base = scope ? `Atrasadas · ${scope}` : "Atrasadas";
  } else if (view === "tasks" && filter.behind) {
    base = sliceTitle(filter.behind, todayKey());
  } else if (view === "today") {
    base = formatTodayTitle(todayKey());
  } else if (view === "client") {
    base = ownerName ?? "Cliente";
  } else if (view === "clients") {
    base = "Clientes";
  } else if (view === "alerts") {
    base = "Alertas Preventivos do Agente";
  } else if (view === "director") {
    base = "Resumo Executivo · Diretoria";
  } else if (ownerName) {
    base = ownerName;
  }
  // The open task stands over whatever screen the rest of the address names
  if (filter.taskCode && (await getCurrentSession())) {
    try {
      base = `${(await getTaskByCode(filter.taskCode)).title} (${filter.taskCode})`;
    } catch {
      base = filter.taskCode;
    }
  }
  return { title: `${base} · Inout` };
}

export default async function Home({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  // Always rendered per request: the page reads the database
  await connection();
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const params = await searchParams;
  const assistant = assistantEnabled();
  const [props, chat, quota] = await Promise.all([
    getWorkspaceProps(params, { userId: session.user.id, isAdmin: session.user.role === "admin" }),
    assistant ? currentChat(session.user.id) : null,
    assistant ? assistantQuota(session.user.id) : null,
  ]);
  return (
    <Workspace
      key={session.user.id}
      initialChat={chat}
      initialQuota={quota}
      user={session.user}
      {...props}
    />
  );
}
