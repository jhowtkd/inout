import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/auth/session";
import { assistantQuota, currentChat } from "@/assistant/history";
import { assistantEnabled } from "@/assistant/openai";
import { latestOverviewAt } from "@/assistant/overview";
import { Workspace } from "./_components/workspace/Workspace";
import { getWorkspaceProps } from "./workspace-props";

export const metadata = {
  title: "Minhas Tarefas · Inout",
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Always rendered per request: the page reads the database
  await connection();
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const params = await searchParams;
  const assistant = assistantEnabled();
  const [props, chat, quota, lastOverviewAt] = await Promise.all([
    getWorkspaceProps(params, { userId: session.user.id, isAdmin: session.user.role === "admin" }),
    assistant ? currentChat(session.user.id) : null,
    assistant ? assistantQuota(session.user.id) : null,
    latestOverviewAt(session.user.id),
  ]);
  return (
    <Workspace
      key={session.user.id}
      initialChat={chat}
      initialQuota={quota}
      lastOverviewAt={lastOverviewAt}
      user={session.user}
      {...props}
    />
  );
}
