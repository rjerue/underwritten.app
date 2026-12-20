import { FileText, Plus, X } from "lucide-react";
import { useEffect, useRef } from "react";

type Tab = { path: string | null; title: string; dirty: boolean };
type Props = {
  tabs: Tab[];
  active: number;
  select: (index: number) => void;
  close: (index: number) => void;
  create: () => void;
  move: (from: number, to: number) => void;
};
export function DocumentTabs({ tabs, active, select, close, create, move }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  useEffect(() => {
    list.current
      ?.querySelector("[aria-selected=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);
  const names = tabs.map((t) => t.path?.split("/").at(-1) || t.title || "Untitled");
  return (
    <div className="flex min-w-0 items-center border-b border-border bg-muted/40">
      <div
        ref={list}
        role="tablist"
        aria-label="Open documents"
        className="flex min-w-0 overflow-x-auto [scrollbar-width:thin]"
      >
        {tabs.map((tab, i) => {
          const duplicate = names.indexOf(names[i]) !== names.lastIndexOf(names[i]);
          const name = duplicate ? tab.path || `${names[i]} ${i + 1}` : names[i];
          return (
            <div
              key={i}
              draggable
              onDragStart={(e) => {
                drag.current = i;
                e.dataTransfer.setData("text/x-underwritten-tab", String(i));
              }}
              onDragEnd={() => {
                drag.current = null;
              }}
              onDragOver={(e) => {
                if (drag.current !== null) e.preventDefault();
              }}
              onDrop={(e) => {
                if (drag.current !== null) {
                  e.preventDefault();
                  move(drag.current, i);
                  drag.current = null;
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) close(i);
              }}
              className={`group flex h-10 shrink-0 items-center border-r border-t-2 border-r-border pr-1 text-[13px] ${i === active ? "border-t-[var(--tab-accent)] bg-background text-foreground" : "border-t-transparent text-muted-foreground hover:bg-muted hover:text-foreground"}`}
            >
              <button
                type="button"
                role="tab"
                aria-label={name}
                aria-selected={i === active}
                data-dirty={tab.dirty}
                tabIndex={i === active ? 0 : -1}
                title={tab.path || name}
                className="flex h-full min-w-0 items-center gap-2 px-3"
                onClick={() => select(i)}
                onKeyDown={(e) => {
                  const last = tabs.length - 1;
                  const next = {
                    ArrowRight: i === last ? 0 : i + 1,
                    ArrowLeft: i === 0 ? last : i - 1,
                    Home: 0,
                    End: last,
                  }[e.key];
                  if (next !== undefined) {
                    e.preventDefault();
                    select(next);
                    list.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
                  }
                  if (e.key === "Delete") {
                    e.preventDefault();
                    close(i);
                  }
                }}
              >
                <FileText size={14} className="shrink-0 text-[var(--tab-accent)]" />
                <span className="max-w-44 truncate">{names[i]}</span>
                {duplicate && tab.path && (
                  <span className="max-w-24 truncate text-xs text-muted-foreground">
                    {tab.path.split("/").slice(0, -1).join("/") || "/"}
                  </span>
                )}
              </button>
              <button
                aria-label={`Close ${name}`}
                type="button"
                onClick={() => close(i)}
                className="group/close grid size-6 place-items-center rounded hover:bg-foreground/10"
              >
                {tab.dirty ? (
                  <>
                    <span
                      aria-label="Unsaved changes"
                      className="size-2 rounded-full bg-current group-hover/close:hidden"
                    />
                    <X size={14} className="hidden group-hover/close:block" />
                  </>
                ) : (
                  <X
                    size={14}
                    className={i === active ? "" : "opacity-50 group-hover:opacity-100"}
                  />
                )}
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="New tab"
        onClick={create}
        className="mx-1 grid size-8 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Plus size={16} />
      </button>
    </div>
  );
}
