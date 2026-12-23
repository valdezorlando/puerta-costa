import { env } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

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
process.env.DATABASE_URL = env.HYPERDRIVE.connectionString;
process.env.NODE_ENV = "production";
process.env.APP_STAGE = "staging";
process.env.TRUST_PROXY = "true";
setRuntimeEnv("STAGING_BASIC_USER", env.STAGING_BASIC_USER);
setRuntimeEnv("STAGING_BASIC_PASSWORD", env.STAGING_BASIC_PASSWORD);
setRuntimeEnv("ADMIN_BOOTSTRAP_TOKEN", env.ADMIN_BOOTSTRAP_TOKEN);
setRuntimeEnv("PUBLIC_BASE_URL", env.PUBLIC_BASE_URL);
setRuntimeEnv("ALLOWED_ORIGINS", env.ALLOWED_ORIGINS || env.PUBLIC_BASE_URL);
setRuntimeEnv("ORS_API_KEY", env.ORS_API_KEY);
setRuntimeEnv("DETOUR_CONSENT_THRESHOLD_MINUTES", env.DETOUR_CONSENT_THRESHOLD_MINUTES || "15");

const { app, setStaticAssetsBinding } = require("./backend/server-postgres.js");
const { withRequestClient } = require("./backend/db.js");

setStaticAssetsBinding(env.ASSETS);
const PORT = 8787;
app.listen(PORT);

export default {
  fetch(request) {
    return withRequestClient(env.HYPERDRIVE.connectionString, () =>
      handleAsNodeRequest(PORT, request)
    );
  }
};
