import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST, type AskResult } from "@/app/api/assistant/ask/route";
import { newChatAction, quotaAction } from "@/app/assistant-actions";
import { currentChat, reserve } from "@/assistant/history";
import { generate } from "@/assistant/loop";
import { assistantEnabled, responsesClient } from "@/assistant/openai";
import { createSession } from "@/auth/session";
import { getDb } from "@/db/client";
import { assistantMessages, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { stubTestAuthEnv, TEST_AUTH_ENV } from "./fixtures";

let token = "";
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: token }) }) }));
const marker = randomUUID();
const screen = { client: "alfa", front: randomUUID() };
const input = { question: "Tem algum alerta aberto?", screen, id: null };
const query = { ...input, userId: randomUUID(), model: "fake", effort: "medium", history: [] };
const call = (name = "open_alerts", args = "{}") => ({
  type: "function_call", call_id: "call_1", name, arguments: args,
});
const message = (text: string) => ({ type: "message", content: [{ type: "output_text", text }] });
const reply = (...output: object[]) => Response.json({
  status: "completed", output, usage: { input_tokens: 10, output_tokens: 3 },
});

function request(body: string, origin: string = TEST_AUTH_ENV.APP_URL) {
  return POST(new Request(TEST_AUTH_ENV.APP_URL + "/api/assistant/ask", {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body,
  }));
}

async function postQuestion(input: unknown): Promise<AskResult> {
  const response = await request(JSON.stringify(input));
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json();
}

async function login() {
  const [user] = await getDb().db.insert(users).values({ name: "Pessoa Um", email: "um@example.com" }).returning();
  token = (await createSession(user.id, TEST_AUTH_ENV.GOOGLE_ALLOWED_DOMAIN)).token;
  return user.id;
}

beforeAll(() => setupAgentTestDb("chat"));
beforeEach(() => {
  token = "";
  stubTestAuthEnv();
  vi.stubEnv("OPENAI_API_KEY", marker);
  vi.stubEnv("OPENAI_MODEL", "");
  vi.stubEnv("OPENAI_REASONING_EFFORT", "");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(teardownAgentTestDb);

it("recusa sem sessão ou sem chave, inclusive Nova conversa", async () => {
  expect((await request(JSON.stringify(input))).status).toBe(401);
  expect((await postQuestion(input)).error).toMatch(/autenticado/);
  await expect(quotaAction()).rejects.toThrow(/autenticado/);
  expect(await newChatAction()).toMatchObject({ error: expect.stringMatching(/autenticado/) });
  await login();
  vi.stubEnv("OPENAI_API_KEY", " ");
  expect(assistantEnabled()).toBe(false);
  expect((await postQuestion(input)).error).toBe("Assistente não configurado");
  expect(await newChatAction()).toMatchObject({ error: "Assistente não configurado" });
});

it("recusa origem diferente, JSON inválido e corpo excessivo antes de gastar cota", async () => {
  await login();
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  const body = JSON.stringify(input);
  expect((await request(body, "https://outra.example.test")).status).toBe(403);
  expect((await request(body, "")).status).toBe(403);
  expect((await request("{")).status).toBe(400);
  expect((await request(" ".repeat(16_384) + body)).status).toBe(400);
  expect(await quotaAction()).toEqual({ limit: 30, remaining: 30, resetAt: null });
  expect(send).not.toHaveBeenCalled();
});

it("envia filtros e resultado ao modelo falso, guarda só auditoria e isola as conversas", async () => {
  const owner = await login();
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(reply(call()))
    .mockResolvedValueOnce(reply(message("Não encontrei alertas abertos.")));
  vi.stubGlobal("fetch", send);
  expect((await postQuestion({ ...input, question: "x".repeat(2001) })).error).toBeTruthy();
  const result = await postQuestion(input);
  if (!result.id) throw new Error("sem resposta");
  expect(result.answer).toBe("Não encontrei alertas abertos.");
  expect(result.quota).toEqual({ limit: 30, remaining: 29, resetAt: null });
  expect(send).toHaveBeenCalledTimes(2);
  const [url, options] = send.mock.calls[1];
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(options).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
  const body = JSON.parse(String(options?.body));
  expect(body).toMatchObject({ model: "gpt-6-luna", reasoning: { effort: "medium" }, store: false });
  expect(JSON.parse(body.input[0].content).tela).toEqual(screen);
  expect(body.input.at(-1)).toMatchObject({ type: "function_call_output", call_id: "call_1" });
  expect(JSON.parse(body.input.at(-1).output)).toEqual({ total: 0, items: [] });
  const [row] = await getDb().db.select().from(assistantMessages);
  expect(row).toMatchObject({
    question: input.question, answer: result.answer, model: body.model, durationMs: expect.any(Number),
    inputTokens: 20, outputTokens: 6, error: null,
  });
  expect(row.tools).toEqual([{ name: "open_alerts", arguments: "{}" }]);
  expect(JSON.stringify([row, body, result])).not.toContain(marker);
  expect((await currentChat(owner)).turns).toHaveLength(1);
  const previous = token;
  const other = await login();
  expect((await currentChat(other)).turns).toEqual([]);
  expect((await postQuestion({ ...input, id: result.id })).error).toMatch(/indisponível/);
  expect(send).toHaveBeenCalledTimes(2);
  token = previous;
  send.mockResolvedValueOnce(reply(message("Não há alertas para listar.")));
  await postQuestion({ ...input, question: "Quais?", id: result.id });
  const followup = JSON.parse(String(send.mock.calls[2][1]?.body));
  expect(followup.input.slice(0, 2)).toEqual([
    { role: "user", content: input.question }, { role: "assistant", content: result.answer },
  ]);
  expect(followup.input).toHaveLength(3);
  expect(await newChatAction()).toHaveProperty("id");
  expect((await currentChat(owner)).turns).toEqual([]);
});

it("soma no banco o consumo da rodada incompleta sem aproveitar a saída parcial", async () => {
  await login();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(reply(call("today")))
    .mockResolvedValueOnce(Response.json({
      status: "incomplete", output: [message("Texto parcial"), call("open_alerts")],
      usage: { input_tokens: 17, output_tokens: 4096 },
    }));
  vi.stubGlobal("fetch", send);
  const result = await postQuestion(input);
  if (!result.id) throw new Error("sem conversa");
  expect(result.error).toMatch(/Não consegui responder/);
  const [row] = await getDb().db.select().from(assistantMessages)
    .where(eq(assistantMessages.conversationId, result.id));
  expect(row).toMatchObject({
    inputTokens: 27, outputTokens: 4099, error: result.error, answer: null,
    tools: [{ name: "today", arguments: "{}" }],
  });
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.stringify([row, result, log.mock.calls])).not.toContain("Texto parcial");
});

it("reserva só 30 na janela móvel, mesmo em paralelo e trocando de conversa", async () => {
  const user = await login();
  const chat = await newChatAction();
  if (!chat.id) throw new Error();
  const attempts = await Promise.all(Array.from({ length: 31 }, () => reserve(user, chat.id, "Teste", "fake")));
  expect(attempts.filter(t => t.error)).toHaveLength(1);
  const next = await newChatAction();
  if (!next.id) throw new Error();
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(message("OK")));
  vi.stubGlobal("fetch", send);
  const ask = () => postQuestion({ ...input, id: next.id });
  expect(await ask()).toMatchObject({
    error: expect.stringMatching(/30 perguntas por hora/),
    quota: { limit: 30, remaining: 0, resetAt: expect.any(String) },
  });

  const id = attempts.find(t => t.messageId)?.messageId;
  if (!id) throw new Error("sem reserva");
  const ageReservation = (minutes: number) => getDb().db.update(assistantMessages)
    .set({ createdAt: sql`now() - make_interval(mins => ${minutes})` })
    .where(eq(assistantMessages.id, id));
  await ageReservation(59);
  expect((await ask()).error).toMatch(/30 perguntas por hora/);
  await ageReservation(61);
  expect(await quotaAction()).toEqual({ limit: 30, remaining: 1, resetAt: null });
  expect(await ask()).toMatchObject({
    answer: "OK",
    error: null,
    quota: { limit: 30, remaining: 0, resetAt: expect.any(String) },
  });
  expect(await ask()).toMatchObject({
    error: expect.stringMatching(/30 perguntas por hora/),
    quota: { limit: 30, remaining: 0, resetAt: expect.any(String) },
  });
  expect(send).toHaveBeenCalledTimes(1);
});

it("devolve argumento inválido ao modelo, só com os últimos cinco pares anteriores", async () => {
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(reply(call("today", '{"extra":true}')))
    .mockResolvedValueOnce(reply(message("OK")));
  const history = Array.from({ length: 7 }, (_, i) => ({ question: String(i), answer: "Teste" }));
  const result = await generate({ ...query, history }, responsesClient(marker, send));
  expect(result.answer).toBe("OK");
  const body = JSON.parse(String(send.mock.calls[1][1]?.body));
  expect(body.input[0].content).toBe("2");
  expect(JSON.parse(body.input.at(-1).output).error).toMatch(/inválidos/);
});

it("para após seis rodadas e cancela a consulta lenta", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const send = vi.fn<typeof fetch>(async () => reply(call("today")));
  const result = await generate(query, responsesClient(marker, send));
  expect(result.tools).toHaveLength(6);
  expect(result.error).toBeTruthy();
  expect(JSON.parse(String(send.mock.calls[6][1]?.body)).tool_choice).toBe("none");
  const slow = vi.fn<typeof fetch>(() => new Promise(() => {}));
  expect((await generate(query, responsesClient(marker, slow), 10)).error).toMatch(/demorou/);
  expect(slow.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(log).toHaveBeenCalledTimes(2);
});

it("recusa outro host e não expõe erros, texto ou chave ecoada", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const send = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error(marker + input.question))
    .mockResolvedValueOnce(reply(message(marker)));
  const bad = responsesClient(marker, send, "https://example.com/v1/responses");
  await expect(bad({}, new AbortController().signal)).rejects.toThrow("Falha na consulta");
  expect(send).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", send);
  const owner = await login();
  const first = await postQuestion(input);
  if (!first.id) throw new Error();
  const second = await postQuestion({ ...input, id: first.id });
  expect(first.error).toBeTruthy();
  expect(second.error).toBeTruthy();
  expect(JSON.stringify([first, second, log.mock.calls])).not.toContain(input.question);
  expect(JSON.stringify([first, second, log.mock.calls, await currentChat(owner)])).not.toContain(marker);
  expect((await currentChat(owner)).turns[0].error).toBe(first.error);
});
