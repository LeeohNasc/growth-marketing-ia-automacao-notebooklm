// Gera supabase/functions/zernio-connect/connect.bundle.js a partir de packages/connectors/src/zernio/edge-entry.ts.
// Só código do monorepo (cliente da Zernio + fluxo de conexão), sem dependências npm.
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
await build({
  entryPoints: [path.join(root, "packages/connectors/src/zernio/edge-entry.ts")],
  outfile: path.join(root, "supabase/functions/zernio-connect/connect.bundle.js"),
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  legalComments: "none",
  banner: { js: "// GERADO por apps/worker/scripts/build-zernio-connect.mjs — não editar.\n" },
});
console.log("bundle ok");
