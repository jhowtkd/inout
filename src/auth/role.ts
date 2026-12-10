// Operator-assigned roles: the only way to make someone an administrator (there is no sign-up role
// picker). One address may match several accounts (Workspace recycles addresses); in that case nothing
// changes until the operator picks one account with its Google identity (--sub).
import { eq, sql } from "drizzle-orm";
import { getDb, type DbHandle } from "@/db/client";
import { users } from "@/db/schema";
import { DataError } from "@/data/errors";
import { USER_ROLES } from "@/data/enums";
import type { UserRole } from "@/data/types";

export interface RoleResult {
  /** How many user rows matched the e-mail. */
  usersFound: number;
  /** The role that was set. */
  role: UserRole;
}

export interface SetUserRoleOptions {
  /** The Google identity of the account to change, when the e-mail alone is ambiguous. */
  sub?: string;
  db?: DbHandle["db"];
}

type Db = DbHandle["db"];

export function parseUserRole(value: string): UserRole {
  if ((USER_ROLES as readonly string[]).includes(value)) return value as UserRole;
  throw new DataError("invalid_input", `Papel inválido: use ${USER_ROLES.join(", ")}.`, {
    role: `Papel inválido: use ${USER_ROLES.join(", ")}.`,
  });
}

/**
 * Sets the role of the account with this e-mail (case-insensitive). Unknown e-mails match nothing.
 * A recycled address matching several accounts changes none of them: the error lists the accounts
 * (id and google_sub only) so the operator can retry with `sub` to pick exactly one.
 */
export async function setUserRole(
  email: string,
  role: UserRole,
  options: SetUserRoleOptions = {},
): Promise<RoleResult> {
  const { sub, db: optionsDb } = options;
  const db: Db = optionsDb ?? getDb().db;
  if (!email.includes("@")) {
    throw new DataError("invalid_input", "Informe um e-mail.", { email: "Informe um e-mail." });
  }
  const matches = await db
    .select({ id: users.id, googleSub: users.googleSub })
    .from(users)
    .where(eq(sql<string>`lower(${users.email})`, email.toLowerCase()))
    .orderBy(users.googleSub, users.id);
  if (sub !== undefined) {
    const picked = matches.filter((match) => match.googleSub === sub);
    if (picked.length === 0) {
      const message = "Nenhuma conta desse e-mail tem esse google_sub.";
      throw new DataError("invalid_input", message, { sub: message });
    }
    await db.update(users).set({ role }).where(eq(users.id, picked[0].id));
    return { usersFound: 1, role };
  }
  if (matches.length > 1) {
    const listed = matches
      .map((match) => `${match.id} (google_sub ${match.googleSub ?? "ausente"})`)
      .join("; ");
    const message =
      "Esse e-mail pertence a mais de uma conta; nada foi alterado. " +
      `Repita com --sub <google_sub> para escolher uma: ${listed}.`;
    throw new DataError("invalid_input", message, { sub: message });
  }
  if (matches.length === 0) return { usersFound: 0, role };
  await db.update(users).set({ role }).where(eq(users.id, matches[0].id));
  return { usersFound: 1, role };
}
