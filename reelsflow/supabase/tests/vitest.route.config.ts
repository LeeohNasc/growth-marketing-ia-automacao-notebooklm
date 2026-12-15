import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integração das ROTAS do app web com o banco real (Postgres local com todas as migrations) e provedores simulados.
// Separado da suíte de RLS: importa código de apps/web pelo alias "@".
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../apps/web", import.meta.url)),
      "server-only": fileURLToPath(new URL("./route/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["route/**/*.int.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
