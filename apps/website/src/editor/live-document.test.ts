import { createEditor } from "slate";
import { withHistory } from "slate-history";
import { expect, test } from "vite-plus/test";
import { applyLiveValue, parseLiveMarkdown } from "./live-document";
import { createParagraph, serializeMarkdown } from "./markdown";

test("splitting a paragraph maps both ends of a local selection", () => {
  const editor = withHistory(createEditor());
  editor.children = [createParagraph("hello world")];
  editor.selection = { anchor: { path: [0, 0], offset: 6 }, focus: { path: [0, 0], offset: 10 } };
  applyLiveValue(editor, [createParagraph("hello"), createParagraph("world")]);
  expect(editor.selection).toEqual({
    anchor: { path: [1, 0], offset: 0 },
    focus: { path: [1, 0], offset: 4 },
  });
});

test("inserting a code block before another preserves the existing block ID", () => {
  const source = "```js\nfirst\n```\n";
  const draft = parseLiveMarkdown(source);
  const next = parseLiveMarkdown("```js\nnew\n```\n" + source, draft);
  expect(next.codeBlocks[1].id).toBe(draft.codeBlocks[0].id);
});

for (const text of [
  "| a | b |\n| :--- | --- |\n",
  "```js\nfirst\n```",
  "| a  | b |\n| --- | --- |\n\n```js\ncode\n```\n",
]) {
  test(`preserves exact shared bytes: ${JSON.stringify(text)}`, () => {
    const draft = parseLiveMarkdown(text);
    expect(serializeMarkdown(draft.value, draft.tables, draft.codeBlocks)).toBe(text);
  });
}
