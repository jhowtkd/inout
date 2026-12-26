import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { foldForSearch } from "@/search-text";
import type { Person } from "./types";

/**
 * Everybody a task may belong to, by name: whoever signed in and whoever the ClickUp import brought. It goes to the
 * browser, so it carries the id and the name only. The e-mail comes along just where the name is missing or repeated and
 * would not tell who is who; the Google identity, the role and the picture never leave the database.
 */
export async function listPeople(): Promise<Person[]> {
  const rows = await getDb().db.select({ id: users.id, name: users.name, email: users.email }).from(users);
  const people = rows.map((row) => ({ ...row, name: row.name?.trim().replace(/\s+/g, " ") || null }));
  const namesakes = new Map<string, number>();
  for (const { name } of people) {
    if (name) namesakes.set(foldForSearch(name), (namesakes.get(foldForSearch(name)) ?? 0) + 1);
  }
  return people
    .sort((a, b) => {
      if (!a.name || !b.name) return Number(!a.name) - Number(!b.name) || a.email.localeCompare(b.email, "pt-BR");
      return a.name.localeCompare(b.name, "pt-BR") || a.email.localeCompare(b.email, "pt-BR");
    })
    .map(({ id, name, email }) => (name && namesakes.get(foldForSearch(name)) === 1 ? { id, name } : { id, name, email }));
}
