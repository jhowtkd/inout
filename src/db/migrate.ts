import { join } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");

const { db, pool } = createDb(connectionString);
try {
  await migrate(db, { migrationsFolder: join(import.meta.dirname, "../../drizzle") });
  console.log("migrations applied");
} finally {
  await pool.end();
}
