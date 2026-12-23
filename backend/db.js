"use strict";

const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  throw new Error("Falta configurar DATABASE_URL para PostgreSQL");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: process.env.PGSSL === "disable"
    ? false
    : { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED === "true" }
});

pool.on("error", (error) => {
  console.error("Error inesperado en una conexión PostgreSQL inactiva:", error.message);
});

async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { pool, withTransaction };
