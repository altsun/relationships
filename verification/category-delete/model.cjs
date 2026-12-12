const assert = require("node:assert/strict");

function* states() {
  for (const owner of ["self", "other", "missing"]) {
    for (const own of [0, 1, 2]) {
      for (const foreign of [0, 1, 2]) {
        for (const force of [false, true]) {
          if (owner === "missing" && (own || foreign)) continue;
          yield { owner, own, foreign, force };
        }
      }
    }
  }
}

function expected(s) {
  if (s.owner !== "self") return { status: 404, count: null, removed: false };
  if (s.foreign > 0) return { status: 409, count: null, removed: false };
  if (!s.force && s.own > 0) return { status: 409, count: s.own, removed: false };
  return { status: 200, count: null, removed: true };
}

function assertSafe(s, actual) {
  assert.deepEqual(actual, expected(s), JSON.stringify(s));
}

if (require.main === module) {
  const all = [...states()];
  const mutations = [
    (s, a) => s.owner === "self" && s.foreign > 0 ? { ...a, count: s.own + s.foreign } : a,
    (s, a) => s.owner === "self" && s.foreign > 0 && s.force ? { ...a, removed: true } : a,
    (s, a) => s.owner === "other" ? { status: 200, count: null, removed: true } : a,
  ];
  for (const mutate of mutations) {
    assert.throws(() => {
      for (const s of all) assertSafe(s, mutate(s, expected(s)));
    }, { name: "AssertionError" });
  }
  console.log(`${all.length} modeled states; 3 negative controls rejected`);
}

module.exports = { states, assertSafe };
