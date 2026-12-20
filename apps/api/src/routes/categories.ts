import { Hono } from "hono";
import { getAuth } from "@clerk/hono";
import { eq, and, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { categories } from "../db/schema.js";
import { categoryValues, readObject, readJson, reorderValues, validUuid } from "../validation.js";

const app = new Hono();

// GET /api/categories
app.get("/", async (c) => {
  const userId = getAuth(c)!.userId!;
  const rows = await db.query.categories.findMany({
    where: eq(categories.userId, userId),
    orderBy: (t, { asc }) => [asc(t.sortIndex), asc(t.createdAt)],
  });
  return c.json(rows);
});

// POST /api/categories
app.post("/", async (c) => {
  const userId = getAuth(c)!.userId!;
  const { name, color, sortIndex } = categoryValues(await readObject(c), true);

  try {
    const [row] = await db
      .insert(categories)
      .values({ userId, name: name.trim(), color, sortIndex })
      .returning();
    return c.json(row, 201);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.includes("categories_user_name_uidx")) {
      return c.json({ error: `Category "${name}" đã tồn tại` }, 409);
    }
    throw e;
  }
});

// PUT /api/categories/:id
app.put("/:id", async (c) => {
  if (!validUuid(c.req.param("id"))) return c.json({ error: "Not found" }, 404);
  const userId = getAuth(c)!.userId!;
  const id     = c.req.param("id");
  const update = categoryValues(await readObject(c), false);
  if (Object.keys(update).length === 0) return c.json({ error: "No category fields provided" }, 400);

  try {
    const [row] = await db
      .update(categories)
      .set(update)
      .where(and(eq(categories.id, id), eq(categories.userId, userId)))
      .returning();
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.includes("categories_user_name_uidx")) {
      return c.json({ error: `Category "${update.name}" đã tồn tại` }, 409);
    }
    throw e;
  }
});

// PATCH /api/categories/reorder — bulk update sortIndex
app.patch("/reorder", async (c) => {
  const userId = getAuth(c)!.userId!;
  const items  = reorderValues(await readJson(c));

  await Promise.all(
    items.map(({ id, sortIndex }) =>
      db
        .update(categories)
        .set({ sortIndex })
        .where(and(eq(categories.id, id), eq(categories.userId, userId))),
    ),
  );

  return c.json({ success: true });
});

// DELETE /api/categories/:id
app.delete("/:id", async (c) => {
  if (!validUuid(c.req.param("id"))) return c.json({ error: "Not found" }, 404);
  const userId     = getAuth(c)!.userId!;
  const id         = c.req.param("id");
  const forceParam = c.req.query("force");

  const blocked = () => c.json({ error: "Không thể xóa danh mục" }, 409);
  let result;
  try {
    // Keep the ownership decision and both deletes in one atomic statement.
    // Lock the parent before changing its links; the restrictive FK remains
    // a backstop if a concurrent reference is outside the statement snapshot.
    result = await db.execute<{ outcome: string; owned_count: number | null }>(sql`
      with owned as materialized (
        select id from categories where id = ${id}::uuid and user_id = ${userId}
        for update
      ), links as materialized (
        select l.contact_id, c.user_id = ${userId} as same_owner
        from owned o join contact_categories l on l.category_id = o.id
        left join contacts c on c.id = l.contact_id
      ), guard as materialized (
        select count(*) filter (where same_owner is true)::int as own_count,
               coalesce(bool_or(same_owner is not true), false) as blocked
        from links
      ), removed_links as (
        delete from contact_categories l
        using owned o, guard g
        where l.category_id = o.id and ${forceParam === "true"}::boolean and not g.blocked
          and exists (select 1 from links x where x.contact_id = l.contact_id
                      and x.same_owner is true)
        returning l.contact_id
      ), removed_category as (
        delete from categories c
        using owned o, guard g
        where c.id = o.id and c.user_id = ${userId} and not g.blocked
          and case when ${forceParam === "true"}::boolean
            -- Another writer may already have removed a link in our snapshot.
            -- Still attempt the parent delete; the FK rolls everything back
            -- if a reference actually survives.
            then (select count(*) from removed_links) <= g.own_count
            else g.own_count = 0 end
        returning c.id
      )
      select case when not exists (select 1 from owned) then 'missing'
                  when blocked then 'blocked'
                  when exists (select 1 from removed_category) then 'deleted'
                  else 'in_use' end as outcome,
             case when not blocked and exists (select 1 from owned)
                  then own_count else null end as owned_count
      from guard
    `);
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null;
    const foreignKeyViolation = (value: unknown) =>
      typeof value === "object" && value !== null && "code" in value
        && (value.code === "23001" || value.code === "23503");
    if (foreignKeyViolation(error) || foreignKeyViolation(cause)) return blocked();
    throw error;
  }

  const row = result.rows[0];
  if (row?.outcome === "missing") return c.json({ error: "Not found" }, 404);
  if (row?.outcome === "deleted") return c.json({ success: true });
  if (row?.outcome === "in_use" && forceParam !== "true") {
    const total = Number(row.owned_count);
    if (total > 0) {
      return c.json({ error: `Category đang được gán cho ${total} contact`,
                      contactCount: total }, 409);
    }
  }
  return blocked();
});

export default app;
