import assert from "node:assert/strict";
import test from "node:test";
import { hobbyRemoveButtonProps, withoutHobbyAt } from "../../apps/web/src/components/contacts/hobbyTags.ts";

const tags = ["Đọc sách", "Cà phê", "Vẽ"];

test("each native remove button names its hobby and cannot submit the form", () => {
  assert.deepEqual(tags.map(hobbyRemoveButtonProps), [
    { type: "button", "aria-label": "Xóa sở thích: Đọc sách" },
    { type: "button", "aria-label": "Xóa sở thích: Cà phê" },
    { type: "button", "aria-label": "Xóa sở thích: Vẽ" },
  ]);
});

test("removing a hobby preserves the other tags in their original order", () => {
  assert.deepEqual(withoutHobbyAt(tags, 0), ["Cà phê", "Vẽ"]);
  assert.deepEqual(withoutHobbyAt(tags, 1), ["Đọc sách", "Vẽ"]);
  assert.deepEqual(withoutHobbyAt(tags, 2), ["Đọc sách", "Cà phê"]);
  assert.deepEqual(tags, ["Đọc sách", "Cà phê", "Vẽ"]);
});
