"use strict";

const SSL_QUERY_PARAMETERS = new Set([
  "ssl",
  "sslmode",
  "sslcert",
  "sslkey",
  "sslrootcert",
  "sslnegotiation",
  "uselibpqcompat"
]);

function buildPoolOptions(env = process.env) {
  if (!env.DATABASE_URL) {
    throw new Error("Falta configurar DATABASE_URL para PostgreSQL");
  }

  let databaseUrl;
  try {
    databaseUrl = new URL(env.DATABASE_URL);
  } catch (_) {
    throw new Error("DATABASE_URL debe ser una URL PostgreSQL válida");
  }

  if (!["postgres:", "postgresql:"].includes(databaseUrl.protocol)) {
    throw new Error("DATABASE_URL debe usar el protocolo postgres o postgresql");
  }

  // node-postgres puede reemplazar la opción ssl del código con parámetros TLS
  // presentes en connectionString. Se eliminan para que una URL no pueda
  // desactivar la validación del certificado ni sustituir esta configuración.
  for (const key of [...databaseUrl.searchParams.keys()]) {
    if (SSL_QUERY_PARAMETERS.has(key.toLowerCase())) {
      databaseUrl.searchParams.delete(key);
    }
  }

  // La única excepción sin TLS es el PostgreSQL efímero de pruebas.
  const testWithoutTls = env.NODE_ENV === "test" && env.PGSSL === "disable";
  const ssl = testWithoutTls
    ? false
    : {
        rejectUnauthorized: true,
        ...(env.PGSSL_CA ? { ca: env.PGSSL_CA } : {})
      };

  return {
    connectionString: databaseUrl.toString(),
    max: Number(env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl
  };
}

module.exports = { buildPoolOptions };
