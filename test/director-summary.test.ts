import { randomInt } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { inArray, like } from "drizzle-orm";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccountDaily, adAccounts, agentAlerts, clients } from "@/db/schema";
import {
  createAdAccount,
  createClient,
  DataError,
  getDirectorSummary,
  setAccountBudgetForMonth,
  updateAdAccount,
  updateClient,
} from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

async function cleanup() {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  const ownAccounts = db.select({ id: adAccounts.id }).from(adAccounts).where(inArray(adAccounts.clientId, ownClients));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await db.delete(adAccountDaily).where(inArray(adAccountDaily.adAccountId, ownAccounts));
  await db.delete(adAccounts).where(inArray(adAccounts.id, ownAccounts));
  await fx.cleanup();
}

afterEach(cleanup);
afterAll(() => closeSharedDb());

let externalSequence = 0;

function externalId(): string {
  externalSequence += 1;
  return String(randomInt(10_000_000, 99_999_999)) + String(randomInt(10_000_000, 99_999_999));
}

async function newClient(label = "Cliente") {
  return createClient({ name: fx.name(label), slug: fx.slug() });
}

async function newAccount(clientId: string, overrides: { platform?: "meta" | "google"; name?: string } = {}) {
  return createAdAccount({
    clientId,
    platform: overrides.platform ?? "meta",
    externalAccountId: externalId(),
    name: overrides.name ?? `Conta ${externalSequence}`,
  });
}

async function storeDay(accountId: string, day: string, spendCents: number) {
  await getDb().db.insert(adAccountDaily).values({
    adAccountId: accountId,
    day,
    spendCents,
    collectedAt: new Date("2026-12-17T12:00:00.000Z"),
  });
}

function findRow(summary: Awaited<ReturnType<typeof getDirectorSummary>>, accountId: string) {
  const found = summary.accounts.find((account) => account.accountId === accountId);
  if (!found) throw new Error(`conta ${accountId} ausente do resumo`);
  return found;
}

describe("getDirectorSummary", () => {
  it("reads month spend only through yesterday, the planned budget of the month and the expected pace", async () => {
    const client = await newClient("Aurora");
    const account = await newAccount(client.id, { name: "Meta Principal" });
    await setAccountBudgetForMonth(account.id, "2026-11", 999_900);
    await setAccountBudgetForMonth(account.id, "2026-12", 3_100_000);
    await setAccountBudgetForMonth(account.id, "2027-01", 700_000);
    await storeDay(account.id, "2026-11-30", 999_999);
    await storeDay(account.id, "2026-12-01", 100_000);
    await storeDay(account.id, "2026-12-16", 200_000);
    await storeDay(account.id, "2026-12-17", 777_777);
    await storeDay(account.id, "2026-12-18", 888_888);

    const summary = await getDirectorSummary("2026-12-17");
    expect(summary).toMatchObject({
      month: "2026-12",
      through: "2026-12-16",
      elapsedDays: 16,
      monthDays: 31,
    });
    expect(findRow(summary, account.id)).toEqual({
      accountId: account.id,
      accountName: "Meta Principal",
      clientId: client.id,
      clientName: client.name,
      clientSlug: client.slug,
      platform: "meta",
      spendCents: 300_000,
      asOf: "2026-12-16",
      budgetCents: 3_100_000,
      expectedCents: 1_600_000,
      paceTolerancePct: 10,
      paceMinDiffCents: 20_000,
    });
  });

  it("keeps an account without stored rows as no data and a stored zero day as observed zero", async () => {
    const client = await newClient("Zero");
    const missing = await newAccount(client.id, { name: "Sem linhas" });
    const zero = await newAccount(client.id, { name: "Zero observado" });
    await setAccountBudgetForMonth(missing.id, "2026-12", 500_000);
    await setAccountBudgetForMonth(zero.id, "2026-12", 200_000);
    await storeDay(zero.id, "2026-12-05", 0);

    const summary = await getDirectorSummary("2026-12-17");
    expect(findRow(summary, missing.id)).toMatchObject({
      spendCents: null,
      asOf: null,
      budgetCents: 500_000,
      expectedCents: 258_065,
    });
    expect(findRow(summary, zero.id)).toMatchObject({
      spendCents: 0,
      asOf: "2026-12-05",
      budgetCents: 200_000,
      expectedCents: 103_226,
    });
  });

  it("filters out inactive accounts, other platforms and accounts of archived clients", async () => {
    const activeClient = await newClient("Ativo");
    const archivedClient = await newClient("Arquivado");
    const active = await newAccount(activeClient.id, { name: "Ativa" });
    const inactive = await newAccount(activeClient.id, { name: "Inativa" });
    await updateAdAccount(inactive.id, { active: false });
    const google = await newAccount(activeClient.id, { name: "Google", platform: "google" });
    const archived = await newAccount(archivedClient.id, { name: "De cliente arquivado" });
    await updateClient(archivedClient.id, { archived: true });

    const summary = await getDirectorSummary("2026-12-17");
    const ownIds = new Set([active.id, inactive.id, google.id, archived.id]);
    const ownRows = summary.accounts.filter((account) => ownIds.has(account.accountId));
    expect(ownRows.map((account) => account.accountId)).toEqual([active.id]);
  });

  it("orders the rows by client name, then account name, in pt-BR", async () => {
    const zeta = await newClient("Zeta");
    const alfa = await newClient("Alfa");
    const zetaAccount = await newAccount(zeta.id, { name: "Conta Zeta" });
    const alfaB = await newAccount(alfa.id, { name: "Beta" });
    const alfaA = await newAccount(alfa.id, { name: "Alfa" });

    const summary = await getDirectorSummary("2026-12-17");
    const ids = new Set([zetaAccount.id, alfaA.id, alfaB.id]);
    const ownRows = summary.accounts.filter((account) => ids.has(account.accountId));
    expect(ownRows.map((account) => account.accountId)).toEqual([alfaA.id, alfaB.id, zetaAccount.id]);
  });

  it("on the first day of the month has no yesterday data and no expected amount yet", async () => {
    const client = await newClient("Primeiro dia");
    const account = await newAccount(client.id, { name: "Conta virada" });
    await setAccountBudgetForMonth(account.id, "2027-01", 3_100_000);
    await storeDay(account.id, "2026-12-31", 400_000);
    await storeDay(account.id, "2027-01-01", 55_555);

    const summary = await getDirectorSummary("2027-01-01");
    expect(summary).toMatchObject({
      month: "2027-01",
      through: null,
      elapsedDays: 0,
      monthDays: 31,
    });
    expect(findRow(summary, account.id)).toMatchObject({
      spendCents: null,
      asOf: null,
      budgetCents: 3_100_000,
      expectedCents: null,
    });
  });

  it("rejects an invalid day before touching the accounts", async () => {
    await expect(getDirectorSummary("17/12/2026")).rejects.toBeInstanceOf(DataError);
    await expect(getDirectorSummary("2026-12-1")).rejects.toThrow("Dia inválido.");
  });
});
