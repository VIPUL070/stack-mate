import { beforeAll, describe, expect, it } from "vitest";
import { decryptToken, encryptToken } from "./token-crypto";

beforeAll(() => { process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32); });

describe("token crypto", () => {
  it("round-trips and never stores plaintext", () => {
    const enc = encryptToken("ghp_secret");
    expect(enc).not.toContain("ghp_secret");
    expect(decryptToken(enc)).toBe("ghp_secret");
  });
  it("detects tampering", () => {
    const [iv, tag, data] = encryptToken("ghp_secret").split(":");
    const bad = Buffer.from(data!, "base64"); bad[0] = bad[0]! ^ 1;
    expect(() => decryptToken([iv, tag, bad.toString("base64")].join(":"))).toThrow();
  });
});
