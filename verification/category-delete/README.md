# Category deletion ownership / Quyền sở hữu khi xóa danh mục

**EN.** Only the authenticated category owner may delete the category. A
non-forced conflict may count only the owner's links. Inconsistent legacy
ownership always returns one generic conflict and leaves every row intact.
A confirmed delete removes only links owned by that owner in the same
statement. The restrictive foreign key is a backstop; its error is translated
to the same generic conflict. No migration or data cleanup is included.

**VI.** Chỉ chủ danh mục đã xác thực mới được xóa. Thông báo xác nhận chỉ
đếm liên kết của chính chủ. Nếu liên kết cũ không đồng nhất về quyền sở
hữu, API trả một lỗi chung và không đụng dữ liệu. Khi xóa hợp lệ, việc gỡ
liên kết của chính chủ và xóa danh mục nằm trong cùng câu SQL. Ràng buộc
khóa ngoại vẫn được giữ. Không kèm migration hay dọn dữ liệu.

```sh
node verification/category-delete/model.cjs
pnpm --filter api exec node --import tsx --test test/category-delete-boundary.test.cjs
```

**Evidence / Bằng chứng:** The independent finite model defines outcomes for
38 states: owner, non-owner or missing; 0–2 links per ownership class; forced
or ordinary deletion. The route is checked against every state using an
in-process database with generated Drizzle schema and fake authentication.
The test inspects row survival and response fields; a separate fake FK
diagnostic checks result redaction. The overlap model adds 20 states where fewer links are removed than counted
and the parent either can be deleted or the FK blocks it. A local SQL trigger
keeps one link during cleanup to validate actual rollback when the FK blocks
the parent delete. Four negative controls are rejected, including refusing
on count mismatch after partial unlink. No two-session timing is simulated.
This does not establish hosted Neon concurrency behavior,
production data quality, or the full browser UI behavior.
