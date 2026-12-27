import assert from "node:assert/strict";
import test from "node:test";
import { isCategoryFilterPressed } from "../../apps/web/src/pages/categoryFilterState.ts";

test("only the active category filter is pressed", () => {
  const cases = [
    { active: undefined, filter: undefined, expected: true },
    { active: undefined, filter: "work", expected: false },
    { active: "work", filter: undefined, expected: false },
    { active: "work", filter: "work", expected: true },
    { active: "work", filter: "family", expected: false },
    { active: undefined, filter: undefined, expected: true },
  ];

  for (const { active, filter, expected } of cases) {
    assert.equal(isCategoryFilterPressed(active, filter), expected);
  }
});
