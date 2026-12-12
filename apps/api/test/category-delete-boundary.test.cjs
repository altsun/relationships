const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
const { neonConfig } = require("@neondatabase/serverless");
const { generateDrizzleJson, generateMigration } = require("drizzle-kit/api");
const { Hono } = require("hono");
const { states, assertSafe } = require("../../../verification/category-delete/model.cjs");

process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1/test";

const schema = require("../src/db/schema.ts");
const { requireAuth } = require("../src/middleware/auth.ts");
const categories = require("../src/routes/categories.ts").default;

test("category deletion matches the bounded ownership model on local PostgreSQL", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  for (const statement of await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema))) {
    await pg.exec(statement);
  }

  const priorFetch = neonConfig.fetchFunction;
  t.after(() => { neonConfig.fetchFunction = priorFetch; });
  let fkFailure = false;
  neonConfig.fetchFunction = async (_url, options) => {
    const { query, params } = JSON.parse(options.body);
    if (fkFailure) return Response.json({ message: "Synthetic diagnostic", code: "23503" }, { status: 400 });
    const { fields, rows } = await pg.query(query, params, { rowMode: "array" });
    return Response.json({ fields, rows: rows.map((row) => row.map(
      (value) => value === null ? null : String(value),
    )) });
  };

  const app = new Hono();
  app.use("/api/*", async (ctx, next) => {
    ctx.set("clerkAuth", () => ({ tokenType: "session_token", isAuthenticated: true, userId: "self" }));
    await next();
  });
  app.use("/api/*", requireAuth);
  app.route("/api/categories", categories);

  for (const s of states()) {
    const id = randomUUID();
    if (s.owner !== "missing") {
      await pg.query("insert into categories (id, user_id, name, color) values ($1,$2,$3,'#123456')",
        [id, s.owner, id]);
    }
    for (let i = 0; i < s.own + s.foreign; i++) {
      const cid = randomUUID();
      await pg.query("insert into contacts (id,user_id,full_name) values ($1,$2,'Synthetic')",
        [cid, i < s.own ? s.owner : "legacy-other"]);
      await pg.query("insert into contact_categories values ($1,$2)", [cid, id]);
    }

    const response = await app.request(`/api/categories/${id}${s.force ? "?force=true" : ""}`, {
      method: "DELETE",
    });
    const body = await response.json();
    const category = await pg.query("select id from categories where id=$1", [id]);
    const links = await pg.query("select contact_id from contact_categories where category_id=$1", [id]);
    const removed = s.owner !== "missing" && category.rows.length === 0;
    assertSafe(s, { status: response.status, count: body.contactCount ?? null, removed });
    assert.equal(links.rows.length, removed ? 0 : s.own + s.foreign);
    if (s.owner === "self" && s.foreign > 0) assert.deepEqual(body, { error: "Không thể xóa danh mục" });
  }

  fkFailure = true;
  const conflict = await app.request(`/api/categories/${randomUUID()}?force=true`, { method: "DELETE" });
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), { error: "Không thể xóa danh mục" });
});
