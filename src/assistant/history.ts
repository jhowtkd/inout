import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { getDb, type DbTransaction } from "@/db/client";
import { assistantConversations as conversations, assistantMessages as messages, assistantRefreshes as refreshes, users } from "@/db/schema";

async function latest(userId: string, db: Pick<DbTransaction, "select">): Promise<string | null> {
  const [row] = await db.select({ id: conversations.id }).from(conversations)
    .where(eq(conversations.userId, userId)).orderBy(desc(conversations.createdAt), desc(conversations.id)).limit(1);
  return row?.id ?? null;
}

export interface ChatTurn {
  question: string;
  answer: string | null;
  error: string | null;
  createdAt?: Date | string;
}

export interface Chat {
  id: string | null;
  turns: ChatTurn[];
}

export async function currentChat(userId: string): Promise<Chat> {
  const { db } = getDb();
  const id = await latest(userId, db);
  const turns = id ? await db.select({
    question: messages.question, answer: messages.answer, error: messages.error, createdAt: messages.createdAt,
  }).from(messages).where(eq(messages.conversationId, id))
    .orderBy(desc(messages.createdAt), desc(messages.id)).limit(50) : [];
  return { id, turns: turns.reverse() };
}

export async function startChat(userId: string) {
  const [row] = await getDb().db.insert(conversations).values({ userId }).returning({ id: conversations.id });
  return row.id;
}

async function quotaError(userId: string, tx: DbTransaction) {
  // Serialize the check and reservation across tabs and web replicas, not HTTP.
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
  const [usage] = await tx.select({ n: count() }).from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(and(eq(conversations.userId, userId), sql`${messages.createdAt} > now() - interval '1 hour'`));
  const [updates] = await tx.select({ n: count() }).from(refreshes)
    .where(and(eq(refreshes.userId, userId), sql`${refreshes.createdAt} > now() - interval '1 hour'`));
  return usage.n + updates.n >= 30 ? "Limite de 30 perguntas por hora. Tente mais tarde." : null;
}

export function reserveRefresh(userId: string) {
  return getDb().db.transaction(async tx => {
    const error = await quotaError(userId, tx);
    if (!error) await tx.insert(refreshes).values({ userId });
    return error;
  });
}

export function reserve(userId: string, requested: string | null, question: string, model: string) {
  return getDb().db.transaction(async tx => {
    const error = await quotaError(userId, tx);
    if (error) return { error } as const;

    let id = await latest(userId, tx);
    if (requested !== id) return { error: "Conversa indisponível. Atualize a página." } as const;
    if (!id) {
      const [row] = await tx.insert(conversations).values({ userId }).returning({ id: conversations.id });
      id = row.id;
    }
    const history = await tx.select({ question: messages.question, answer: messages.answer })
      .from(messages).where(and(eq(messages.conversationId, id), isNotNull(messages.answer)))
      .orderBy(desc(messages.createdAt), desc(messages.id)).limit(5);
    const [message] = await tx.insert(messages).values({ conversationId: id, question, model }).returning({ id: messages.id });
    return { id, history: history.reverse(), messageId: message.id };
  });
}
