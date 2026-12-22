import { decodeTextFileContent } from "./file-system";

export type PaletteFile = { path: string; text: string; tab?: number; untitled?: boolean };
export type Destination = { file: PaletteFile; offset?: number; length?: number };
export type Hit = {
  file: PaletteFile;
  offset: number;
  length: number;
  line: number;
  snippet: string;
};

export async function searchText(files: PaletteFile[], query: string, signal: AbortSignal) {
  const hits: Hit[] = [];
  // Literal matching preserves UTF-16 offsets even for case folds that change length.
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  let start = performance.now();
  for (const file of files) {
    if (performance.now() - start > 8) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (signal.aborted) break;
      start = performance.now();
    }
    let line = 1,
      previous = 0;
    for (const match of file.text.matchAll(pattern)) {
      const offset = match.index;
      for (let i = previous; i < offset; i++) if (file.text[i] === "\n") line++;
      previous = offset;
      const before =
        file.text
          .slice(Math.max(0, offset - 40), offset)
          .split("\n")
          .at(-1) ?? "";
      const snippet = before + file.text.slice(offset, offset + 120).split("\n")[0];
      hits.push({ file, offset, length: match[0].length, line, snippet });
      if (hits.length === 100) return hits;
    }
  }
  return hits;
}
type Directory = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemDirectoryHandle | FileSystemFileHandle]>;
};

// Walk handles directly: listDirectory would stat the entire directory before we could cancel.
export async function scanFiles(
  folder: FileSystemDirectoryHandle | null,
  signal: AbortSignal,
  publish: (files: PaletteFile[]) => void,
) {
  const files: PaletteFile[] = [];
  let remaining = 32 * 1024 * 1024;
  let entries = 0;
  let partial = false;
  if (!folder) throw new Error("Choose a folder first");
  const queue = [{ directory: folder, prefix: "" }];
  for (const { directory, prefix } of queue) {
    if (signal.aborted) break;
    try {
      for await (const [name, handle] of (directory as Directory).entries()) {
        if (signal.aborted) return true;
        if (++entries > 3000 || !remaining) {
          publish(files);
          return true;
        }
        const path = prefix + name;
        if (handle.kind === "directory") {
          queue.push({ directory: handle, prefix: path + "/" });
          continue;
        }
        try {
          const file = await handle.getFile();
          if (file.size > Math.min(remaining, 2 * 1024 * 1024)) {
            partial = true;
            continue;
          }
          if (signal.aborted) return true;
          remaining -= file.size;
          const bytes = await file.arrayBuffer();
          if (signal.aborted) return true;
          files.push({ path, text: decodeTextFileContent(bytes) });
          if (files.length % 40 === 0) publish(files.slice());
        } catch {
          partial = true;
        }
      }
    } catch {
      partial = true;
    }
  }
  if (!signal.aborted) publish(files);
  return partial;
}
