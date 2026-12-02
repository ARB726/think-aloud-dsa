import { defineConfig } from "@playwright/test";
import { mkdirSync } from "node:fs";
mkdirSync(".local", { recursive: true });
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  use: { baseURL: "http://127.0.0.1:4173", trace: "retain-on-failure" },
  reporter: [["list"], ["html", { open: "never" }]],
  webServer: [
    {
      command: `${process.platform === "win32" ? ".venv\\Scripts\\python.exe" : ".venv/bin/python"} -m uvicorn server.app:create_app --factory --host 127.0.0.1 --port 4173`,
      url: "http://127.0.0.1:4173/api/config",
      env: { DEMO_MODE: "1", DATABASE_URL: "sqlite:///.local/e2e.db" },
      reuseExistingServer: false,
    },
  ],
});
