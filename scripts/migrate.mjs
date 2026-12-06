import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const require = createRequire(import.meta.url);
const { loadEnvConfig } = require("@next/env");
loadEnvConfig(process.cwd());

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("Set DATABASE_URL before running database migrations.");
}

const databaseUrl = new URL(connectionString);
if (databaseUrl.protocol !== "mysql:") {
  throw new Error("DATABASE_URL must use the mysql:// scheme.");
}
const sslMode = databaseUrl.searchParams.get("ssl-mode")
  ?? databaseUrl.searchParams.get("sslmode")
  ?? databaseUrl.searchParams.get("ssl");
databaseUrl.searchParams.delete("ssl-mode");
databaseUrl.searchParams.delete("sslmode");
databaseUrl.searchParams.delete("ssl");

const migrationsUrl = new URL("../migrations/", import.meta.url);
const migrationFiles = (await readdir(fileURLToPath(migrationsUrl)))
  .filter((name) => /^\d+_.+\.sql$/.test(name))
  .sort();
const migrations = await Promise.all(migrationFiles.map(async (name) => ({
  name,
  sql: await readFile(new URL(name, migrationsUrl), "utf8"),
})));

const pool = mysql.createPool({
  uri: databaseUrl.toString(),
  ssl: sslMode && !["0", "false", "disable", "disabled"].includes(sslMode.toLowerCase())
    ? { ca: process.env.DATABASE_CA_CERT || undefined }
    : undefined,
  connectionLimit: 1,
  connectTimeout: 5_000,
  waitForConnections: true,
  timezone: "Z",
});

try {
  for (const migration of migrations) {
    for (const statement of migration.sql.split(";").map((item) => item.trim()).filter(Boolean)) {
      try {
        await pool.query(statement);
      } catch (error) {
        // 1060 duplicate column, 1061 duplicate key: statement already applied on a previous run.
        if (error?.errno !== 1060 && error?.errno !== 1061) throw error;
      }
    }
  }
} finally {
  await pool.end();
}

console.log(`Applied ${migrations.length} idempotent migration files: ${migrationFiles.join(", ")}.`);
