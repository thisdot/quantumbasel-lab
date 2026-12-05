import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Run the hidden acceptance suites against whatever build is checked out:
//   npx vitest run --config trainer/acceptance/vitest.config.ts
export default defineConfig({
  test: {
    root: fileURLToPath(new URL("../..", import.meta.url)),
    include: ["trainer/acceptance/**/*.acceptance.test.ts"],
  },
});
