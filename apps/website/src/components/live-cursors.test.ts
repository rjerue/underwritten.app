import { expect, test } from "vite-plus/test";

import { parseCursor } from "./live-cursors";

test("cursor messages contain only bounded numeric locations and a known surface", () => {
  const prose = { kind: "prose", block: 0, offset: 5 };
  const table = { kind: "table", block: 1, row: 0, column: 2, offset: 0 };
  for (const value of [prose, table, { kind: "code", block: 3, offset: 12 }]) {
    expect(parseCursor(value)).toEqual(value);
  }
  for (const value of [
    null,
    [],
    {},
    { ...prose, kind: "raw" },
    { ...prose, text: "private" },
    { ...table, id: "local" },
    { ...table, column: -1 },
    { ...table, row: 0.5 },
    { ...prose, block: "0" },
    { ...prose, offset: Number.MAX_SAFE_INTEGER },
  ]) {
    expect(parseCursor(value)).toBeNull();
  }
});
