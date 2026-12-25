// The quick create bar, alone or in the task area, with the state the workspace would hold for it.
import { createElement, type ComponentProps } from "react";
import { QuickCreateBar } from "@/app/_components/workspace/QuickCreateBar";
import { useQuickCreate } from "@/app/_components/workspace/useQuickCreate";
import { useIsCompact } from "@/app/_components/workspace/useViewport";
import { WorkspaceTaskArea } from "@/app/_components/workspace/Workspace";
import { todayKey } from "@/app/_components/workspace/dates";

export function QuickCreateHarness({
  selectedClient,
  pageClientSlug,
  today,
  ...props
}: Omit<ComponentProps<typeof QuickCreateBar>, "quickCreate" | "today"> & { today?: string } & Parameters<
  typeof useQuickCreate
>[0]) {
  const quickCreate = useQuickCreate({ clients: props.clients, selectedClient, pageClientSlug });
  // Same choice the workspace makes: the open form of the dialog, or the one folded over the list below 1280 px.
  const isInDialog = !useIsCompact();
  return createElement(QuickCreateBar, { isInDialog, ...props, today: today ?? todayKey(), quickCreate });
}

export function TaskAreaHarness({
  pageClientSlug,
  ...props
}: Omit<ComponentProps<typeof WorkspaceTaskArea>, "quickCreate"> & { pageClientSlug: string | null }) {
  const quickCreate = useQuickCreate({
    clients: props.clients,
    selectedClient: props.selectedClient,
    pageClientSlug,
  });
  return createElement(WorkspaceTaskArea, { ...props, quickCreate });
}
