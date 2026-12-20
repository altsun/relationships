const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { neon } = require("@neondatabase/serverless");
const { drizzle } = require("drizzle-orm/neon-http");
const { migrate } = require("drizzle-orm/neon-http/migrator");
const { readMigrationFiles } = require("drizzle-orm/migrator");
const { fixtureUrl, installNeonFetch } = require("./helpers/neon-http-pglite.cjs");
const schema = require("../src/db/schema.ts");

const folder = path.resolve(__dirname, "../src/db/migrations");
const config = { migrationsFolder: folder };
const migrations = readMigrationFiles(config);
const norm = query => query.trim();
const ledgerInsert = query => /^insert into\s+"drizzle"\."__drizzle_migrations"/i.test(norm(query));
const expectedLedger = migrations.map(m => ({ hash: m.hash, created_at: String(m.folderMillis) }));
const sqlStatements = migrations.flatMap(m => m.sql.map(norm));

function packageVersion(name) {
  let dir = path.dirname(require.resolve(name));
  for (;;) {
    const file = path.join(dir, "package.json");
    if (fs.existsSync(file)) {
      const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
      if (manifest.name === name) return manifest.version;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("Cannot identify resolved package: " + name);
    dir = parent;
  }
}

async function fixture(t, options) {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.query("select 1"); // initialize WASM before the network guard
  const transport = installNeonFetch(t, pg, options);
  const sql = neon(fixtureUrl);
  return { pg, sql, db: drizzle(sql), transport };
}
async function ledger(pg) {
  return (await pg.query('select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id')).rows;
}
async function exists(pg, relation) {
  return (await pg.query("select to_regclass($1) is not null as present", [relation])).rows[0].present;
}
async function seedFirst(pg, includeSecondSql = false) {
  for (const migration of migrations.slice(0, includeSecondSql ? 2 : 1)) {
    for (const statement of migration.sql) await pg.exec(statement);
  }
  await pg.exec('CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)');
  await pg.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)', [migrations[0].hash, migrations[0].folderMillis]);
}
async function assertSchema(pg, db) {
  assert.equal(await exists(pg, "public.contact_notes_contact_id_idx"), true);
  const [contact] = await db.insert(schema.contacts).values({ userId: "fixture", fullName: "Fixture", jobNotes: "job" }).returning({ id: schema.contacts.id, jobNotes: schema.contacts.jobNotes });
  assert.equal(contact.jobNotes, "job");
  await db.insert(schema.contactNotes).values({ contactId: contact.id, content: "note" });
  assert.deepEqual((await pg.query("select content from contact_notes")).rows, [{ content: "note" }]);
  await db.delete(schema.contacts);
  assert.deepEqual((await pg.query("select content from contact_notes")).rows, []);
}
function trace(transport, start = 0) {
  return transport.requests.slice(start).flatMap(r => r.statements.map(s => norm(s.query)));
}
function assertNoMigrationWrites(transport, start) {
  assert.ok(!trace(transport, start).some(q => sqlStatements.includes(q) || ledgerInsert(q)));
}
function faultOnce(predicate) {
  let hits = 0;
  return {
    get hits() { return hits; },
    async beforeStatement(statement, pg) {
      if (!hits && predicate(norm(statement.query), statement.params)) {
        hits++;
        await pg.query("select 1 / 0"); // real PostgreSQL error, before target statement
      }
    },
  };
}
function hasCode(error, code) {
  for (let e = error; e; e = e.cause) if (e.code === code) return true;
  return false;
}

// The version assertion is optional for routine CI and mandatory for the
// documented two-lockfile matrix. Never relabel a fixture as another driver.
test("resolved Neon and Drizzle versions", t => {
  const version = packageVersion("@neondatabase/serverless");
  t.diagnostic(`Neon ${version}; Drizzle ${packageVersion("drizzle-orm")}`);
  if (process.env.EXPECTED_NEON_VERSION) assert.equal(version, process.env.EXPECTED_NEON_VERSION);
  if (process.env.EXPECTED_DRIZZLE_VERSION) assert.equal(packageVersion("drizzle-orm"), process.env.EXPECTED_DRIZZLE_VERSION);
  assert.deepEqual(migrations.map(m => m.sql.length), [9, 4]);
});

test("runtime Neon HTTP migrator: fresh, exact ledger, sequential HTTP, idempotency", async t => {
  const { pg, db, transport } = await fixture(t);
  await migrate(db, config);
  assert.deepEqual(await ledger(pg), expectedLedger);
  const queries = trace(transport);
  assert.deepEqual(queries.filter(q => sqlStatements.includes(q)), sqlStatements);
  assert.equal(queries.filter(ledgerInsert).length, migrations.length);
  assert.ok(queries.findIndex(ledgerInsert) > queries.lastIndexOf(sqlStatements.at(-1)));
  assert.ok(transport.requests.every(r => !r.batch));
  const start = transport.queryCount;
  await migrate(db, config);
  assertNoMigrationWrites(transport, start);
  assert.deepEqual(await ledger(pg), expectedLedger);
  await assertSchema(pg, db);
});

test("runtime Neon HTTP migrator: upgrade and preapplied SQL recovery", async t => {
  for (const includeSecondSql of [false, true]) {
    await t.test(includeSecondSql ? "second SQL already present, ledger missing" : "first migration committed", async t => {
      const { pg, db, transport } = await fixture(t);
      await seedFirst(pg, includeSecondSql);
      await pg.query("insert into contacts (user_id, full_name, job_title) values ($1, $2, $3)", ["old-fixture", "Existing contact", "Existing job"]);
      await migrate(db, config);
      assert.deepEqual(await ledger(pg), expectedLedger);
      assert.deepEqual(trace(transport).filter(q => sqlStatements.includes(q)), migrations[1].sql.map(norm));
      const start = transport.queryCount;
      await migrate(db, config);
      assertNoMigrationWrites(transport, start);
      assert.deepEqual((await pg.query("select full_name, job_title, job_notes from contacts where user_id = 'old-fixture'")).rows,
        [{ full_name: "Existing contact", job_title: "Existing job", job_notes: null }]);
      await assertSchema(pg, db);
    });
  }
});

test("characterization: interrupted initial migration commits partial DDL and retry fails", async t => {
  const fault = faultOnce(q => q === norm(migrations[0].sql[1]));
  const { pg, db, transport } = await fixture(t, fault);
  await assert.rejects(migrate(db, config), e => hasCode(e, "22012"));
  assert.equal(fault.hits, 1);
  assert.deepEqual(await ledger(pg), []);
  assert.equal(await exists(pg, "public.categories"), true);
  assert.equal(await exists(pg, "public.contact_categories"), false);
  assert.equal(trace(transport).filter(ledgerInsert).length, 0);
  await assert.rejects(migrate(db, config), e => hasCode(e, "42P07"));
  assert.deepEqual(await ledger(pg), []);
});

test("characterization: lost HTTP response after initial DDL commit", async t => {
  let hits = 0;
  const { pg, db } = await fixture(t, {
    afterSingleCommit(statement) {
      if (!hits && norm(statement.query) === norm(migrations[0].sql[0])) {
        hits++;
        throw new Error("synthetic response lost after commit");
      }
    },
  });
  await assert.rejects(migrate(db, config), error => {
    for (let e = error; e; e = e.cause) if (/synthetic response lost after commit/.test(e.message)) return true;
    return false;
  });
  assert.equal(hits, 1);
  assert.equal(await exists(pg, "public.categories"), true);
  assert.deepEqual(await ledger(pg), []);
  await assert.rejects(migrate(db, config), e => hasCode(e, "42P07"));
});

test("characterization: interruption of idempotent second migration can recover", async t => {
  const fault = faultOnce(q => q === norm(migrations[1].sql[2]));
  const { pg, db } = await fixture(t, fault);
  await seedFirst(pg);
  await assert.rejects(migrate(db, config), e => hasCode(e, "22012"));
  assert.equal(fault.hits, 1);
  assert.deepEqual(await ledger(pg), expectedLedger.slice(0, 1));
  assert.equal(await exists(pg, "public.contact_notes"), true);
  assert.equal(await exists(pg, "public.contact_notes_contact_id_idx"), false);
  assert.deepEqual((await pg.query("select conname from pg_constraint where conname = 'contact_notes_contact_id_contacts_id_fk'")).rows, []);
  await migrate(db, config);
  assert.deepEqual(await ledger(pg), expectedLedger);
  await assertSchema(pg, db);
});

test("characterization: failure before and between deferred ledger writes", async t => {
  for (const failedIndex of [0, 1]) {
    await t.test(`ledger insert ${failedIndex}`, async t => {
      const fault = faultOnce((query, params) => ledgerInsert(query) && params[0] === migrations[failedIndex].hash);
      const { pg, db } = await fixture(t, fault);
      await assert.rejects(migrate(db, config), e => hasCode(e, "22012"));
      assert.equal(fault.hits, 1);
      assert.equal(await exists(pg, "public.contact_notes_contact_id_idx"), true);
      assert.deepEqual(await ledger(pg), expectedLedger.slice(0, failedIndex));
      if (failedIndex === 0) {
        await assert.rejects(migrate(db, config), e => hasCode(e, "42P07"));
        assert.deepEqual(await ledger(pg), []);
      } else {
        await migrate(db, config);
        assert.deepEqual(await ledger(pg), expectedLedger);
        await assertSchema(pg, db);
      }
    });
  }
});

async function assertBatchRollback(pg) {
  assert.equal(await exists(pg, "public.batch_rollback_fixture"), false, "batch left committed DDL");
}

test("real Neon HTTP batch API: commit, rollback, unsupported interactive transaction", async t => {
  const { pg, sql, db, transport } = await fixture(t);
  await assert.rejects(db.transaction(async () => { assert.fail("interactive callback unexpectedly ran"); }), /No transactions support/);
  await sql.transaction([sql`create table batch_success_fixture (id integer primary key)`, sql`insert into batch_success_fixture values (1)`]);
  assert.deepEqual((await pg.query("select id from batch_success_fixture")).rows, [{ id: 1 }]);
  await assert.rejects(sql.transaction([sql`create table batch_rollback_fixture (id integer primary key)`, sql`select 1 / 0`]), e => hasCode(e, "22012"));
  await assertBatchRollback(pg);
  assert.deepEqual(transport.requests.map(r => [r.batch, r.statements.length]), [[true, 2], [true, 2]]);
});

test("negative control: split HTTP batch must fail rollback oracle", async t => {
  const { pg, sql, transport } = await fixture(t, { splitBatch: true });
  await assert.rejects(sql.transaction([sql`create table batch_rollback_fixture (id integer primary key)`, sql`select 1 / 0`]), e => hasCode(e, "22012"));
  assert.equal(transport.requests[0].batch, true);
  await assert.rejects(assertBatchRollback(pg), /batch left committed DDL/);
});
