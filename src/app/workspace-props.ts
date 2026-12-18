import {
  getCompanionSummary,
  getLastAgentRun,
  listActivityTypes,
  listAdAccounts,
  listAgentAlerts,
  listClients,
  listWorkspaceTaskGroups,
  listWorkstreams,
} from "@/data";
import type {
  ActivityType,
  AdAccountWithBudgets,
  AgentAlertListItem,
  AgentAlertSeverity,
  AgentRun,
  ClientSummary,
  CompanionSummary,
  TaskStatusCounts,
  WorkspaceTask,
  Workstream,
} from "@/data/types";
import { parseWorkspaceFilter, parseWorkspaceView, type WorkspaceFilter, type WorkspaceView } from "./workspace-filter";

/** The props the home page hands to the workspace, built from the address and the database. */
export interface WorkspaceProps {
  clients: ClientSummary[];
  tasks: WorkspaceTask[];
  statusCounts: TaskStatusCounts;
  summary: CompanionSummary;
  activityTypes: ActivityType[];
  /** Every front, including archived ones (the client menu offers to unarchive them). */
  workstreams: Workstream[];
  /** Open agent alerts, critical first; the alerts view pages the other states on demand. */
  alerts: AgentAlertListItem[];
  /** Latest Meta Ads round, or null when the agent never ran. */
  agentRun: AgentRun | null;
  /** Every ad account; the client dialog filters its own. */
  adAccounts: AdAccountWithBudgets[];
  /** Worst open alert severity per client, for the side navigation dots. */
  clientAlertSeverity: Partial<Record<string, AgentAlertSeverity>>;
  /** The effective filter: the client slug is kept only when that client is still listed. */
  filter: WorkspaceFilter;
  /** The client slug from the address, before the lookup erases it when the client left the list. */
  pageClientSlug: string | null;
  /** Active view requested in the address (?visao=alertas|diretoria). */
  initialView: WorkspaceView;
}

const SEVERITY_RANK: Record<AgentAlertSeverity, number> = { critical: 0, warning: 1, info: 2 };

/** Worst open alert severity per client, used to color the sidebar status dots. */
export function buildClientAlertSeverity(
  alerts: readonly AgentAlertListItem[],
): Partial<Record<string, AgentAlertSeverity>> {
  const clientAlertSeverity: Partial<Record<string, AgentAlertSeverity>> = {};
  for (const alert of alerts) {
    if (alert.state !== "open" || !alert.clientId) continue;
    const current = clientAlertSeverity[alert.clientId];
    if (!current || SEVERITY_RANK[alert.severity] < SEVERITY_RANK[current]) {
      clientAlertSeverity[alert.clientId] = alert.severity;
    }
  }
  return clientAlertSeverity;
}

/**
 * Builds the workspace props for an address. When the address names a client that is no longer listed
 * (archived elsewhere), the task list keeps showing the unfiltered view, but the requested slug still travels
 * separately so the quick create bar knows the draft lost its destination instead of falling back to another
 * client.
 */
export async function getWorkspaceProps(
  searchParams: Record<string, string | string[] | undefined>,
): Promise<WorkspaceProps> {
  const filter = parseWorkspaceFilter(searchParams);

  const clients = await listClients();
  const selectedClient = filter.clientSlug ? (clients.find((client) => client.slug === filter.clientSlug) ?? null) : null;

  const [taskGroups, summary, activityTypes, workstreams, alerts, agentRun, adAccounts] = await Promise.all([
    listWorkspaceTaskGroups({
      ...(selectedClient ? { clientId: selectedClient.id } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.workstreamId ? { workstreamId: filter.workstreamId } : {}),
      ...(filter.search ? { search: filter.search } : {}),
    }),
    // Only the open count and the first deadline warnings: the open tasks themselves stay on the server
    getCompanionSummary(),
    listActivityTypes(),
    listWorkstreams(undefined, { includeArchived: true }),
    listAgentAlerts({ state: "open" }),
    getLastAgentRun("meta_ads"),
    listAdAccounts(),
  ]);

  const clientAlertSeverity = buildClientAlertSeverity(alerts);

  return {
    clients,
    tasks: taskGroups.tasks,
    statusCounts: taskGroups.statusCounts,
    summary,
    activityTypes,
    workstreams,
    alerts,
    agentRun,
    adAccounts,
    clientAlertSeverity,
    filter: { ...filter, clientSlug: selectedClient?.slug ?? null },
    pageClientSlug: filter.clientSlug,
    initialView: parseWorkspaceView(searchParams),
  };
}
