import { isEmbeddedBlockPlaceholder } from "./markdown";
import type { KeyboardEvent } from "react";
import { Editor, Path, Range, Text, Transforms } from "slate";

export function formatShortcut(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey === event.metaKey ||
    event.target !== event.currentTarget
  )
    return;
  const key = event.key.toLowerCase();
  if (event.shiftKey) return key === "x" ? "~~" : undefined;
  if (key === "b") return "**";
  if (key === "i") return "*";
  if (key === "u") return "<u>";
}

// Keep the selection inside the delimiters, even for an empty caret.
export function toggleFormat(text: string, start: number, end: number, token: string) {
  const close = token === "<u>" ? "</u>" : token;
  const before = text.slice(0, start);
  const after = text.slice(end);
  const selected = text.slice(start, end);
  // A fresh select-all can include the delimiters instead of just their contents.
  const inner = selected.slice(token.length, -close.length);
  if (
    selected.length >= token.length + close.length &&
    selected.startsWith(token) &&
    selected.endsWith(close) &&
    (!inner.includes(close) || (token === "*" && /^\*\*\*[^*]+\*\*\*$/.test(selected)))
  ) {
    return { from: start, to: end, replacement: inner, start, end: start + inner.length };
  }
  const wrapped =
    before.endsWith(token) &&
    after.startsWith(close) &&
    !(token === "*" && before.endsWith("**") && !before.endsWith("***"));
  // Separate bold spans share the same outer edges as a single wrapped selection.
  if (wrapped && token === "**" && selected.includes("**")) {
    const parts = selected.split("**");
    // Only merge plain prose: stars in URLs, code or other Markdown may be literal.
    if (
      parts.length % 2 === 1 &&
      parts.every((part) => /^[\p{L}\p{M}\p{N} ',’!?“”";.:…—–-]+$/u.test(part)) &&
      parts.every((part, index) => index % 2 === 1 || (part.length > 0 && part.trim() === part))
    ) {
      const replacement = parts.join("");
      return { from: start, to: end, replacement, start, end: start + replacement.length };
    }
  }
  const offset = wrapped ? start - token.length : start + token.length;
  return {
    from: wrapped ? start - token.length : start,
    to: wrapped ? end + close.length : end,
    replacement: wrapped ? selected : token + selected + close,
    start: offset,
    end: offset + selected.length,
  };
}

export function toggleEditorFormat(editor: Editor, token: string) {
  const { selection } = editor;
  if (!selection) return;
  const [first, last] = Range.edges(selection);
  const start = { ...first };
  const end = { ...last };
  // Edit each text node separately: replacing Editor.string(range) loses block boundaries.
  Editor.withoutNormalizing(editor, () => {
    for (const [node, path] of Editor.nodes(editor, { at: selection, match: Text.isText })) {
      if (!Text.isText(node) || isEmbeddedBlockPlaceholder(node.text)) continue;
      const left = Path.equals(path, first.path) ? first.offset : 0;
      const right = Path.equals(path, last.path) ? last.offset : node.text.length;
      if (left === right && !Range.isCollapsed(selection)) continue;
      const edit = toggleFormat(node.text, left, right, token);
      Transforms.insertText(editor, edit.replacement, {
        at: {
          anchor: { path, offset: edit.from },
          focus: { path, offset: edit.to },
        },
      });
      if (Path.equals(path, first.path)) start.offset = edit.start;
      if (Path.equals(path, last.path)) end.offset = edit.end;
    }
    Transforms.select(
      editor,
      Range.isBackward(selection) ? { anchor: end, focus: start } : { anchor: start, focus: end },
    );
  });
}
