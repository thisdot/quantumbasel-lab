import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The fakes' own tests: do the stand-ins still behave like Stripe and Mailchimp?
// Maintainers run them before recording new checksums (scripts/update-fakes-checksums.sh).
// They're not in npm test: attendees can't change fakes/ (CI checks the checksums), so there they could never fail.
export default defineConfig({
  test: {
    root: fileURLToPath(new URL("..", import.meta.url)),
    include: ["fakes/**/*.test.ts"],
  },
});
