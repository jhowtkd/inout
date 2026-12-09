import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/auth/session";
import { Workspace } from "./_components/workspace/Workspace";
import { getWorkspaceProps } from "./workspace-props";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Always rendered per request: the page reads the database
  await connection();
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const props = await getWorkspaceProps(await searchParams);

  return <Workspace user={session.user} {...props} />;
}
