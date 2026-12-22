import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "slate";
import { ReactEditor } from "slate-react";

export type PeerCursor = { block: number; offset: number } & (
  | { kind: "prose" | "code" }
  | { kind: "table"; row: number; column: number }
);

function index(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0x7fffffff;
}

export function parseCursor(value: unknown): PeerCursor | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, block, offset, row, column } = value as Record<string, unknown>;
  if (!index(block) || !index(offset)) return null;
  const size = Object.keys(value).length;
  if ((kind === "prose" || kind === "code") && size === 3) return { kind, block, offset };
  if (kind === "table" && size === 5 && index(row) && index(column)) {
    return { kind, block, offset, row, column };
  }
  return null;
}

type Props = {
  editor: Editor;
  remotes: { id: number; name: string; cursor: PeerCursor | null }[];
  send: (cursor: PeerCursor | null) => void;
};

type Position = { left: number; top: number; height: number };

function localCursor(editor: Editor, root: HTMLElement): PeerCursor | null {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement && root.contains(active)) {
    const element = active.closest<HTMLElement>('[data-slate-node="element"]');
    if (!element) return null;
    const block = ReactEditor.findPath(editor, ReactEditor.toSlateNode(editor, element))[0];
    const offset =
      active.selectionDirection === "backward" ? active.selectionStart : active.selectionEnd;
    if (active.dataset.testid === "code-block-input") return { kind: "code", block, offset };
    const cell = active.closest<HTMLTableCellElement>("th,td");
    const row = cell?.closest("tr");
    return cell && row
      ? { kind: "table", block, offset, row: row.rowIndex, column: cell.cellIndex }
      : null;
  }
  if (active !== root) return null;
  const selection = window.getSelection();
  if (!selection?.focusNode || !root.contains(selection.focusNode)) return null;
  const point = ReactEditor.toSlatePoint(editor, [selection.focusNode, selection.focusOffset], {
    exactMatch: false,
    suppressThrow: true,
  });
  if (!point) return null;
  return { kind: "prose", block: point.path[0], offset: point.offset };
}

// A textarea doesn't expose a DOM Range. Lay out the same text in an inert
// mirror so wrapped lines and tabs use the receiving browser's metrics.
function fieldPosition(
  field: HTMLTextAreaElement | null | undefined,
  offset: number,
): Position | null {
  if (!field || offset > field.value.length || !field.clientWidth) return null;
  const rect = field.getBoundingClientRect();
  const css = getComputedStyle(field);
  const mirror = document.createElement("div");
  Object.assign(mirror.style, {
    position: "fixed",
    pointerEvents: "none",
    visibility: "hidden",
    overflow: "hidden",
    left: `${rect.left + field.clientLeft}px`,
    top: `${rect.top + field.clientTop}px`,
    width: `${field.clientWidth}px`,
    height: `${field.clientHeight}px`,
    boxSizing: "border-box",
    font: css.font,
    lineHeight: css.lineHeight,
    letterSpacing: css.letterSpacing,
    tabSize: css.tabSize,
    padding: css.padding,
    whiteSpace: css.whiteSpace,
    overflowWrap: css.overflowWrap,
    direction: css.direction,
  });
  const marker = document.createElement("span");
  marker.textContent = field.value.slice(offset) || "\u200b";
  mirror.append(field.value.slice(0, offset), marker);
  document.body.append(mirror);
  const box = marker.getClientRects()[0];
  mirror.remove();
  if (!box) return null;
  const left = box.left - field.scrollLeft;
  const top = box.top - field.scrollTop;
  if (left < rect.left || left > rect.right || top < rect.top || top >= rect.bottom) return null;
  return { left, top, height: box.height };
}

function position(editor: Editor, cursor: PeerCursor): Position | null {
  const { block, offset } = cursor;
  const element = editor.children[block];
  if (!element || !("children" in element)) return null;
  const node = ReactEditor.toDOMNode(editor, element);
  if (cursor.kind === "code")
    return fieldPosition(
      node.querySelector<HTMLTextAreaElement>('[data-testid="code-block-input"]'),
      offset,
    );
  if (cursor.kind === "table") {
    const table = node.querySelector("table");
    return fieldPosition(
      table?.rows[cursor.row]?.cells[cursor.column]?.querySelector("textarea"),
      offset,
    );
  }
  if (!node.isContentEditable || offset > element.children[0].text.length) return null;
  const point = { path: [block, 0], offset };
  const range = ReactEditor.toDOMRange(editor, { anchor: point, focus: point });
  const { left, top, height } = range.getBoundingClientRect();
  return height ? { left, top, height } : null;
}

const colors = [
  "#7c3aed",
  "#0e7490",
  "#be123c",
  "#047857",
  "#b45309",
  "#4338ca",
  "#a21caf",
  "#0f766e",
  "#c2410c",
  "#1d4ed8",
  "#4d7c0f",
  "#be185d",
];
export function LiveCursors({ editor, remotes, send }: Props) {
  return (
    <>
      {remotes.map(({ id, name, cursor }, i) => (
        <Caret
          name={name}
          key={id}
          editor={editor}
          id={id}
          remote={cursor}
          send={i === 0 ? send : undefined}
        />
      ))}
    </>
  );
}
function Caret({
  name,
  editor,
  id,
  remote,
  send,
}: {
  editor: Editor;
  name: string;
  id: number;
  remote: PeerCursor | null;
  send?: Props["send"];
}) {
  const [caret, setCaret] = useState<Position | null>(null);
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    let frame = 0;
    function refresh() {
      frame = 0;
      let local: PeerCursor | null = null;
      let next: Position | null = null;
      try {
        if (send && document.hasFocus())
          local = parseCursor(localCursor(editor, ReactEditor.toDOMNode(editor, editor)));
        if (remote) {
          const point = position(editor, remote);
          // The fixed portal escapes clipping by the editor and table scrollers.
          if (point) {
            const hit = document.elementFromPoint(point.left, point.top + point.height / 2);
            if (hit && ReactEditor.toDOMNode(editor, editor).contains(hit)) next = point;
          }
        }
      } catch {
        // Slate's node mappings disappear while a document is being replaced.
      }
      const key = JSON.stringify(local);
      if (last.current !== key) {
        last.current = key;
        send?.(local);
      }
      setCaret((old) =>
        old?.left === next?.left && old?.top === next?.top && old?.height === next?.height
          ? old
          : next,
      );
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(refresh);
    }
    const events = ["focus", "blur", "selectionchange", "input", "select", "scroll", "resize"];
    for (const event of events) window.addEventListener(event, schedule, true);
    const changes = new MutationObserver(schedule);
    const resize = new ResizeObserver(schedule);
    const surface = document.querySelector("[data-slate-editor]");
    if (surface) {
      changes.observe(surface, { childList: true, subtree: true, characterData: true });
      resize.observe(surface);
    }
    schedule();
    return () => {
      for (const event of events) window.removeEventListener(event, schedule, true);
      changes.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [editor, remote, send]);
  if (!remote || !caret) return null;
  const color = colors[id] ?? `hsl(${(id * 137.508) % 360} 70% 34%)`;
  return createPortal(
    <div
      aria-hidden="true"
      data-testid="peer-cursor"
      style={{
        ...caret,
        position: "fixed",
        pointerEvents: "none",
        userSelect: "none",
        zIndex: 30,
        width: 2,
        backgroundColor: color,
      }}
    >
      <span
        style={{
          position: "absolute",
          bottom: "100%",
          backgroundColor: color,
          color: "white",
          font: "600 11px/16px system-ui",
          padding: "0 4px",
          borderRadius: "4px 4px 4px 0",
        }}
      >
        <bdi>{name}</bdi>
      </span>
    </div>,
    document.body,
  );
}
