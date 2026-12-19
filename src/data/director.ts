import { asc, isNull } from "drizzle-orm";
import { daysInMonth, monthKeyOf, parseDayKey, previousDayKey, toAgentDayKey } from "@/agent/calendar";
import { getDb } from "@/db/client";
import { clients } from "@/db/schema";
import { dailyTotals, listAdAccounts } from "./adAccounts";
import { DataError } from "./errors";
import type { DirectorAccountRow, DirectorSummaryData } from "./types";

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The director summary of a day: every active Meta Ads account of the active clients with the
 * month spend through yesterday, the planned budget of the month and the expected pace. Today's
 * partial data never enters the totals; an account without stored rows reads as "no data", never
 * zero.
 */
export async function getDirectorSummary(today: string = toAgentDayKey(new Date())): Promise<DirectorSummaryData> {
  if (!DAY_KEY_PATTERN.test(today)) throw new DataError("invalid_input", "Dia inválido.");
  const { year, month, day } = parseDayKey(today);
  const monthKey = monthKeyOf(today);
  const monthDays = daysInMonth(year, month);
  const elapsedDays = day - 1;
  const firstDay = `${monthKey}-01`;
  const through = elapsedDays >= 1 ? previousDayKey(today) : null;

  const { db } = getDb();
  const activeClients = await db
    .select({ id: clients.id, name: clients.name, slug: clients.slug })
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(asc(clients.id));
  const clientById = new Map(activeClients.map((client) => [client.id, client]));
  const accounts = (await listAdAccounts(undefined, db)).filter(
    (account) => account.active && account.platform === "meta" && clientById.has(account.clientId),
  );
  const totals = through && accounts.length > 0
    ? await dailyTotals(accounts.map((account) => account.id), firstDay, through, db)
    : [];
  const totalByAccount = new Map(totals.map((total) => [total.id, total]));

  const rows: DirectorAccountRow[] = accounts.map((account) => {
    const client = clientById.get(account.clientId)!;
    const budgetCents = account.budgets.find((budget) => budget.month === monthKey)?.budgetCents ?? null;
    const total = totalByAccount.get(account.id);
    return {
      accountId: account.id,
      accountName: account.name,
      clientId: client.id,
      clientName: client.name,
      clientSlug: client.slug,
      platform: account.platform,
      spendCents: total ? total.cents : null,
      asOf: total?.asOf ?? null,
      budgetCents,
      expectedCents: budgetCents !== null && elapsedDays >= 1 ? Math.round((budgetCents * elapsedDays) / monthDays) : null,
      paceTolerancePct: account.paceTolerancePct,
      paceMinDiffCents: account.paceMinDiffCents,
    };
  });
  rows.sort(
    (a, b) =>
      a.clientName.localeCompare(b.clientName, "pt-BR") ||
      a.accountName.localeCompare(b.accountName, "pt-BR") ||
      a.accountId.localeCompare(b.accountId),
  );
  return { month: monthKey, through, elapsedDays, monthDays, accounts: rows };
}
