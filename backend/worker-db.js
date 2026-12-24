"use strict";

function createWorkerDatabase({ Client, AsyncLocalStorage }) {
  if (typeof Client !== "function" || typeof AsyncLocalStorage !== "function") {
    throw new TypeError("Client y AsyncLocalStorage son obligatorios");
  }

  const contexts = new AsyncLocalStorage();

  async function currentClient() {
    const context = contexts.getStore();
    if (!context) {
      throw new Error("Consulta PostgreSQL fuera del contexto de una solicitud Worker");
    }
    if (!context.client) {
      context.client = new Client({ connectionString: context.connectionString });
      context.client.on("error", (error) => {
        console.error("Error inesperado en PostgreSQL Worker:", error.message);
      });
    }
    if (!context.connectPromise) {
      context.connectPromise = context.client.connect();
    }
    await context.connectPromise;
    return context.client;
  }

  const pool = {
    async query(...args) {
      const client = await currentClient();
      return client.query(...args);
    },
    async connect() {
      const client = await currentClient();
      return {
        query: client.query.bind(client),
        // La conexión pertenece a la solicitud completa, no a la transacción.
        release() {}
      };
    },
    on() { return this; }
  };

  async function withRequestClient(connectionString, callback) {
    if (typeof connectionString !== "string" || !connectionString.startsWith("postgres")) {
      throw new Error("Hyperdrive no proporcionó una conexión PostgreSQL válida");
    }
    if (typeof callback !== "function") throw new TypeError("callback debe ser una función");

    const context = { connectionString, client: null, connectPromise: null };
    return contexts.run(context, async () => {
      try {
        return await callback();
      } finally {
        if (context.client) {
          try {
            if (context.connectPromise) await context.connectPromise.catch(() => {});
            await context.client.end();
          } catch (error) {
            console.error("No se pudo cerrar la conexión PostgreSQL de la solicitud:", error.message);
          }
        }
      }
    });
  }

  return { pool, withRequestClient };
}

module.exports = { createWorkerDatabase };
