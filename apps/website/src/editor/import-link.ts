const prefix = "#import=v1.";
const maxBytes = 256 * 1024;

export async function decodeImport(hash: string): Promise<string> {
  if (!hash.startsWith(prefix) || hash.length > prefix.length + 512 * 1024) {
    throw new Error("Unsupported or oversized import");
  }
  const payload = hash.slice(prefix.length);
  if (!/^[a-zA-Z0-9_-]+$/.test(payload)) throw new Error("Invalid import");
  const base64 = payload.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64);
  if (btoa(binary).replace(/=+$/, "") !== base64) throw new Error("Invalid base64url");
  const compressed = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  // Bound each inflate step too: a single Blob chunk can expand by orders of magnitude.
  let offset = 0;
  const reader = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= compressed.length) controller.close();
      else {
        controller.enqueue(compressed.subarray(offset, offset + 1024));
        offset += 1024;
      }
    },
  })
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let bytes = 0;
  let markdown = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Import too large");
      markdown += decoder.decode(value, { stream: true });
    }
    if (!bytes) throw new Error("Empty import");
    return markdown + decoder.decode();
  } finally {
    await reader.cancel();
  }
}
