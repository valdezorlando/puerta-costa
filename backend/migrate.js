"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pool } = require("./db");

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('puerta-costa:migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const directory = path.join(__dirname, "migrations");
    const files = fs.readdirSync(directory).filter((name) => /^\d+_.*\.sql$/.test(name)).sort();
    for (const file of files) {
      const version = file.replace(/\.sql$/, "");
      const applied = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", [version]);
      if (applied.rowCount) continue;
      const sql = fs.readFileSync(path.join(directory, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations(version) VALUES ($1) ON CONFLICT DO NOTHING", [version]);
        await client.query("COMMIT");
        console.log("Migración aplicada:", version);
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error("Falló " + version + ": " + error.message);
      }
    }
  } finally {
    try { await client.query("SELECT pg_advisory_unlock(hashtext('puerta-costa:migrations'))"); } catch (_) {}
    client.release();
    await pool.end();
  }
}

migrate().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
