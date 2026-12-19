import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";

const DEFAULT_URL = "postgresql://postgres:postgres@localhost:5433/stackmate_test";

/** Throws unless the URL is a local database whose name contains "test". */
export function assertSafeTestUrl(url: string) {
  const u = new URL(url);
  const localHost = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname);
  const testName = u.pathname.toLowerCase().includes("test");
  if (!localHost || !testName) {
    throw new Error(`Refusing to run integration tests on "${u.hostname}${u.pathname}". It must be a local database whose name contains "test".`);
  }
}

/** Wipe the test database and apply every prisma/migrations/*\/migration.sql in order. */
export async function applyMigrations(url: string, migrationsDir: string) {
  assertSafeTestUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    // second safety check: ask the server which database we are REALLY connected to
    const { rows } = await client.query("select current_database() as db");
    if (!String(rows[0].db).toLowerCase().includes("test")) {
      throw new Error(`Connected database "${rows[0].db}" is not a test database. Aborting.`);
    }
    await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    const folders = readdirSync(migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(path.join(migrationsDir, d.name, "migration.sql")))
      .map((d) => d.name)
      .sort(); // "0_init" sorts before "2026..." so order matches Prisma's
    for (const name of folders) {
      await client.query(readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8"));
      console.log(`applied migration ${name}`);
    }
  } finally {
    await client.end();
  }
}

// Runs ONCE before all integration tests.
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_URL;
  await applyMigrations(url, path.join(process.cwd(), "prisma", "migrations"));
}