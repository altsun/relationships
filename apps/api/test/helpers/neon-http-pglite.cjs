const assert = require("node:assert/strict");
const { neonConfig } = require("@neondatabase/serverless");

const fixtureUrl = "postgresql://test:test@127.0.0.1/test";
const endpoint = "https://neon-fixture.invalid/sql";

// Based on category-ownership.postgres.test.cjs. Each single HTTP request
// commits independently. Only an actual HTTP batch gets a PGlite transaction.
// This fixture intentionally supports the scalar PostgreSQL values used here;
// it is not a general implementation of the Neon HTTP wire protocol.
function installNeonFetch(t, postgres, { beforeStatement, afterSingleCommit, splitBatch = false } = {}) {
  const saved = { fetchFunction: neonConfig.fetchFunction, fetchEndpoint: neonConfig.fetchEndpoint, fetch: globalThis.fetch };
  const requests = [];
  t.after(() => {
    neonConfig.fetchFunction = saved.fetchFunction;
    neonConfig.fetchEndpoint = saved.fetchEndpoint;
    globalThis.fetch = saved.fetch;
  });
  neonConfig.fetchEndpoint = endpoint;
  globalThis.fetch = async () => { throw new Error("Unexpected network fetch in offline Neon fixture"); };
  neonConfig.fetchFunction = async (url, options) => {
    assert.equal(String(url), endpoint);
    assert.equal(options.method, "POST");
    const headers = new Headers(options.headers);
    const connection = new URL(headers.get("Neon-Connection-String"));
    assert.equal(connection.hostname, "127.0.0.1");
    assert.equal(connection.username, "test");
    assert.equal(connection.password, "test");
    assert.equal(connection.pathname, "/test");
    assert.equal(headers.has("Authorization"), false);
    const body = JSON.parse(options.body);
    const batch = Array.isArray(body.queries);
    const statements = batch ? body.queries : [body];
    assert.ok(statements.length > 0);
    for (const statement of statements) {
      assert.equal(typeof statement.query, "string");
      assert.ok(Array.isArray(statement.params));
    }
    requests.push({ batch, statements });

    async function execute(db, statement) {
      if (beforeStatement) await beforeStatement(statement, db);
      const result = await db.query(statement.query, statement.params, { rowMode: "array" });
      // Neon requests raw text arrays even for queries returned as objects.
      return {
        fields: result.fields,
        rowCount: result.affectedRows ?? result.rows.length,
        rows: result.rows.map(row => row.map(value => {
          if (value === null) return null;
          if (value instanceof Date) return value.toISOString().slice(0, -1).replace("T", " ");
          return String(value);
        })),
      };
    }
    async function executeBatch(db) {
      const results = [];
      for (const statement of statements) results.push(await execute(db, statement));
      return { results };
    }
    try {
      if (!batch) {
        const result = await execute(postgres, statements[0]);
        if (afterSingleCommit) await afterSingleCommit(statements[0]);
        return Response.json(result);
      }
      // splitBatch exists solely as a deliberately broken negative control.
      return Response.json(splitBatch ? await executeBatch(postgres) : await postgres.transaction(executeBatch));
    } catch (error) {
      if (typeof error.code !== "string" || !/^[0-9A-Z]{5}$/.test(error.code)) throw error;
      return Response.json({ message: error.message, code: error.code, severity: "ERROR" }, { status: 400 });
    }
  };
  return { requests, get queryCount() { return requests.length; } };
}

module.exports = { fixtureUrl, installNeonFetch };
