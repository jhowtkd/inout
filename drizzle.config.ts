import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  // Same PG* fields that pg reads in src/db/client.ts, so the password never goes through a URL
  dbCredentials: {
    host: process.env.PGHOST ?? "",
    port: process.env.PGPORT ? Number(process.env.PGPORT) : undefined,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE ?? "",
    // Without it, drizzle-kit asks pg for TLS, which the Postgres from Compose and CI does not offer
    ssl: false,
  },
});
