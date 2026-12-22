import { Fragment, type KeyboardEvent, useRef, useEffect, useState } from "react";
import {
  Check,
  X,
  ChevronsDownUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Ellipsis,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  PencilLine,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";

import { BrandNavigation } from "./brand-navigation";
import { dirname } from "../editor/markdown";
import type { BrowserTreeEntry, FileStorageMode } from "../lib/file-system";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

export type SidebarSide = "left" | "right";

type FileSidebarProps = {
  collapsed: boolean;
  currentFilePath: string | null;
  entriesByPath: Record<string, BrowserTreeEntry[]>;
  errorMessage: string | null;
  expandedDirectories: string[];
  folderName: string | null;
  hasUnsavedChanges: boolean;
  isInitializingRoot: boolean;
  loadingPaths: string[];
  nativeFolderSupported: boolean;
  onChangeFolder: () => void;
  onCollapsedChange: (collapsed: boolean) => void;
  onCollapseAll: () => void;
  onCreateFolder: (parent: string, name: string) => Promise<void>;
  onDeleteEntry: (entry: BrowserTreeEntry) => void;
  onExportCurrentFile: () => void;
  onExportWorkspace: () => void;
  onMovePath: (sourcePath: string, destinationDirectoryPath: string) => void;
  onNewFile: () => void;
  onOpenFile: (filePath: string) => void;
  onRenameEntry: (entry: BrowserTreeEntry, name: string) => Promise<void>;
  onRefresh: () => void;
  onSelectEntry: (entry: BrowserTreeEntry | null) => void;
  onSave: () => void;
  onSaveAs: () => void;
  onToggleDirectory: (directoryPath: string) => void;
  selectedPath: string | null;
  saveDisabled?: boolean;
  side: SidebarSide;
  storageMode: FileStorageMode;
};

function formatTimestamp(updatedAt: number | null) {
  if (updatedAt === null) return "";

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(updatedAt);
}

function pathDepth(path: string) {
  return path.split("/").filter(Boolean).length;
}

function useIsMobileViewport() {
  const [isMobileViewport, setIsMobileViewport] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(max-width: 1023px)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;

    const mediaQuery = window.matchMedia("(max-width: 1023px)");
    const updateMatches = (matches: boolean) => {
      setIsMobileViewport(matches);
    };

    updateMatches(mediaQuery.matches);

    if (typeof mediaQuery.addEventListener === "function") {
      const handleChange = (event: MediaQueryListEvent) => {
        updateMatches(event.matches);
      };

      mediaQuery.addEventListener("change", handleChange);
      return () => {
        mediaQuery.removeEventListener("change", handleChange);
      };
    }

    const legacyListener = (event: MediaQueryListEvent) => {
      updateMatches(event.matches);
    };

    mediaQuery.addListener(legacyListener);
    return () => {
      mediaQuery.removeListener(legacyListener);
    };
  }, []);

  return isMobileViewport;
}

function SaveButtonIcon({ hasUnsavedChanges }: { hasUnsavedChanges: boolean }) {
  return (
    <span className="relative inline-flex shrink-0">
      <Save className="h-4 w-4" />
      {hasUnsavedChanges ? (
        <span
          aria-label="Unsaved"
          className="group/unsaved absolute -right-1 -top-1 flex h-2.5 w-2.5 items-center justify-center"
          data-testid="unsaved-indicator"
          title="Unsaved"
        >
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full border border-background bg-orange-500 shadow-sm"
          />
          <span className="pointer-events-none absolute -top-8 right-0 rounded-md bg-foreground px-2 py-1 text-[10px] font-medium whitespace-nowrap text-background opacity-0 shadow-sm transition-opacity group-hover/unsaved:opacity-100">
            Unsaved
          </span>
        </span>
      ) : null}
    </span>
  );
}

function EntryNameInput({
  entry,
  parent,
  onCancel,
  onSubmit,
}: {
  entry?: BrowserTreeEntry;
  parent: string;
  onCancel: (restoreFocus: boolean) => void;
  onSubmit: (name: string) => Promise<void>;
}) {
  const Icon = entry?.kind === "file" ? FileText : Folder;
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  return (
    <form
      style={{ paddingLeft: 24 + pathDepth(parent) * 16 }}
      className="py-1 pr-1"
      onBlur={(event) => {
        if (!pending && !event.currentTarget.contains(event.relatedTarget)) onCancel(false);
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        const name = event.currentTarget.elements.namedItem("name") as HTMLInputElement;
        const value = name.value.trim();
        if (!value || value === "." || value === ".." || /[\\/:*?"<>|]/.test(value)) {
          setError("Enter a name without path separators or reserved characters.");
          return;
        }
        setPending(true);
        try {
          await onSubmit(value);
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Could not save the name.");
          setPending(false);
          name.focus();
        }
      }}
    >
      <div className="flex items-center gap-1.5">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <input
          name="name"
          aria-label={entry ? "Rename" : "Folder name"}
          defaultValue={entry?.name}
          onFocus={(event) => {
            const end = entry?.kind === "file" ? entry.name.lastIndexOf(".") : -1;
            event.target.setSelectionRange(0, end > 0 ? end : event.target.value.length);
          }}
          autoFocus
          autoComplete="off"
          aria-invalid={!!error}
          readOnly={pending}
          className="h-8 min-w-0 flex-1 rounded-sm border border-primary/60 bg-background px-1 text-base outline-none aria-invalid:border-destructive lg:h-6 lg:text-[13px]"
          onChange={() => setError("")}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape" && !pending) {
              event.preventDefault();
              onCancel(true);
            }
          }}
        />
        <Button
          aria-label="Confirm name"
          size="icon-sm"
          variant="ghost"
          type="submit"
          disabled={pending}
          onMouseDown={(event) => event.preventDefault()}
        >
          <Check className="size-4" />
        </Button>
        <Button
          aria-label="Cancel name"
          size="icon-sm"
          variant="ghost"
          type="button"
          disabled={pending}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onCancel(true)}
        >
          <X className="size-4" />
        </Button>
      </div>
      {error && (
        <p className="mt-1 text-xs break-words text-destructive" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function FileSidebar({
  collapsed,
  currentFilePath,
  entriesByPath,
  errorMessage,
  expandedDirectories,
  folderName,
  hasUnsavedChanges,
  isInitializingRoot,
  loadingPaths,
  nativeFolderSupported,
  onChangeFolder,
  onCollapsedChange,
  onCollapseAll,
  onCreateFolder,
  onDeleteEntry,
  onExportCurrentFile,
  onExportWorkspace,
  onMovePath,
  onNewFile,
  onOpenFile,
  onRenameEntry,
  onRefresh,
  onSelectEntry,
  onSave,
  onSaveAs,
  onToggleDirectory,
  selectedPath,
  saveDisabled = false,
  side,
  storageMode,
}: FileSidebarProps) {
  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const isMobileViewport = useIsMobileViewport();
  const isOriginStorage = storageMode === "origin-private";
  const storageLabel = storageMode === "native-folder" ? "Native Folder" : "Origin Storage";
  const CollapseIcon = side === "right" ? ChevronRight : ChevronLeft;
  const ExpandIcon = side === "right" ? ChevronLeft : ChevronRight;
  const sidebarPositionClass =
    side === "right" ? "lg:fixed lg:right-0 lg:left-auto" : "lg:fixed lg:left-0 lg:right-auto";
  const sidebarDividerClass = side === "right" ? "lg:border-l" : "lg:border-r";
  const rootEntries = entriesByPath[""] ?? [];

  const MobileToggleIcon = collapsed ? ChevronUp : ChevronDown;
  const toggleButtonLabel = isMobileViewport
    ? collapsed
      ? "Open file drawer"
      : "Close file drawer"
    : collapsed
      ? "Expand file sidebar"
      : "Collapse file sidebar";

  const isValidDropTarget = (sourcePath: string, destinationDirectoryPath: string) => {
    const sourceName = sourcePath.split("/").filter(Boolean).at(-1);
    if (!sourceName) return false;

    const destinationPath = [destinationDirectoryPath, sourceName].filter(Boolean).join("/");
    return destinationPath !== sourcePath && !destinationPath.startsWith(`${sourcePath}/`);
  };

  const treeRef = useRef<HTMLDivElement>(null);
  const visible: BrowserTreeEntry[] = [];
  function collect(directory: string) {
    for (const entry of entriesByPath[directory] ?? []) {
      visible.push(entry);
      if (entry.kind === "directory" && expandedDirectories.includes(entry.path))
        collect(entry.path);
    }
  }
  collect("");
  const selected = visible.find((entry) => entry.path === selectedPath);

  const [menuPath, setMenuPath] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  function focusSelection() {
    requestAnimationFrame(() =>
      treeRef.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus(),
    );
  }

  function navigate(event: KeyboardEvent, entry: BrowserTreeEntry, index: number) {
    const expanded = expandedDirectories.includes(entry.path);
    let target: number;
    switch (event.key) {
      case "F2":
      case "Delete":
      case "ContextMenu":
        event.preventDefault();
        event.stopPropagation();
        onSelectEntry(entry);
        if (event.key === "Delete") onDeleteEntry(entry);
        else if (event.key === "F2") setRenaming(entry.path);
        else setMenuPath(entry.path);
        return;
      case "ArrowUp":
        target = index - 1;
        break;
      case "ArrowDown":
        target = index + 1;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = visible.length - 1;
        break;
      case "ArrowLeft":
        target = visible.findIndex(
          (item) => item.path === entry.path.split("/").slice(0, -1).join("/"),
        );
        if (expanded) {
          onToggleDirectory(entry.path);
          target = index;
        }
        break;
      case "ArrowRight":
        target = index;
        if (entry.kind === "directory" && !expanded) onToggleDirectory(entry.path);
        else if (expanded && visible[index + 1]?.path.startsWith(`${entry.path}/`)) target++;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    const next = visible[target];
    if (next) {
      onSelectEntry(next);
      treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[target]?.focus();
    }
  }

  const [creating, setCreating] = useState<string | null>(null);
  function createFolder(parent: string) {
    if (parent && !expandedDirectories.includes(parent)) onToggleDirectory(parent);
    setCreating(parent);
  }
  function renderCreate(parent: string) {
    if (creating !== parent) return null;
    return (
      <EntryNameInput
        parent={parent}
        onCancel={(restoreFocus) => {
          setCreating(null);
          if (restoreFocus) focusSelection();
        }}
        onSubmit={async (name) => {
          await onCreateFolder(parent, name);
          setCreating(null);
          focusSelection();
        }}
      />
    );
  }

  const renderTree = () => (
    <div ref={treeRef} role="tree" aria-label="Files">
      {renderCreate("")}
      {visible.map((entry, index) => {
        const isDirectory = entry.kind === "directory";
        const isExpanded = expandedDirectories.includes(entry.path);
        const isSelected = selectedPath === entry.path;
        const active = currentFilePath === entry.path;
        const isDropTarget = dropTargetPath === entry.path;
        if (entry.path === renaming)
          return (
            <EntryNameInput
              key={entry.path}
              entry={entry}
              parent={dirname(entry.path)}
              onCancel={(restoreFocus) => {
                setRenaming(null);
                if (restoreFocus) focusSelection();
              }}
              onSubmit={async (name) => {
                if (name !== entry.name) await onRenameEntry(entry, name);
                setRenaming(null);
                focusSelection();
              }}
            />
          );
        const depth = pathDepth(entry.path);
        const Icon = isDirectory ? (isExpanded ? FolderOpen : Folder) : FileText;
        const Chevron = isExpanded ? ChevronDown : ChevronRight;
        return (
          <Fragment key={entry.path}>
            <div
              role="none"
              className={`group/row flex items-center rounded-sm ${isDropTarget ? "bg-primary/15 ring-1 ring-inset ring-primary/50" : isSelected ? "bg-primary/10" : "hover:bg-muted"}`}
              onContextMenu={(event) => {
                event.preventDefault();
                onSelectEntry(entry);
                setMenuPath(entry.path);
              }}
              data-drop-target={isDropTarget}
              data-testid={`tree-row-${entry.path}`}
              onDragOver={(event) => {
                if (!isDirectory) return;
                if (!draggedPath || !isValidDropTarget(draggedPath, entry.path)) return;
                event.preventDefault();
                event.stopPropagation();
                if (dropTargetPath !== entry.path) {
                  setDropTargetPath(entry.path);
                }
              }}
              onDragLeave={(event) => {
                if (!isDirectory) return;
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                if (dropTargetPath === entry.path) {
                  setDropTargetPath(null);
                }
              }}
              onDrop={(event) => {
                if (!isDirectory) return;
                const sourcePath = event.dataTransfer.getData("text/plain");
                if (!sourcePath || !isValidDropTarget(sourcePath, entry.path)) return;
                event.preventDefault();
                event.stopPropagation();
                setDropTargetPath(null);
                onMovePath(sourcePath, entry.path);
              }}
            >
              <button
                role="treeitem"
                aria-label={entry.name}
                aria-level={depth}
                aria-expanded={isDirectory ? isExpanded : undefined}
                aria-selected={isSelected}
                aria-current={active || undefined}
                aria-busy={loadingPaths.includes(entry.path)}
                tabIndex={isSelected || (!selected && index === 0) ? 0 : -1}
                title={[entry.path, formatTimestamp(entry.updatedAt)].filter(Boolean).join(" · ")}
                style={{ paddingLeft: 4 + (depth - 1) * 16 }}
                className={`flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left text-sm focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary/60 lg:h-7 lg:text-[13px] ${active ? "font-semibold text-foreground" : "text-foreground/80"}`}
                data-testid={`tree-entry-${entry.path}`}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", entry.path);
                  event.dataTransfer.effectAllowed = "move";
                  setDraggedPath(entry.path);
                }}
                onDragEnd={() => {
                  setDraggedPath(null);
                  setDropTargetPath(null);
                }}
                onKeyDown={(event) => navigate(event, entry, index)}
                onClick={() => {
                  onSelectEntry(entry);
                  if (isDirectory) onToggleDirectory(entry.path);
                  else onOpenFile(entry.path);
                }}
                type="button"
              >
                <span className="size-3.5 shrink-0 text-muted-foreground">
                  {isDirectory && (
                    <Chevron className="size-3.5" data-testid={`tree-toggle-${entry.path}`} />
                  )}
                </span>
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{entry.name}</span>
                {active && (
                  <span
                    className={`mr-2 ml-auto size-1.5 shrink-0 rounded-full ${hasUnsavedChanges ? "bg-orange-500" : "bg-primary/60"}`}
                  />
                )}
              </button>
              <DropdownMenu
                open={menuPath === entry.path}
                onOpenChange={(open) => {
                  if (open) onSelectEntry(entry);
                  setMenuPath(open ? entry.path : null);
                }}
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Actions for ${entry.name}`}
                    className="flex size-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-primary/10 lg:size-6 lg:opacity-0 lg:group-hover/row:opacity-100 lg:group-focus-within/row:opacity-100 lg:data-[state=open]:opacity-100"
                  >
                    <Ellipsis className="size-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  onCloseAutoFocus={(event) => event.preventDefault()}
                >
                  {isDirectory ? (
                    <DropdownMenuItem onSelect={() => createFolder(entry.path)}>
                      <FolderPlus />
                      New folder
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => onOpenFile(entry.path)}>
                      <FileText />
                      Open
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    data-testid="sidebar-rename"
                    onSelect={() => setRenaming(entry.path)}
                  >
                    <PencilLine />
                    Rename<span className="ml-auto pl-4 text-xs text-muted-foreground">F2</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="sidebar-delete"
                    variant="destructive"
                    onSelect={() => onDeleteEntry(entry)}
                  >
                    <Trash2 />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {isDirectory && renderCreate(entry.path)}
          </Fragment>
        );
      })}
    </div>
  );

  const renderCompactActionButtons = (direction: "column" | "row") => {
    const isRowLayout = direction === "row";

    return (
      <div
        className={
          isRowLayout
            ? "flex min-w-0 flex-1 items-center justify-end gap-2 overflow-x-auto"
            : "mt-4 flex flex-col items-center gap-2"
        }
      >
        <Button
          aria-label="New file"
          className={isRowLayout ? "shrink-0 rounded-2xl" : undefined}
          data-testid="sidebar-new-file"
          onClick={onNewFile}
          size={isRowLayout ? "icon" : "icon-sm"}
          type="button"
          variant="outline"
        >
          <FilePlus2 className="h-4 w-4" />
        </Button>
        <Button
          aria-label="Save file"
          className={isRowLayout ? "shrink-0 rounded-2xl" : undefined}
          data-testid="sidebar-save"
          disabled={saveDisabled}
          onContextMenu={(event) => {
            event.preventDefault();
            onSaveAs();
          }}
          onClick={onSave}
          size={isRowLayout ? "icon" : "icon-sm"}
          type="button"
          variant="outline"
        >
          <SaveButtonIcon hasUnsavedChanges={hasUnsavedChanges} />
        </Button>
      </div>
    );
  };

  const renderExpandedContent = () => (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between border-y border-border/60 py-1 text-muted-foreground">
        <Button
          aria-label="New file"
          title="New file"
          data-testid="sidebar-new-file"
          onClick={onNewFile}
          type="button"
          variant="ghost"
          size="icon-sm"
        >
          <FilePlus2 className="h-4 w-4" />
        </Button>
        <Button
          aria-label="New folder"
          title="New folder"
          data-testid="sidebar-new-folder"
          onClick={() =>
            createFolder(
              selected?.kind === "directory" ? selected.path : dirname(selected?.path ?? ""),
            )
          }
          type="button"
          variant="ghost"
          size="icon-sm"
        >
          <FolderPlus className="h-4 w-4" />
        </Button>
        <Button
          aria-label="Save file"
          title="Save file"
          data-testid="sidebar-save"
          disabled={saveDisabled}
          onContextMenu={(event) => {
            event.preventDefault();
            onSaveAs();
          }}
          onClick={onSave}
          type="button"
          variant="ghost"
          size="icon-sm"
        >
          <SaveButtonIcon hasUnsavedChanges={hasUnsavedChanges} />
        </Button>
        {isOriginStorage ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label="Export"
                title="Export"
                data-testid="sidebar-export"
                type="button"
                variant="ghost"
                size="icon-sm"
              >
                <Download className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                data-testid="sidebar-export-current-file"
                onClick={onExportCurrentFile}
              >
                Export current file
              </DropdownMenuItem>
              <DropdownMenuItem data-testid="sidebar-export-workspace" onClick={onExportWorkspace}>
                Export workspace as ZIP
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button
            aria-label="Change folder"
            title="Change folder"
            data-testid="sidebar-change-folder"
            disabled={!nativeFolderSupported}
            onClick={onChangeFolder}
            type="button"
            variant="ghost"
            size="icon-sm"
          >
            <FolderOpen className="h-4 w-4" />
          </Button>
        )}
        <Button
          aria-label="Collapse all folders"
          title="Collapse all folders"
          onClick={onCollapseAll}
          variant="ghost"
          size="icon-sm"
        >
          <ChevronsDownUp className="size-4" />
        </Button>
        <Button
          aria-label="Refresh files"
          title="Refresh files"
          onClick={onRefresh}
          variant="ghost"
          size="icon-sm"
        >
          <RefreshCw className="size-4" />
        </Button>
      </div>
      {errorMessage && !isInitializingRoot ? (
        <div
          className="mb-4 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          data-testid="file-error"
        >
          {errorMessage}
        </div>
      ) : null}

      {!nativeFolderSupported && storageMode === "native-folder" ? (
        <div className="border-b border-border/50 pb-4 text-sm text-muted-foreground">
          Native folder access is unavailable in this browser.
        </div>
      ) : isInitializingRoot ||
        (loadingPaths.includes("") && rootEntries.length === 0 && creating === null) ? (
        <p className="text-sm text-muted-foreground">Loading files…</p>
      ) : (
        <div
          className="min-h-0 flex-1 overflow-auto"
          data-testid="tree-root-dropzone"
          onDragOver={(event) => {
            if (!draggedPath || !isValidDropTarget(draggedPath, "")) return;
            event.preventDefault();
            event.stopPropagation();
            if (dropTargetPath !== "") {
              setDropTargetPath("");
            }
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            if (dropTargetPath === "") {
              setDropTargetPath(null);
            }
          }}
          onDrop={(event) => {
            const sourcePath = event.dataTransfer.getData("text/plain");
            if (!sourcePath || !isValidDropTarget(sourcePath, "")) return;
            event.preventDefault();
            event.stopPropagation();
            setDropTargetPath(null);
            onMovePath(sourcePath, "");
          }}
        >
          <button
            type="button"
            onClick={() => onSelectEntry(null)}
            className={`sticky top-0 z-10 mb-1 flex w-full items-center gap-2 rounded-sm px-1 py-1.5 text-xs transition-colors ${
              dropTargetPath === ""
                ? "bg-accent text-foreground"
                : "bg-background text-muted-foreground hover:bg-muted"
            }`}
            data-drop-target={dropTargetPath === ""}
            data-testid="tree-root-row"
          >
            <FolderOpen className="h-4 w-4 shrink-0" />
            <span
              className="truncate font-medium"
              data-testid={isOriginStorage ? undefined : "native-folder-name"}
            >
              {isOriginStorage ? "Workspace" : (folderName ?? "No native folder selected")}
            </span>
            {draggedPath && <span className="ml-auto">Move to root</span>}
          </button>
          {rootEntries.length === 0 && creating === null ? (
            <p className="px-1 py-3 text-sm text-muted-foreground">No files or folders yet.</p>
          ) : (
            renderTree()
          )}
        </div>
      )}
      <div
        className={
          currentFilePath
            ? "flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"
            : "sr-only"
        }
      >
        <FileText className="size-3.5 shrink-0" />
        <span
          className="truncate"
          title={currentFilePath ?? undefined}
          data-testid="current-file-name"
        >
          {currentFilePath ?? "Not saved yet"}
        </span>
      </div>
      <footer className="mt-auto -mb-2 shrink-0 border-t border-border pt-2">
        <BrandNavigation variant="sidebar" />
      </footer>
    </div>
  );

  if (isMobileViewport) {
    return (
      <>
        {!collapsed ? (
          <button
            aria-hidden="true"
            className="fixed inset-0 z-30 bg-black/20 backdrop-blur-[1px] lg:hidden"
            onClick={() => onCollapsedChange(true)}
            type="button"
          />
        ) : null}

        <aside
          className={`fixed inset-x-3 bottom-3 z-40 overflow-hidden rounded-[1.75rem] border border-border/70 bg-background/95 shadow-2xl backdrop-blur transition-[max-height,padding] ${
            collapsed ? "px-3 py-3" : "flex max-h-[72vh] flex-col px-4 py-4"
          }`}
          data-collapsed={collapsed}
          data-mobile-layout="drawer"
          data-side={side}
          data-testid="file-sidebar"
        >
          {collapsed ? (
            <div className="flex items-center gap-2">
              <Button
                aria-label={toggleButtonLabel}
                className="shrink-0 rounded-2xl"
                data-testid="sidebar-toggle"
                onClick={() => onCollapsedChange(false)}
                size="icon"
                type="button"
                variant="ghost"
              >
                <MobileToggleIcon className="h-4 w-4" />
              </Button>

              {renderCompactActionButtons("row")}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-2 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-foreground">
                    Explorer
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">{storageLabel}</p>
                </div>

                <Button
                  aria-label={toggleButtonLabel}
                  data-testid="sidebar-toggle"
                  onClick={() => onCollapsedChange(true)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <MobileToggleIcon className="h-4 w-4" />
                </Button>
              </div>

              {renderExpandedContent()}
            </div>
          )}
        </aside>
      </>
    );
  }

  return (
    <aside
      className={`w-full shrink-0 bg-muted/30 lg:top-0 lg:bottom-0 lg:z-20 lg:flex lg:h-screen lg:flex-col lg:overflow-hidden ${sidebarPositionClass} ${sidebarDividerClass} ${
        collapsed ? "px-1 py-3 lg:w-14" : "px-3 py-4 lg:w-80"
      }`}
      data-collapsed={collapsed}
      data-mobile-layout="sidebar"
      data-side={side}
      data-testid="file-sidebar"
    >
      <div
        className={`flex gap-3 ${
          collapsed ? "justify-center" : "mb-3 items-center justify-between"
        }`}
      >
        <Button
          aria-label={toggleButtonLabel}
          data-testid="sidebar-toggle"
          onClick={() => onCollapsedChange(!collapsed)}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          {collapsed ? <ExpandIcon className="h-4 w-4" /> : <CollapseIcon className="h-4 w-4" />}
        </Button>

        {!collapsed ? (
          <div className="min-w-0 flex-1">
            <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-foreground">
              Explorer
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{storageLabel}</p>
          </div>
        ) : null}
      </div>

      {collapsed ? (
        <>
          {renderCompactActionButtons("column")}
          <div className="mt-auto flex justify-center">
            <BrandNavigation variant="compact" />
          </div>
        </>
      ) : (
        renderExpandedContent()
      )}
    </aside>
  );
}
