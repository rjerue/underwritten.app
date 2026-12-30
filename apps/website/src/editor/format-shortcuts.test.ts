import { expect, test } from "vite-plus/test";
import { toggleFormat } from "./format-shortcuts";

function toggle(text: string, selection: string, token: string) {
  const start = text.indexOf(selection);
  const edit = toggleFormat(text, start, start + selection.length, token);
  const result = text.slice(0, edit.from) + edit.replacement + text.slice(edit.to);
  return [result, result.slice(edit.start, edit.end)];
}

test("bold merges separate spans when the selection excludes the outer markers", () => {
  expect(toggle("**one** and **two**", "one** and **two", "**")).toEqual([
    "**one and two**",
    "one and two",
  ]);
});

test.each([". ", ": ", "… ", " — ", ", "])(
  "bold preserves punctuation between spans: %s",
  (gap) => {
    const selected = `one**${gap}**two`;
    const merged = `one${gap}two`;
    expect(toggle(`**${selected}**`, selected, "**")).toEqual([`**${merged}**`, merged]);
    expect(toggle(`**${merged}**`, merged, "**")).toEqual([merged, merged]);
  },
);

test("removing bold from a link preserves double asterisks in its URL", () => {
  const link = "[one](https://example.com/a**b**c)";
  expect(toggle(`**${link}**`, link, "**")).toEqual([link, link]);
});

test.each([
  ["*", "**word**"],
  ["**", "*word*"],
])(
  "toggling %s on a fully selected triple emphasis preserves the other style",
  (token, expected) => {
    expect(toggle("***word***", "***word***", token)).toEqual([expected, expected]);
  },
);
