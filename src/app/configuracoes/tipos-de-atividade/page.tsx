import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/auth/session";
import { listActivityTypes } from "@/data";
import { ActivityTypesManager } from "./ActivityTypesManager";

export default async function ActivityTypesPage() {
  // Always rendered per request: the page reads the database
  await connection();
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.user.role !== "admin") redirect("/");

  const types = await listActivityTypes({ includeArchived: true });

  return <ActivityTypesManager types={types} />;
}
