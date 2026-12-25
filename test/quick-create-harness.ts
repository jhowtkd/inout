// The quick create bar with the state the workspace would hold for it.
import { createElement, type ComponentProps } from "react";
import { QuickCreateBar } from "@/app/_components/workspace/QuickCreateBar";
import { useQuickCreate } from "@/app/_components/workspace/useQuickCreate";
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
  return createElement(QuickCreateBar, { ...props, today: today ?? todayKey(), quickCreate });
}
