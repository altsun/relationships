import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isCategorySelected } from "../../apps/web/src/components/contacts/categorySelectionState.ts";

test("selected categories are pressed, unselected are not", () => {
  const selected = ["family", "work"];
  assert.equal(isCategorySelected(selected, "family"), true);
  assert.equal(isCategorySelected(selected, "work"), true);
  assert.equal(isCategorySelected(selected, "school"), false);
  assert.equal(isCategorySelected([], "family"), false);
  // Toggling mirrors ContactForm: removing a selected id unpresses it.
  const afterToggleOff = selected.filter((id) => id !== "family");
  assert.equal(isCategorySelected(afterToggleOff, "family"), false);
  assert.equal(isCategorySelected(afterToggleOff, "work"), true);
});

test("ContactForm exposes the pressed state on category toggles", () => {
  const source = readFileSync(
    new URL("../../apps/web/src/components/contacts/ContactForm.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /aria-pressed=\{active\}/);
  assert.match(source, /const active = isCategorySelected\(selected, cat\.id\)/);
});
