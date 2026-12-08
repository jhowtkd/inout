import { connection } from "next/server";
import { getCompanionSummary, listClients, listTasks } from "@/data";
import { Workspace } from "./_components/workspace/Workspace";
import { parseWorkspaceFilter } from "./workspace-filter";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Always rendered per request: the page reads the database
  await connection();
  const filter = parseWorkspaceFilter(await searchParams);

  const clients = await listClients();
  const selectedClient = filter.clientSlug ? (clients.find((client) => client.slug === filter.clientSlug) ?? null) : null;

  const [tasks, summary] = await Promise.all([
    listTasks({
      ...(selectedClient ? { clientId: selectedClient.id } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.search ? { search: filter.search } : {}),
    }),
    // Only the open count and the first deadline warnings: the open tasks themselves stay on the server
    getCompanionSummary(),
  ]);

  return (
    <Workspace
      clients={clients}
      tasks={tasks}
      summary={summary}
      filter={{ ...filter, clientSlug: selectedClient?.slug ?? null }}
    />
  );
}
