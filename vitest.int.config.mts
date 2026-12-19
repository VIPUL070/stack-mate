import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("./src", import.meta.url));
const empty = fileURLToPath(new URL("./test/empty.ts", import.meta.url));

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5433/stackmate_test";

// INTEGRATION tests: need the Docker test database. Run with: npm run test:int
export default defineConfig({
  resolve: { alias: { "@": src, "server-only": empty, "client-only": empty } },
  test: {
    environment: "node",
    include: ["src/**/*.int.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false, // all files share one database, so run them one after another
    testTimeout: 30000,
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      TEST_DATABASE_URL,
      RAZORPAY_KEY_SECRET: "test_razorpay_secret",
      NEXT_PUBLIC_RAZORPAY_KEY_ID: "rzp_test_key",
      GEMINI_API_KEY: "test",
      TOKEN_ENCRYPTION_KEY: "ab".repeat(32),
    },
  },
});
