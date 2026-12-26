import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getCurrentSession } from "@/auth/session";
import type { AuthUser } from "@/auth/users";
import { assistantQuota, currentChat } from "@/assistant/history";
import { assistantEnabled } from "@/assistant/openai";
import { getTaskByCode, listActiveClientRefs } from "@/data";
import { parseWorkspaceFilter, parseWorkspaceView } from "./workspace-filter";
import { formatTodayTitle, todayKey } from "./_components/workspace/dates";
import { sliceTitle } from "./_components/workspace/todayCopy";
import { Workspace } from "./_components/workspace/Workspace";
import { WorkspaceLoading } from "./_components/workspace/WorkspaceLoading";
import { partReader } from "./workspace-parts";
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
  if (view === "chase") {
    base = ownerName ? `Cobrança para ${ownerName}` : "Cobrança";
  } else if (view === "topics") {
    base = "Assuntos parados";
  } else if (filter.overdue) {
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

/**
 * The session first, outside the Suspense: without one the answer is a redirect to the login, and not one byte of a
 * screen. Only then the frame goes out, saying it is loading, while the data is read (#167).
 */
export default async function Home({ searchParams }: { searchParams: SearchParams }) {
  // Always rendered per request: the page reads the database
  await connection();
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const params = await searchParams;
  const { taskCode } = parseWorkspaceFilter(params);
  return (
    <Suspense
      fallback={
        <WorkspaceLoading
          user={session.user}
          navView={parseWorkspaceView(params)}
          {...(taskCode ? { title: `Tarefa ${taskCode}` } : {})}
        />
      }
    >
      <SignedInWorkspace user={session.user} params={params} />
    </Suspense>
  );
}

async function SignedInWorkspace({ user, params }: { user: AuthUser; params: Awaited<SearchParams> }) {
  const { read, failed } = partReader();
  const [props, assistant] = await Promise.all([
    getWorkspaceProps(params, { userId: user.id, isAdmin: user.role === "admin" }),
    assistantEnabled() ? read("assistant", Promise.all([currentChat(user.id), assistantQuota(user.id)])) : null,
  ]);
  const [chat, quota] = assistant ?? [null, null];
  return (
    <Workspace
      key={user.id}
      initialChat={chat}
      initialQuota={quota}
      user={user}
      {...props}
      failedParts={[...props.failedParts, ...failed]}
    />
  );
}
