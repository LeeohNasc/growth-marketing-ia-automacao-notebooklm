import { defineConfig } from "@playwright/test";

/**
 * Renderização REAL do Card Editorial no Chromium (WebCodecs + canvas), sem Next/Supabase.
 * Gera PNG/JPEG/MP4 de amostra em test-results/editorial-samples e os inspeciona com ffprobe.
 */
const PORT = 3210;
export default defineConfig({
  testDir: "./e2e-render",
  testMatch: /.*\.spec\.ts/,
  globalSetup: "./e2e-render/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  reporter: [["list"]],
  // Microfone SIMULADO (tom sintético do Chromium): o teste de gravação não depende do hardware da máquina.
  // A validação com microfone real é manual: docs/TEST_STATUS.md ("Gravação de áudio — procedimento manual").
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "off", launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } },
  webServer: { command: `node e2e-render/server.mjs`, url: `http://127.0.0.1:${PORT}/health`, env: { PORT: String(PORT) }, reuseExistingServer: false },
});
