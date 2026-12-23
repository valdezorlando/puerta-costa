"use strict";

const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  throw new Error("Falta configurar DATABASE_URL para PostgreSQL");
}

// Sólo la suite local/CI puede desactivar TLS explícitamente.
// En producción la validación del certificado siempre permanece activa.
const testWithoutTls = process.env.NODE_ENV === "test" && process.env.PGSSL === "disable";
const ssl = testWithoutTls
  ? false
  : {
      rejectUnauthorized: process.env.NODE_ENV === "production" ||
        process.env.PGSSL_REJECT_UNAUTHORIZED !== "false"
    };

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl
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
