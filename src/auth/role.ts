// Operator-assigned roles: the only way to make someone an administrator (there is no sign-up role
// picker). One address may match several accounts (Workspace recycles addresses); all of them get the role.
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

type Db = DbHandle["db"];

export function parseUserRole(value: string): UserRole {
  if ((USER_ROLES as readonly string[]).includes(value)) return value as UserRole;
  throw new DataError("invalid_input", `Papel inválido: use ${USER_ROLES.join(", ")}.`, {
    role: `Papel inválido: use ${USER_ROLES.join(", ")}.`,
  });
}

/** Sets the role of every account with this e-mail (case-insensitive). Unknown e-mails match nothing. */
export async function setUserRole(email: string, role: UserRole, db: Db = getDb().db): Promise<RoleResult> {
  if (!email.includes("@")) {
    throw new DataError("invalid_input", "Informe um e-mail.", { email: "Informe um e-mail." });
  }
  const updated = await db
    .update(users)
    .set({ role })
    .where(eq(sql<string>`lower(${users.email})`, email.toLowerCase()))
    .returning({ id: users.id });
  return { usersFound: updated.length, role };
}
