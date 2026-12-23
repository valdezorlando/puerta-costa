import { env } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
function setRuntimeEnv(name, value) {
  if (typeof value === "string" && value.length > 0) {
    process.env[name] = value;
  } else {
    delete process.env[name];
  }
}

if (!env.HYPERDRIVE || typeof env.HYPERDRIVE.connectionString !== "string") {
  throw new Error("Falta el binding HYPERDRIVE de Cloudflare");
}
if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
  throw new Error("Falta el binding ASSETS de Cloudflare");
}

process.env.PC_WORKERS_RUNTIME = "1";
process.env.APP_STAGE = "staging";
process.env.TRUST_PROXY = "true";
setRuntimeEnv("STAGING_BASIC_USER", env.STAGING_BASIC_USER);
setRuntimeEnv("STAGING_BASIC_PASSWORD", env.STAGING_BASIC_PASSWORD);
setRuntimeEnv("ADMIN_BOOTSTRAP_TOKEN", env.ADMIN_BOOTSTRAP_TOKEN);
setRuntimeEnv("PUBLIC_BASE_URL", env.PUBLIC_BASE_URL);
setRuntimeEnv("ALLOWED_ORIGINS", env.ALLOWED_ORIGINS || env.PUBLIC_BASE_URL);
setRuntimeEnv("ORS_API_KEY", env.ORS_API_KEY);
setRuntimeEnv("DETOUR_CONSENT_THRESHOLD_MINUTES", env.DETOUR_CONSENT_THRESHOLD_MINUTES || "15");

// Importaciones dinámicas locales: se evalúan después de preparar el entorno
// y Wrangler puede empaquetar todo el backend CommonJS dentro del Worker.
const serverModule = await import("./backend/server-postgres.js");
const databaseModule = await import("./backend/db.js");
const server = serverModule.default || serverModule;
const database = databaseModule.default || databaseModule;
const { app, setStaticAssetsBinding } = server;
const { withRequestClient } = database;

setStaticAssetsBinding(env.ASSETS);
const PORT = 3000;
let serverStarted = false;

export default {
  fetch(request) {
    if (!serverStarted) {
      app.listen(PORT);
      serverStarted = true;
    }
    const connectionString = env.HYPERDRIVE.connectionString;
    return withRequestClient(connectionString, () =>
      handleAsNodeRequest(PORT, request)
    );
  }
};
