import { randomUUID } from "node:crypto";
import { slugify } from "@/data/validation";
import type { DbTransaction } from "@/db/client";
import { clients, users, workstreams } from "@/db/schema";
import { nameKey } from "./fields";
import type { PeopleFile } from "./people";
import type { ImportReport } from "./report";

export async function resolveUsers(tx: DbTransaction, file: PeopleFile | undefined, report: ImportReport) {
  const byName = new Map<string, string>();
  if (!file) return byName;

  // Addresses can be recycled. Never choose between two Google identities.
  const byEmail = new Map<string, string | null>();
  for (const user of await tx.select({ id: users.id, email: users.email }).from(users)) {
    const email = user.email.toLowerCase();
    byEmail.set(email, byEmail.has(email) ? null : user.id);
  }
  const pending = [];
  for (const { name, email } of file.byName.values()) {
    if (byEmail.has(email)) continue;
    const id = randomUUID();
    byEmail.set(email, id);
    pending.push({ id, name, email });
  }
  for (let i = 0; i < pending.length; i += 500) await tx.insert(users).values(pending.slice(i, i + 500));
  report.usersCreated = pending.length;
  for (const [key, person] of file.byName) {
    const id = byEmail.get(person.email);
    if (id) byName.set(key, id);
  }
  return byName;
}

export interface Placement {
  clientId: string;
  workstreamId: string | null;
}

type Client = Pick<typeof clients.$inferSelect, "id" | "name" | "slug">;
type Front = Pick<typeof workstreams.$inferSelect, "id" | "name" | "clientId" | "position">;

// Keep ambiguities distinct from missing names: never put a task under a guessed client.
function indexName<T>(index: Map<string, T | null>, key: string, value: T) {
  index.set(key, index.has(key) ? null : value);
}

function clientKey(name: string) {
  return nameKey(name).replaceAll(" ", "");
}

export async function directory(tx: DbTransaction, report: ImportReport) {
  const clientByName = new Map<string, Client | null>();
  const frontByName = new Map<string, Front | null>();
  const names = new Map<string, string>();
  const archivedClients = new Set<string>();
  const slugs = new Set<string>();
  const next = new Map<string, number>();
  const newClients: Client[] = [];
  const newFronts: Front[] = [];
  const seen = new Set<string>();
  for (const client of await tx.select().from(clients)) {
    names.set(client.id, clientKey(client.name));
    slugs.add(client.slug);
    if (client.archivedAt) archivedClients.add(client.id);
    else indexName(clientByName, clientKey(client.name), client);
  }
  for (const front of await tx.select().from(workstreams)) {
    names.set(front.id, nameKey(front.name));
    next.set(front.clientId, Math.max(next.get(front.clientId) ?? 0, front.position + 1));
    if (!front.archivedAt) indexName(frontByName, front.clientId + ":" + nameKey(front.name), front);
  }

  function locate(name: string, list: string): Placement | string {
    const key = clientKey(name);
    if (!key || !nameKey(list)) return "cliente ou frente ausente";
    let client = clientByName.get(key);
    if (client === null) return "nome de cliente ambíguo";
    const created = !client;
    if (!client) {
      const base = slugify(name) || "cliente";
      let slug = base;
      for (let n = 2; slugs.has(slug); n++) {
        const suffix = "-" + n;
        slug = base.slice(0, 64 - suffix.length).replace(/-+$/, "") + suffix;
      }
      client = { id: randomUUID(), name, slug };
      slugs.add(slug);
      names.set(client.id, key);
      clientByName.set(key, client);
      newClients.push(client);
    }
    const frontKey = client.id + ":" + nameKey(list);
    let front = frontByName.get(frontKey);
    if (front === null) return "nome de frente ambíguo";
    if (!seen.has(client.id)) {
      report.clients[created ? "created" : "found"].push(client.name);
      seen.add(client.id);
    }
    const added = !front;
    if (!front) {
      const position = next.get(client.id) ?? 0;
      front = { id: randomUUID(), name: list, clientId: client.id, position };
      next.set(client.id, position + 1);
      names.set(front.id, nameKey(list));
      frontByName.set(frontKey, front);
      newFronts.push(front);
    }
    if (!seen.has(front.id)) {
      report.workstreams[added ? "created" : "found"].push(client.name + " / " + front.name);
      seen.add(front.id);
    }
    return { clientId: client.id, workstreamId: front.id };
  }

  return {
    locate,
    archivedClients,
    matches(place: Placement, name: string, list: string) {
      return names.get(place.clientId) === clientKey(name) && names.get(place.workstreamId ?? "") === nameKey(list);
    },
    async save() {
      for (let i = 0; i < newClients.length; i += 500) await tx.insert(clients).values(newClients.slice(i, i + 500));
      for (let i = 0; i < newFronts.length; i += 500) await tx.insert(workstreams).values(newFronts.slice(i, i + 500));
    },
  };
}
