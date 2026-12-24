"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const { createWorkerDatabase } = require("../worker-db");

function fakeClientFactory() {
  const clients = [];
  class FakeClient {
    constructor(options) {
      this.options = options;
      this.calls = [];
      this.connected = false;
      this.closed = false;
      clients.push(this);
    }
    on() { return this; }
    async connect() { this.connected = true; }
    async query(sql, values) {
      this.calls.push({ sql, values });
      return { rows: [{ client: clients.indexOf(this) }], rowCount: 1 };
    }
    async end() { this.closed = true; }
  }
  return { FakeClient, clients };
}

test("cada solicitud obtiene una conexión aislada y la cierra al terminar", async () => {
  const { FakeClient, clients } = fakeClientFactory();
  const { pool, withRequestClient } = createWorkerDatabase({ Client: FakeClient, AsyncLocalStorage });
  const results = await Promise.all([
    withRequestClient("postgres://one", async () => {
      await new Promise(resolve => setTimeout(resolve, 8));
      return pool.query("SELECT one");
    }),
    withRequestClient("postgres://two", async () => pool.query("SELECT two"))
  ]);
  assert.equal(clients.length, 2);
  assert.deepEqual(clients.map(client => client.options.connectionString).sort(), ["postgres://one", "postgres://two"]);
  assert.equal(results.length, 2);
  assert.ok(clients.every(client => client.closed));
});

test("las consultas transaccionales reutilizan la conexión de la solicitud", async () => {
  const { FakeClient, clients } = fakeClientFactory();
  const { pool, withRequestClient } = createWorkerDatabase({ Client: FakeClient, AsyncLocalStorage });
  await withRequestClient("postgres://staging", async () => {
    const connection = await pool.connect();
    await connection.query("BEGIN");
    await pool.query("UPDATE reservas SET estado=$1", ["confirmada"]);
    await connection.query("COMMIT");
    connection.release();
  });
  assert.equal(clients.length, 1);
  assert.deepEqual(clients[0].calls.map(call => call.sql), [
    "BEGIN", "UPDATE reservas SET estado=$1", "COMMIT"
  ]);
  assert.equal(clients[0].closed, true);
});

test("rechaza consultas fuera de una solicitud Worker", async () => {
  const { FakeClient } = fakeClientFactory();
  const { pool } = createWorkerDatabase({ Client: FakeClient, AsyncLocalStorage });
  await assert.rejects(pool.query("SELECT 1"), /fuera del contexto/);
});
