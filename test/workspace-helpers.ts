import { act } from "react";
import type { ClientSummary, TaskWithDetails } from "@/data/types";

export const client: ClientSummary = {
  id: "client-id",
  name: "Loja",
  slug: "loja",
  channel: "other",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  openTaskCount: 0,
  totalTaskCount: 0,
  connectedAdAccountCount: 0,
};

export const task: TaskWithDetails = {
  id: "task-id",
  number: 1,
  code: "IN-1",
  clientId: client.id,
  client,
  assigneeId: null,
  parentId: null,
  activityTypeId: null,
  workstreamId: null,
  title: "Tarefa",
  description: null,
  status: "todo",
  priority: "normal",
  source: "manual",
  dueAt: null,
  copyUrl: null,
  kvUrl: null,
  creativeUrl: null,
  landingPageUrl: null,
  position: 0,
  externalRef: null,
  externalSyncedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  activityType: null,
  workstream: null,
  children: [],
  derivedStatus: null,
  events: [],
};

export const failure = { ok: false, error: "Falha na ação", fieldErrors: {} } as const;

export function openDialog() {
  return document.querySelector<HTMLDialogElement>('dialog[open][role="alertdialog"]');
}

export function currentDialog() {
  const dialog = openDialog();
  if (!dialog) throw new Error("Expected an open confirmation");
  return dialog;
}

export function buttonLabels(dialog: HTMLDialogElement) {
  return [...dialog.querySelectorAll("button")].map((button) => button.textContent.trim());
}

export async function press(label: string, scope: ParentNode = document) {
  const button = [...scope.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find(
    (item) => item.textContent.trim() === label || item.getAttribute("aria-label") === label,
  );
  if (!button) throw new Error(`Control not found: ${label}`);
  await act(async () => {
    button.focus();
    button.click();
  });
}
