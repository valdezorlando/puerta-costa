"use strict";

const { Pool } = require("pg");
const { buildPoolOptions } = require("./db-config");

const pool = new Pool(buildPoolOptions());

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
