// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import type { ActivityType } from "@/data/types";
import { press } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const reorder = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions", () => ({ reorderActivityTypesAction: reorder }));

const success = { ok: true, data: null };
let host: HTMLElement;
let root: Root;

async function render(active: string, archived = "") {
  const types = [...active, ...archived].map((name, position): ActivityType => ({
    id: name, name, position, area: "service", skipsInternalReview: false, isUmbrella: false,
    archivedAt: archived.includes(name) ? new Date() : null, createdAt: new Date(), updatedAt: new Date(),
  }));
  await act(async () => root.render(createElement(ToastViewport, { isTopLayer: false },
    createElement(ActivityTypesManager, { types }))));
}

function check(order: string, pending: boolean) {
  const rows = host.querySelectorAll('button[aria-label^="Descer "]');
  expect([...rows].map((row) => row.getAttribute("aria-label")!.slice(7)).join("")).toBe(order);
  expect(host.textContent?.includes("Salvar ordem")).toBe(pending);
}

beforeEach(async () => {
  reorder.mockReset().mockResolvedValue(success);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await render("ABC");
  await press("Descer A");
  check("BAC", true);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("appends a created type and saves the visible order", async () => {
  await render("ABCD");
  check("BACD", true);
  await press("Salvar ordem");
  expect(reorder).toHaveBeenCalledExactlyOnceWith(["B", "A", "C", "D"]);
  await render("BACD");
  check("BACD", false);
});

it("removes only the archived type from the pending save", async () => {
  await render("AB", "C");
  check("BA", true);
  await press("Salvar ordem");
  expect(reorder).toHaveBeenCalledExactlyOnceWith(["B", "A"]);
});

it("appends a restored type even when the server puts it in the middle", async () => {
  await render("ABC", "D");
  await render("ADBC");
  check("BACD", true);
  await press("Subir D");
  check("BADC", true);
  await press("Salvar ordem");
  expect(reorder).toHaveBeenCalledExactlyOnceWith(["B", "A", "D", "C"]);
});

it("forgets the old position across archive and restore", async () => {
  await press("Subir C");
  await render("AB", "C");
  await render("ACB");
  check("BAC", true);
});

it("follows the server once archiving removes the only difference", async () => {
  await render("AC", "B");
  check("AC", false);
  await render("CA", "B");
  check("CA", false);
});

it("follows the server after moving back to the original order", async () => {
  await press("Subir A");
  check("ABC", false);
  await render("CAB");
  check("CAB", false);
});

it("shows a network error and retries the same pending order", async () => {
  reorder.mockRejectedValueOnce(new Error("offline"));
  await press("Salvar ordem");
  expect(document.body.textContent).toContain("Não foi possível falar com o servidor. Tente de novo.");
  check("BAC", true);
  await press("Salvar ordem");
  expect(reorder.mock.calls).toEqual([[["B", "A", "C"]], [["B", "A", "C"]]]);
  await render("BAC");
  check("BAC", false);
});

for (const [move, expected] of [["Descer A", "BCA"], ["Subir A", "ABC"]] as const) {
  it(`keeps a move to ${expected} made while saving BAC`, async () => {
    const save = Promise.withResolvers<typeof success>();
    reorder.mockReturnValueOnce(save.promise);
    await press("Salvar ordem");
    await press(move);
    await act(async () => save.resolve(success));
    await render("BAC");
    check(expected, true);
    await press("Salvar ordem");
    expect(reorder).toHaveBeenLastCalledWith([...expected]);
  });
}
