const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

// Finite-state specification of the two migration files and the deferred-ledger
// algorithm in Drizzle 0.45.4. Model assumptions are checked against the files;
// this is not a proof of PostgreSQL, Neon, or arbitrary migration histories.
const folder = path.resolve(__dirname, "../src/db/migrations");
const specs = [
  { tag: "0000_wonderful_fixer", n: 9, repeatable: false, digest: "955bf6231d5ee64636e4fb2919b77e5643df6809c417c8cbf594c3f711ba9f91" },
  { tag: "0001_add_job_notes_and_contact_notes", n: 4, repeatable: true, digest: "9da8b43a8f26aae38bce9c98088f72d69fb6cc319ff81391b1b5bee6e5107eec" },
];
const clone = state => ({ effects: [...state.effects], ledger: [...state.ledger] });
const seed = count => ({ effects: specs.map((m, i) => i < count ? m.n : 0), ledger: specs.map((_, i) => i < count) });
const complete = state => specs.every((m, i) => state.ledger[i] && state.effects[i] === m.n);
function assertSound(state) {
  assert.ok(specs.every((m, i) => !state.ledger[i] || state.effects[i] === m.n), "ledger claims absent effects");
  assert.ok(!state.ledger[1] || state.ledger[0], "ledger is not a prefix");
}
function assertAtomic(state) {
  assertSound(state);
  assert.ok(specs.every((m, i) => state.effects[i] === (state.ledger[i] ? m.n : 0)), "unledgered committed effects");
}
function pending(state) {
  const latest = state.ledger.lastIndexOf(true);
  return specs.map((_, i) => i).filter(i => i > latest);
}
function plan(state) {
  const p = pending(state);
  return [...p.flatMap(i => Array.from({ length: specs[i].n }, (_, j) => ({ kind: "ddl", i, j }))), ...p.map(i => ({ kind: "ledger", i }))];
}
function step(state, op) {
  if (op.kind === "ledger") {
    assert.equal(state.ledger[op.i], false, "duplicate ledger insert");
    state.ledger[op.i] = true;
    return true;
  }
  if (state.effects[op.i] > op.j) return specs[op.i].repeatable;
  assert.equal(state.effects[op.i], op.j, "DDL sequence has a gap");
  state.effects[op.i]++;
  return true;
}
function replay(state) {
  const copy = clone(state);
  for (const op of plan(copy)) if (!step(copy, op)) return { ok: false, state: copy };
  return { ok: complete(copy), state: copy };
}
// Every prefix is a possible externally visible interruption (before the next
// request, or after a commit whose response is lost). The next request is not
// sent. Metadata schema/table creation is intentionally excluded: it is
// repeatable and is not a business-schema or ledger-row effect.
function sequentialCuts(initial) {
  const state = clone(initial);
  const cuts = [clone(state)];
  for (const op of plan(state)) {
    assert.equal(step(state, op), true);
    cuts.push(clone(state));
  }
  return cuts;
}
function atomicCuts(initial) {
  const state = clone(initial);
  const cuts = [clone(state)];
  for (const i of pending(state)) {
    // Each statement and the ledger insert are staged in one transaction.
    // At every internal fault, externally visible state is unchanged.
    const staged = clone(state);
    for (let j = 0; j < specs[i].n; j++) {
      assert.equal(step(staged, { kind: "ddl", i, j }), true);
      cuts.push(clone(state));
    }
    step(staged, { kind: "ledger", i });
    cuts.push(clone(state)); // after ledger insert, before commit
    Object.assign(state, staged);
    cuts.push(clone(state)); // commit succeeded, even if response is lost
  }
  return cuts;
}

test("model assumptions match the reviewed migration history", () => {
  const journal = JSON.parse(fs.readFileSync(path.join(folder, "meta/_journal.json"), "utf8"));
  assert.deepEqual(journal.entries.map(e => e.tag), specs.map(m => m.tag), "extend the model for changed migration history");
  assert.ok(journal.entries[0].when < journal.entries[1].when);
  for (const spec of specs) {
    const sql = fs.readFileSync(path.join(folder, spec.tag + ".sql"), "utf8").replace(/\r\n/g, "\n");
    assert.equal(createHash("sha256").update(sql).digest("hex"), spec.digest, "revisit SQL semantics before changing the model");
    assert.equal(sql.split("--> statement-breakpoint").length, spec.n);
  }
});

test("bounded exhaustive verification: actual deferred-ledger algorithm", t => {
  const totals = { cuts: 0, unsound: 0, nonAtomic: 0, unrecoverable: 0 };
  for (const initial of [seed(0), seed(1)]) {
    const cuts = sequentialCuts(initial);
    for (const state of cuts) {
      totals.cuts++;
      try { assertSound(state); } catch { totals.unsound++; }
      try { assertAtomic(state); } catch { totals.nonAtomic++; }
      if (!replay(state).ok) totals.unrecoverable++;
    }
    assert.ok(complete(cuts.at(-1)));
    assert.deepEqual(replay(cuts.at(-1)).state, cuts.at(-1), "successful migration must be idempotent");
  }
  assert.deepEqual(totals, { cuts: 22, unsound: 0, nonAtomic: 18, unrecoverable: 13 });
  t.diagnostic(JSON.stringify(totals));
  const witness = sequentialCuts(seed(0))[1];
  assert.deepEqual(witness, { effects: [1, 0], ledger: [false, false] });
  assert.throws(() => assertAtomic(witness), /unledgered committed effects/);
  assert.equal(replay(witness).ok, false);
});

test("bounded exhaustive verification: atomic-per-migration reference policy", t => {
  let checked = 0;
  for (const initial of [seed(0), seed(1)]) {
    for (const state of atomicCuts(initial)) {
      assertAtomic(state);
      assert.equal(replay(state).ok, true);
      checked++;
    }
  }
  assert.equal(checked, 25);
  t.diagnostic(`${checked} interruption points satisfy atomicity and replay`);
});

test("negative controls reject premature ledger and split transaction", () => {
  const premature = seed(0);
  step(premature, { kind: "ledger", i: 0 });
  assert.throws(() => assertSound(premature), /ledger claims absent effects/);
  const split = seed(0);
  step(split, { kind: "ddl", i: 0, j: 0 });
  assert.throws(() => assertAtomic(split), /unledgered committed effects/);
  assert.equal(replay(split).ok, false);
});
