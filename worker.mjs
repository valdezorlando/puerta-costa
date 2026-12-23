import { env } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
if (process.env.PC_WORKERS_RUNTIME !== "1") {
  throw new Error("Wrangler debe definir PC_WORKERS_RUNTIME=1 para usar conexiones PostgreSQL por solicitud");
}

// Importaciones dinámicas locales: se evalúan después de preparar el entorno
// y Wrangler puede empaquetar todo el backend CommonJS dentro del Worker.
const serverModule = await import("./backend/server-postgres.js");
const databaseModule = await import("./backend/db.js");
const server = serverModule.default || serverModule;
const database = databaseModule.default || databaseModule;
const { app, setStaticAssetsBinding } = server;
const { withRequestClient } = database;

const PORT = 3000;
let serverStarted = false;

export default {
  fetch(request) {
    if (!serverStarted) {
      setStaticAssetsBinding(env.ASSETS);
      app.listen(PORT);
      serverStarted = true;
    }
    const connectionString = env.HYPERDRIVE.connectionString;
    return withRequestClient(connectionString, () =>
      handleAsNodeRequest(PORT, request)
    );
  }
};
