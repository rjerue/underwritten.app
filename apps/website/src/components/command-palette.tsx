import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  scanFiles,
  searchText,
  type Destination,
  type Hit,
  type PaletteFile,
} from "../lib/palette-files";
import { Button } from "./ui/button";

type Result = { label: string; run: () => void; keepOpen?: boolean; detail?: string };
const modes = ["Commands", "Quick Open", "Search workspace", "Outline"] as const;
type Mode = (typeof modes)[number];

function outline(
  file: PaletteFile,
  matches: (name: string) => boolean,
  navigate: (target: Destination) => void,
) {
  const headings: Result[] = [];
  let fence = "";
  let offset = 0;
  for (const [index, line] of file.text.split("\n").entries()) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (delimiter?.startsWith(fence) && line.trim() === delimiter) fence = "";
    } else if (delimiter) {
      fence = delimiter;
    } else {
      const heading = /^ {0,3}(#{1,6})[ \t]+(\S.*)/.exec(line);
      if (heading) {
        const label = heading[2].replace(/\s+#+\s*$/, "").trimEnd();
        const start = offset + line.length - heading[2].length;
        if (matches(label))
          headings.push({
            label,
            detail: `H${heading[1].length} · Line ${index + 1}`,
            run: () => navigate({ file, offset: start, length: label.length }),
          });
      }
    }
    offset += line.length + 1;
  }
  return headings;
}

export function CommandPalette({
  commands,
  folder,
  getTabs,
  activeTab,
  navigate,
}: {
  commands: Result[];
  folder?: FileSystemDirectoryHandle | null;
  getTabs: () => PaletteFile[];
  activeTab: number;
  navigate: (target: Destination) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  function show(next: Mode) {
    setMode(next);
    setQuery("");
    setIndex(0);
    dialog.current?.showModal();
    input.current?.focus();
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const search = event.key.toLowerCase() === "f" && event.shiftKey;
      if (!search && event.key.toLowerCase() !== "p") return;
      event.preventDefault();
      event.stopPropagation();
      show(search ? "Search workspace" : event.shiftKey ? "Commands" : "Quick Open");
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, []);
  const [files, setFiles] = useState<PaletteFile[]>([]);
  const [status, setStatus] = useState("");
  const scanning = mode === "Quick Open" || mode === "Search workspace";
  useEffect(() => {
    if (!scanning) return;
    const controller = new AbortController();
    const { signal } = controller;
    setStatus("Scanning workspace…");
    async function start() {
      try {
        const root = folder === undefined ? await navigator.storage.getDirectory() : folder;
        const partial = await scanFiles(root, signal, setFiles);
        if (!signal.aborted) setStatus(partial ? "Some files skipped" : "");
      } catch {
        if (!signal.aborted) setStatus("Workspace unavailable");
      }
    }
    void start();
    return () => {
      controller.abort();
      setFiles([]);
      setStatus("");
    };
  }, [scanning, folder]);
  const matches = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const actions: Result[] = [
    { label: "Quick Open", detail: "Ctrl/⌘ P", keepOpen: true, run: () => show("Quick Open") },
    {
      label: "Search workspace",
      detail: "Ctrl/⌘ Shift F",
      keepOpen: true,
      run: () => show("Search workspace"),
    },
    { label: "Document outline", keepOpen: true, run: () => show("Outline") },
    ...commands,
  ];
  const tabs = useMemo(
    () => (scanning || mode === "Outline" ? getTabs() : []),
    [getTabs, scanning, mode],
  );
  const documents = useMemo(() => {
    const paths = new Set(tabs.filter((tab) => !tab.untitled).map((tab) => tab.path));
    return [...tabs, ...files.filter((f) => !paths.has(f.path))];
  }, [tabs, files]);
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    if (mode !== "Search workspace" || !query) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      const next = await searchText(documents, query, signal);
      if (!signal.aborted) setHits(next);
    }, 80);
    return () => {
      setHits([]);
      clearTimeout(timer);
      controller.abort();
    };
  }, [documents, mode, query]);
  const results: Result[] = !mode
    ? []
    : mode === "Outline"
      ? outline(tabs[activeTab], matches, navigate)
      : mode === "Search workspace"
        ? hits.map((hit) => ({
            label: hit.snippet,
            detail: `${hit.file.path}:${hit.line}`,
            run: () => navigate(hit),
          }))
        : mode === "Quick Open"
          ? documents
              .filter((f) => matches(f.path))
              .sort((a, b) => a.path.localeCompare(b.path))
              .slice(0, 100)
              .map((f) => ({ label: f.path, run: () => navigate({ file: f }) }))
          : actions.filter((item) => matches(item.label));
  const active = Math.min(index, results.length - 1);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, mode, query]);
  function choose(item: Result) {
    if (!item.keepOpen) dialog.current?.close();
    item.run();
  }
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Open command palette"
        title="Command palette (Ctrl/⌘ Shift P)"
        onClick={() => show("Commands")}
      >
        <Search className="size-4" />
      </Button>
      <dialog
        ref={dialog}
        aria-label="Workspace navigation"
        onClose={() => {
          if (!dialog.current?.open) setMode(null);
        }}
        className="fixed inset-x-0 top-[10dvh] mx-auto w-[min(36rem,94vw)] rounded-xl border bg-background text-foreground shadow-xl backdrop:bg-black/35"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="flex flex-wrap items-center gap-1 border-b p-2">
          {modes.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={mode === name}
              className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground hover:bg-muted"
              onClick={() => show(name)}
            >
              {name === "Search workspace" ? "Search" : name}
            </button>
          ))}
          <Button
            className="ml-auto"
            size="icon"
            variant="ghost"
            aria-label="Close palette"
            onClick={() => dialog.current?.close()}
          >
            <X className="size-4" />
          </Button>
        </div>
        <div className="flex items-center gap-3 px-4 py-3">
          <Search className="size-4 text-muted-foreground" />
          <input
            ref={input}
            role="combobox"
            maxLength={512}
            aria-label={mode ?? "Commands"}
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={active >= 0 ? `palette-${active}` : undefined}
            className="w-full bg-transparent text-base outline-none"
            placeholder={
              mode === "Outline"
                ? "Filter headings…"
                : mode === "Search workspace"
                  ? "Search text across files…"
                  : scanning
                    ? "Filter by file name or path…"
                    : "Type a command…"
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !results.length) return;
              if (e.key === "Enter") {
                e.preventDefault();
                choose(results[active]);
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setIndex(
                  (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length,
                );
              }
            }}
          />
        </div>
        <div
          id="palette-list"
          role="listbox"
          aria-label="Results"
          className="max-h-[48dvh] overflow-auto p-2 pt-0"
        >
          {results.map((item, i) => (
            <button
              type="button"
              tabIndex={-1}
              role="option"
              id={`palette-${i}`}
              key={i}
              aria-selected={active === i}
              onClick={() => choose(item)}
              className="block w-full cursor-pointer rounded-md px-3 py-2 text-left text-sm hover:bg-muted aria-selected:bg-primary/10 aria-selected:text-primary"
            >
              <span className="block truncate">{item.label}</span>
              {item.detail && (
                <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
              )}
            </button>
          ))}
        </div>
        <div role="status" className="border-t px-4 py-2 text-xs text-muted-foreground">
          {scanning && results.length === 100 && "First 100 results · "}
          {status && `${status} · `}
          {results.length
            ? "↑ ↓ Navigate · Enter Open · Esc Close"
            : mode === "Search workspace" && !query
              ? "Type to search all files"
              : mode === "Outline"
                ? "No headings found"
                : "No results"}
        </div>
      </dialog>
    </>
  );
}
