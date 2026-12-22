import type { StoredDraft } from "./types";
import { Editor, Transforms, type Point, type Descendant } from "slate";
import { HistoryEditor } from "slate-history";
import {
  createParagraph,
  getNodeText,
  getTablePlaceholderId,
  getCodeBlockPlaceholderId,
  parseMarkdownDocument,
  parsePlainTextDocument,
  serializeMarkdown,
} from "./markdown";

// An insertion or deletion before an existing block shifts its ordinal.
// Keep the untouched tail anchored, then reuse IDs for edited blocks.
function alignIds<T extends { id: string }>(
  order: (string | null)[],
  previous: T[],
  next: T[],
  content: (block: T) => string,
) {
  const byId = new Map(previous.map((item) => [item.id, item]));
  const ids = order.filter((id): id is string => id !== null && byId.has(id));
  if (ids.length !== next.length) {
    let end = ids.length,
      finish = next.length;
    while (end && finish && content(byId.get(ids[end - 1])!) === content(next[finish - 1])) {
      end--;
      finish--;
    }
    return next.map((_, index) => {
      if (index >= finish) return ids[index - finish + end];
      return index < end ? ids[index] : null;
    });
  }
  return ids;
}

// Import IDs describe parser order, not the existing editor. Remap to local
// placeholders in document order (which can differ from creation order).
export function parseLiveMarkdown(
  markdown: string,
  previous?: Pick<StoredDraft, "value" | "tables" | "codeBlocks">,
) {
  const draft = parseMarkdownDocument(markdown);
  if (!draft.tables.length && !draft.codeBlocks.length) return draft;
  const old = previous?.value.map(getNodeText) ?? [];
  const tables = alignIds(
    old.map(getTablePlaceholderId),
    previous?.tables ?? [],
    draft.tables,
    (table) => JSON.stringify(table.data),
  );
  const blocks = alignIds(
    old.map(getCodeBlockPlaceholderId),
    previous?.codeBlocks ?? [],
    draft.codeBlocks,
    (block) => block.code,
  );
  const lines = markdown.split("\n");
  let row = 0,
    tableIndex = 0,
    blockIndex = 0;
  draft.value = draft.value.map((node) => {
    const text = getNodeText(node);
    const table = draft.tables[tableIndex];
    const block = draft.codeBlocks[blockIndex];
    if (table && getTablePlaceholderId(text) === table.id) {
      table.id = tables[tableIndex++] ?? `table-${crypto.randomUUID()}`;
      // The general importer trims cells. During typing even a trailing
      // space matters: the next peer splice is relative to those bytes.
      table.data = table.data.map((cells, index) => {
        const source = lines[row + index + (index ? 1 : 0)];
        return source?.startsWith("| ") && source.endsWith(" |")
          ? source.slice(2, -2).split(" | ")
          : cells;
      });
      row += table.data.length + 1;
      return createParagraph(`[TABLE:${table.id}]`);
    }
    if (block && getCodeBlockPlaceholderId(text) === block.id) {
      block.id = blocks[blockIndex++] ?? `code-block-${crypto.randomUUID()}`;
      block.language = lines[row]?.slice(3) || null;
      row += block.code.split("\n").length + 2;
      return createParagraph(`[CODEBLOCK:${block.id}]`);
    }
    row++;
    return node;
  });
  // Never feed a canonicalized version back into the shared edit stream.
  return serializeMarkdown(draft.value, draft.tables, draft.codeBlocks) === markdown
    ? draft
    : parsePlainTextDocument(markdown);
}

export function captureLiveSelection() {
  const node = document.activeElement;
  if (!(node instanceof HTMLTextAreaElement)) return;
  const { value, selectionStart, selectionEnd, selectionDirection } = node;
  return () => {
    if (node !== document.activeElement || value === node.value) return;
    const map = positionMapper(value, node.value);
    node.setSelectionRange(map(selectionStart), map(selectionEnd), selectionDirection);
  };
}

function splice(old: string, text: string) {
  let offset = 0,
    tail = 0;
  while (offset < old.length && old[offset] === text[offset]) offset++;
  while (
    tail < Math.min(old.length, text.length) - offset &&
    old.at(-1 - tail) === text.at(-1 - tail)
  )
    tail++;
  return {
    offset,
    removed: old.slice(offset, old.length - tail),
    inserted: text.slice(offset, text.length - tail),
  };
}

function positionMapper(old: string, text: string) {
  const { offset, removed, inserted } = splice(old, text);
  return (pos: number) =>
    pos < offset ? pos : Math.max(offset, pos - removed.length) + inserted.length;
}

// A node removal can collapse (or clear) the selection before the replacement
// lines exist. Map both endpoints across the changed text before removing it.
function mapPoint(point: Point, before: string[], after: string[], map: (pos: number) => number) {
  let pos = point.offset;
  for (let i = 0; i < point.path[0]; i++) pos += before[i].length + 1;
  pos = map(pos);
  let index = 0;
  while (index < after.length - 1 && pos > after[index].length) pos -= after[index++].length + 1;
  return { path: [index, 0], offset: pos };
}

// Retain the unchanged nodes (including mounted embedded editors) and let
// Slate transform the local selection through the incoming operations.
export function applyLiveValue(editor: Editor, next: Descendant[]) {
  const before = editor.children.map(getNodeText);
  const after = next.map(getNodeText);
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = before.length,
    finish = after.length;
  while (end > start && finish > start && before[end - 1] === after[finish - 1]) {
    end--;
    finish--;
  }
  if (start === end && start === finish) return;
  HistoryEditor.withoutSaving(editor, () =>
    Editor.withoutNormalizing(editor, () => {
      if (end === start + 1 && finish === end) {
        const { offset, removed, inserted } = splice(before[start], after[start]);
        const path = [start, 0];
        if (removed) editor.apply({ type: "remove_text", path, offset, text: removed });
        if (inserted) editor.apply({ type: "insert_text", path, offset, text: inserted });
        return;
      }
      const selection = editor.selection;
      const map = positionMapper(before.join("\n"), after.join("\n"));
      for (let i = end - 1; i >= start; i--) Transforms.removeNodes(editor, { at: [i] });
      if (finish > start)
        Transforms.insertNodes(editor, next.slice(start, finish), { at: [start] });
      if (selection)
        Transforms.select(editor, {
          anchor: mapPoint(selection.anchor, before, after, map),
          focus: mapPoint(selection.focus, before, after, map),
        });
    }),
  );
  // Old inverse operations refer to pre-edit paths and offsets.
  editor.history = { undos: [], redos: [] };
}
