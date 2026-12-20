// The quick create bar, alone or in the task area, with the state the workspace would hold for it.
import { createElement, type ComponentProps } from "react";
import { QuickCreateBar } from "@/app/_components/workspace/QuickCreateBar";
import { useQuickCreate } from "@/app/_components/workspace/useQuickCreate";
import { WorkspaceTaskArea } from "@/app/_components/workspace/Workspace";

export function QuickCreateHarness({
  selectedClient,
  pageClientSlug,
  ...props
}: Omit<ComponentProps<typeof QuickCreateBar>, "quickCreate"> & Parameters<typeof useQuickCreate>[0]) {
  const quickCreate = useQuickCreate({ clients: props.clients, selectedClient, pageClientSlug });
  return createElement(QuickCreateBar, { ...props, quickCreate });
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
