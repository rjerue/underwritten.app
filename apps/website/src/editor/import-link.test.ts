import { gzipSync } from "node:zlib";
import { expect, test } from "vite-plus/test";
import { decodeImport } from "./import-link";

function encode(text: string | Uint8Array) {
  return "#import=v1." + gzipSync(text).toString("base64url");
}

test("decodes raw UTF-8 Markdown without normalization", async () => {
  const text = "# Café 🌐\r\n\n- [ ] test  \n";
  await expect(decodeImport(encode(text))).resolves.toBe(text);
});

test("rejects invalid version, alphabet, padding, gzip, UTF-8 and oversized data", async () => {
  const valid = encode("x");
  for (const hash of [
    valid.replace("v1", "v2"),
    valid + "=",
    valid + "/",
    "#import=v1.",
    encode(""),
    "#import=v1.YWJj",
    valid.slice(0, -2),
    encode(Uint8Array.of(255)),
    encode("é".repeat(131073)),
    "#import=v1." + "A".repeat(524289),
  ]) {
    await expect(decodeImport(hash)).rejects.toThrow();
  }
});
