import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NoTasksState } from "@/app/_components/workspace/EmptyStates";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

describe("NoTasksState", () => {
  it("does not promise the page client as the Enter destination", () => {
    const html = renderToStaticMarkup(createElement(NoTasksState, { clientName: "Padaria Aurora" }));
    // The guidance points at the bar, where the draft destination is shown, instead of naming the page client.
    expect(html).toContain("confira o destino na barra");
    expect(html).toContain("se o seletor estiver vazio, escolha um cliente");
    expect(html).toContain('do cliente mostrado na barra');
    // The page client is never named as where Enter will create the task.
    expect(html).not.toContain("Padaria Aurora");
    expect(html).not.toContain('em "A fazer" de');
  });

  it("gives the same bar guidance without a page client", () => {
    const html = renderToStaticMarkup(createElement(NoTasksState, { clientName: null }));
    expect(html).toContain("confira o destino na barra");
    expect(html).toContain("se o seletor estiver vazio, escolha um cliente");
  });
});
