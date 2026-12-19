import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("./src", import.meta.url));
const empty = fileURLToPath(new URL("./test/empty.ts", import.meta.url));

// UNIT tests: no database, no Redis. Run with: npm test
export default defineConfig({
  resolve: { alias: { "@": src, "server-only": empty, "client-only": empty } },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "src/**/*.int.test.ts"],
  },
});
