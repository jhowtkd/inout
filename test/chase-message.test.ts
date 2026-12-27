import { describe, expect, it } from "vitest";
import { chaseMessage, chaseLink } from "@/app/_components/workspace/chaseMessage";

const first = { title: "Campanha", items: "Arte e texto", deadline: "03/02", budget: "Dado interno" };
const second = { title: "Loja", items: "Foto", deadline: "05/02", alert: "Dado interno" };

describe.each(["whatsapp", "email"] as const)("mensagem de cobrança por %s", (channel) => {
  const email = channel === "email";
  it.each([false, true])("texto normal exato (singular: %s)", (one) => {
    const result = chaseMessage(one ? [first] : [first, second], channel, "normal");
    expect(result).toEqual({
      subject: email ? (one ? "Um assunto para vocês responderem" : "Dois assuntos para vocês responderem") : "",
      body: (email ? "Olá" : "Oi") + ", tudo bem? " +
        (one ? "Um assunto precisa" : "Dois assuntos precisam") + " do retorno de vocês para andar:\n\n" +
        "1. Campanha: Arte e texto (prazo era 03/02)" + (one ? "" : "\n2. Loja: Foto (prazo era 05/02)") +
        "\n\n" + (one ? "Se ele" : "Se algum deles") + " não vale mais, é só me avisar que eu encerro.",
    });
  });
  it.each([false, true])("texto formal exato (singular: %s)", (one) => {
    expect(chaseMessage(one ? [first] : [first, second], channel, "formal")).toEqual({
      subject: email ? (one ? "Um assunto aguarda o retorno de vocês" : "Dois assuntos aguardam o retorno de vocês") : "",
      body: (email ? "Prezados,\n\n" : "Olá. ") + "Para dar sequência ao trabalho, precisamos do retorno de vocês em " +
        (one ? "um assunto:" : "dois assuntos:") +
        "\n\n1. Campanha: Arte e texto (prazo era 03/02)" + (one ? "" : "\n2. Loja: Foto (prazo era 05/02)") +
        "\n\n" + (one ? "Caso ele" : "Caso algum deles") + " não seja mais necessário, basta nos avisar para que possamos encerrá-lo.",
    });
  });
});

it("escreve até onze por extenso e não prepara texto sem seleção", () => {
  expect(chaseMessage([], "email", "normal")).toEqual({ subject: "", body: "" });
  expect(chaseMessage(Array(11).fill(first), "email", "normal").subject).toBe("Onze assuntos para vocês responderem");
  expect(chaseMessage(Array(12).fill(first), "email", "formal").subject).toBe("12 assuntos aguardam o retorno de vocês");
});

describe.each(["whatsapp", "email"] as const)("link sem destinatário por %s", (channel) => {
  it("preserva o texto e corta só acima do limite do endereço codificado", () => {
    const subject = "Ação & # % + 😀";
    const body = subject + "\nOutra linha";
    const url = new URL(chaseLink(channel, { subject, body })!);
    const email = channel === "email";
    expect(url.href.split("?")[0]).toBe(email ? "mailto:" : "https://wa.me/");
    expect([...url.searchParams]).toEqual(email
      ? [["subject", subject], ["body", subject + "\r\nOutra linha"]]
      : [["text", body]]);
    const fill = "x".repeat((email ? 1800 : 3600) - url.href.length);
    expect(chaseLink(channel, { subject, body: body + fill })).toBe(url.href + fill);
    expect(chaseLink(channel, { subject, body: body + fill + "x" })).toBeNull();
  });
});

it("encodes emoji and replaces lone surrogates without toWellFormed", () => {
  const method = String.prototype.toWellFormed;
  try {
    Object.defineProperty(String.prototype, "toWellFormed", { value: undefined });
    expect(chaseLink("whatsapp", { subject: "", body: "😀\ud800" })).toBe("https://wa.me/?text=%F0%9F%98%80%EF%BF%BD");
  } finally {
    Object.defineProperty(String.prototype, "toWellFormed", { value: method });
  }
});
