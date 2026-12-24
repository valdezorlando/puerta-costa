"use strict";

const { Pool, Client } = require("pg");
const { buildPoolOptions } = require("./db-config");

let pool;
let withRequestClient;

if (process.env.PC_WORKERS_RUNTIME === "1") {
  const { AsyncLocalStorage } = require("node:async_hooks");
  const { createWorkerDatabase } = require("./worker-db");
  ({ pool, withRequestClient } = createWorkerDatabase({ Client, AsyncLocalStorage }));
} else {
  pool = new Pool(buildPoolOptions());
  pool.on("error", (error) => {
    console.error("Error inesperado en una conexión PostgreSQL inactiva:", error.message);
  });
  withRequestClient = async (_connectionString, callback) => callback();
}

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

module.exports = { pool, withTransaction, withRequestClient };
