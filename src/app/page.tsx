import { connection } from "next/server";
import { Workspace } from "./_components/workspace/Workspace";
import { getWorkspaceProps } from "./workspace-props";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Always rendered per request: the page reads the database
  await connection();
  const props = await getWorkspaceProps(await searchParams);

  return <Workspace {...props} />;
}
