import { useLayoutEffect, useRef, useState } from "react";
import {
  decodeTextFileContent,
  listDirectory,
  readFile,
  updateExistingFile,
  writeFile,
} from "./file-system";

type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  execute: (input: Record<string, unknown>, options?: { signal?: AbortSignal }) => Promise<string>;
};
type Context = {
  registerTool: (tool: Tool, options: { signal: AbortSignal }) => void | Promise<void>;
  unregisterTool?: (name: string) => void;
};
function context() {
  return (
    (document as Document & { modelContext?: Context }).modelContext ??
    (navigator as Navigator & { modelContext?: Context }).modelContext
  );
}
type EditorAccess = {
  blocked: (path: string) => boolean;
  changed: (path: string, content: string) => Promise<void>;
};
function validPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path
      .split("/")
      .every(
        (part) =>
          part.length > 0 &&
          part.trim() === part &&
          part !== "." &&
          part !== ".." &&
          !part.includes("\\") &&
          !part.includes("\0"),
      )
  );
}
const pathField = {
  type: "string",
  description: "Relative browser workspace path using / separators.",
};
const storage = "origin-private";

export function useWebMCP(enabled: boolean, editor: EditorAccess) {
  const api = context();
  const [error, setError] = useState(false);
  const latest = useRef(editor);
  useLayoutEffect(() => {
    latest.current = editor;
  });
  useLayoutEffect(() => {
    if (!enabled || !api?.registerTool) return;
    const controller = new AbortController();
    const { signal } = controller;
    const registered: string[] = [];
    function cleanup() {
      if (signal.aborted) return;
      controller.abort();
      for (const name of registered) api?.unregisterTool?.(name);
    }
    function tool(
      name: string,
      description: string,
      properties: object,
      required: string[],
      run: (args: Record<string, unknown>, check: () => void) => Promise<unknown>,
    ): Tool {
      return {
        name,
        description,
        inputSchema: { type: "object", properties, required, additionalProperties: false },
        async execute(input, options) {
          const check = () => {
            signal.throwIfAborted();
            options?.signal?.throwIfAborted();
          };
          try {
            check();
            const result = await run(input, check);
            check();
            return JSON.stringify(result);
          } catch (e) {
            return JSON.stringify({
              error: e instanceof Error ? e.message : "Browser file operation failed.",
            });
          }
        },
      };
    }
    const tools = [
      tool(
        "underwritten_list",
        "List saved files and folders in one Underwritten browser directory. Omit path for root.",
        { path: pathField },
        [],
        async ({ path = "" }) => {
          if (path !== "" && !validPath(path)) throw new Error("Invalid directory path.");
          return { entries: await listDirectory(storage, null, path) };
        },
      ),
      tool(
        "underwritten_read",
        "Read a saved Underwritten browser text file, not unsaved edits.",
        { path: pathField },
        ["path"],
        async ({ path }) => {
          if (!validPath(path)) throw new Error("Invalid file path.");
          return { path, content: await readFile(storage, null, path) };
        },
      ),
      tool(
        "underwritten_write",
        "Create a browser text file, or replace one only if expectedContent matches the last read. Never edits unsaved drafts.",
        {
          path: pathField,
          content: { type: "string" },
          expectedContent: {
            type: "string",
            description: "Exact saved text returned by underwritten_read. Omit only for new files.",
          },
        },
        ["path", "content"],
        async ({ path, content, expectedContent }, check) => {
          if (
            !validPath(path) ||
            typeof content !== "string" ||
            (expectedContent !== undefined && typeof expectedContent !== "string")
          )
            throw new Error("Invalid text file or path.");
          decodeTextFileContent(new TextEncoder().encode(content), path);
          const guard = () => {
            check();
            if (latest.current.blocked(path)) throw new Error("Save or resolve local edits first.");
          };
          return navigator.locks.request(`underwritten:write:${path}`, async () => {
            guard();
            if (expectedContent === undefined) {
              try {
                await readFile(storage, null, path);
                throw new Error("File exists. Read it and supply expectedContent.");
              } catch (e) {
                if (!(e instanceof DOMException && e.name === "NotFoundError")) throw e;
              }
              guard();
              await writeFile(storage, null, path, content);
            } else {
              const saved = await updateExistingFile(storage, null, path, content, (disk) => {
                guard();
                return disk === expectedContent;
              });
              if (!saved) throw new Error("File changed. Read it again before updating.");
            }
            check();
            await latest.current.changed(path, content);
            return { path };
          });
        },
      ),
    ];
    setError(false);
    async function register(ctx: Context) {
      try {
        for (const entry of tools) {
          if (signal.aborted) return;
          const registration = ctx.registerTool(entry, { signal });
          registered.push(entry.name);
          await registration;
        }
      } catch {
        if (!signal.aborted) {
          cleanup();
          setError(true);
        }
      }
    }
    void register(api);
    return cleanup;
  }, [enabled, api]);
  return { supported: !!api?.registerTool, error: enabled && error };
}
