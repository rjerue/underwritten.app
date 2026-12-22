import { History, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";

type Scope = { path: string; folder: FileSystemDirectoryHandle | null };
type Version = Scope & { text: string; label: string; time: number; id: string };
const database = "underwritten.local-history";

function request<T>(operation: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

const historyLimit = 6 * 1024 * 1024;

export async function backupForReview(scope: Scope, text: string) {
  if (text.length > historyLimit) {
    return window.confirm(
      "Your draft is too large for local history. Replace it without a backup? Unsaved changes will be lost. Cancel to keep your draft.",
    );
  }
  await versions(scope, { label: "Before review", text });
  return true;
}

// isSameEntry is asynchronous and can outlive a transaction. Serialize read/modify/write
// across tabs, and keep only a bounded journal, including its directory handles.
export async function versions(scope: Scope, change?: "clear" | Pick<Version, "label" | "text">) {
  return navigator.locks.request(database, async () => {
    const open = indexedDB.open(database, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("versions");
    const db = await request(open);
    try {
      const rows: Version[] =
        (await request(db.transaction("versions").objectStore("versions").get(1))) ?? [];
      const matches = new Set<string>();
      for (const row of rows) {
        if (scope.path !== row.path) continue;
        if (
          scope.folder && row.folder
            ? await scope.folder.isSameEntry(row.folder)
            : scope.folder === row.folder
        )
          matches.add(row.id);
      }
      const current = rows.filter((row) => matches.has(row.id));
      if (
        !change ||
        (change !== "clear" && change.label === "Automatic" && current[0]?.text === change.text)
      )
        return current;
      let next: Version[];
      if (change === "clear") next = rows.filter((row) => !matches.has(row.id));
      else {
        const entry = { ...scope, ...change, time: Date.now(), id: crypto.randomUUID() };
        matches.add(entry.id);
        rows.unshift(entry);
        let count = 0;
        let remaining = historyLimit;
        next = rows
          .filter((row) => {
            if (matches.has(row.id) && ++count > 25) return false;
            remaining -= row.text.length;
            return remaining >= 0;
          })
          .slice(0, 150);
        if (!next.length) throw new Error("Document too large for history");
      }
      const tx = db.transaction("versions", "readwrite");
      tx.objectStore("versions").put(next, 1);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      return next.filter((row) => matches.has(row.id));
    } finally {
      db.close();
    }
  });
}

function Diff({ before, after }: { before: string; after: string }) {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  let end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const lines = (rows: string[], prefix: string) =>
    rows.map((line) => prefix + " " + line + "\n").join("");
  return (
    <pre
      data-testid="version-diff"
      className="max-h-64 overflow-auto rounded-md border p-3 text-xs whitespace-pre-wrap break-all"
    >
      {before === after ? (
        "No changes"
      ) : (
        <>
          {lines(a.slice(Math.max(0, start - 2), start), " ")}
          <span className="bg-red-500/15">{lines(a.slice(start, a.length - end), "-")}</span>
          <span className="bg-emerald-500/15">{lines(b.slice(start, b.length - end), "+")}</span>
          {lines(a.slice(a.length - end, a.length - end + 2), " ")}
        </>
      )}
    </pre>
  );
}

export function WorkspaceHistory({
  path,
  folder,
  native,
  text,
  saved,
  restore,
  review,
  toggle,
}: {
  review: boolean;
  toggle: (enabled: boolean) => void;
  path: string | null;
  folder: FileSystemDirectoryHandle | null;
  native: boolean;
  text: string;
  saved: string | null;
  restore: (value: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Version[]>([]);
  const [selected, select] = useState<Version>();
  const [error, setError] = useState(false);
  const requestId = useRef(0);
  const timer = useRef<number>(undefined);
  const update = useCallback(
    async (change?: Parameters<typeof versions>[1]) => {
      if (!path || (native && !folder)) return false;
      const id = ++requestId.current;
      try {
        const rows = await versions({ path, folder: native ? folder : null }, change);
        if (id !== requestId.current) return false;
        setItems(rows);
        setError(false);
        return true;
      } catch {
        if (id === requestId.current) setError(true);
        return false;
      }
    },
    [path, native, folder],
  );
  useEffect(() => {
    setItems([]);
    select(undefined);
    setError(false);
    return () => {
      requestId.current++;
    };
  }, [update]);
  useEffect(() => {
    void update(saved === null ? undefined : { label: "Automatic", text: saved });
  }, [update, saved]);
  useEffect(() => {
    if (text === saved) return;
    timer.current = window.setTimeout(() => void update({ label: "Automatic", text }), 1500);
    return () => window.clearTimeout(timer.current);
  }, [update, text, saved]);
  return (
    <>
      <Button
        data-testid="workspace-history"
        aria-label="Local history"
        title="Local history"
        variant="outline"
        size="icon"
        type="button"
        onClick={() => {
          void update();
          dialog.current?.showModal();
        }}
      >
        <History className="size-4" />
      </Button>
      <dialog
        ref={dialog}
        aria-label="Local history"
        onClose={() => select(undefined)}
        className="m-auto max-h-[85dvh] w-[min(94vw,38rem)] space-y-4 overflow-auto rounded-xl border bg-background p-5 text-sm text-foreground shadow-xl backdrop:bg-black/40"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Local history</h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close history"
            onClick={() => dialog.current?.close()}
          >
            <X className="size-4" />
          </Button>
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={review}
            onChange={(event) => toggle(event.target.checked)}
          />{" "}
          Review external edits
        </label>
        <p className="text-xs text-muted-foreground">
          Review changes to the open file before replacing your draft. History stays in this
          browser, up to 25 versions per file.
        </p>
        <p className="break-all text-muted-foreground">
          {path ?? "Save a file to keep local versions."}
        </p>
        {path && (!native || folder) && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void update({ label: "Checkpoint", text })}>
              Create checkpoint
            </Button>
            <Button
              variant="outline"
              disabled={!items.length}
              onClick={() => {
                if (window.confirm(`Clear local history for ${path}?`)) {
                  window.clearTimeout(timer.current);
                  select(undefined);
                  void update("clear");
                }
              }}
            >
              Clear history
            </Button>
          </div>
        )}
        {error && <p role="alert">Could not access local history.</p>}
        {selected && (
          <div className="space-y-2">
            <p>
              Current draft → {selected.label} · {new Date(selected.time).toLocaleString()}
            </p>
            <Diff before={text} after={selected.text} />
            <Button
              disabled={text === selected.text}
              onClick={async () => {
                window.clearTimeout(timer.current);
                if (await update({ label: "Before restore", text })) {
                  restore(selected.text);
                  select(undefined);
                  dialog.current?.close();
                }
              }}
            >
              Restore as draft
            </Button>
            <p className="text-xs text-muted-foreground">
              Your current draft is backed up first. Normal autosave settings apply.
            </p>
          </div>
        )}
        <div className="space-y-1">
          {items.map((item) => (
            <Button
              key={item.id}
              variant={selected === item ? "secondary" : "outline"}
              className="w-full justify-between"
              onClick={() => select(item)}
            >
              {item.label} <span>{new Date(item.time).toLocaleString()}</span>
            </Button>
          ))}
        </div>
      </dialog>
    </>
  );
}
export function ReviewChanges({
  before,
  after,
  accept,
  reject,
  saveAs,
  outdated,
  untitled,
}: {
  untitled?: boolean;
  reject?: () => void;
  saveAs?: () => void;
  outdated?: boolean;
  before: string;
  after: string;
  accept: () => Promise<boolean | "cancelled">;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<{ before: string; after: string }>();
  const [busy, setBusy] = useState(false);
  const [rejected, setRejected] = useState<string>();
  const [error, setError] = useState("");
  const stale = preview && (preview.before !== before || preview.after !== after);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p>
        {reject ? (
          "Bridge proposal · Not applied or saved."
        ) : (
          <>
            {rejected === after
              ? "Draft kept. Use Save As for a separate copy."
              : "External edit pending."}{" "}
            Save and autosave paused.
          </>
        )}
      </p>
      {saveAs && rejected === after && (
        <Button variant="outline" onClick={saveAs}>
          Save As
        </Button>
      )}
      <Button
        onClick={() => {
          setError("");
          setPreview({ before, after });
          dialog.current?.showModal();
        }}
      >
        Review changes
      </Button>
      <dialog
        ref={dialog}
        aria-label="Review changes"
        onClose={() => setPreview(undefined)}
        className="m-auto max-h-[85dvh] w-[min(94vw,38rem)] space-y-4 overflow-auto rounded-xl border bg-background p-5 text-foreground shadow-xl backdrop:bg-black/40"
      >
        <h2 className="text-lg font-semibold">Current draft → External edit</h2>
        {reject ? (
          <p>
            {outdated
              ? "Your draft changed. Reject this proposal and ask for a fresh edit."
              : "Bridge proposal, not yet written. Accept replaces your draft. Normal autosave settings apply."}
          </p>
        ) : (
          <p>
            Already written to storage. Accept opens the saved version. Reject keeps your draft
            without changing storage.
          </p>
        )}
        {!outdated && !untitled && (
          <p>
            {before.length > historyLimit
              ? "Your draft is too large for local history. You’ll be asked to confirm before replacing it without a backup."
              : "Accept backs up your current draft in local history first."}
          </p>
        )}
        {preview && <Diff {...preview} />}
        {(stale || error) && (
          <p role="alert">
            {stale ? "Content changed again. Close and review the latest version." : error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => dialog.current?.close()}>
            Close
          </Button>
          <Button
            variant="outline"
            disabled={busy || stale}
            onClick={() => {
              setRejected(after);
              dialog.current?.close();
              reject?.();
            }}
          >
            Reject
          </Button>
          <Button
            disabled={busy || stale || outdated}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await accept();
                if (result === "cancelled") return;
                if (result) dialog.current?.close();
                else setError("Content changed again. Close and review the latest version.");
              } catch {
                setError("Could not verify the file or back up your draft. No changes applied.");
              } finally {
                setBusy(false);
              }
            }}
          >
            Accept
          </Button>
        </div>
      </dialog>
    </div>
  );
}
