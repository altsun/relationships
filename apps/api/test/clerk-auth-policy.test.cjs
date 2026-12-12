const { test } = require("node:test");
const { verify } = require("../../../verification/clerk-auth/check.cjs");
const policy = require("../src/middleware/auth-policy.ts");

test("bounded authorization and handshake invariants, with mutation controls", () => {
  console.log(JSON.stringify(verify(policy)));
});

test("frozen API dependency graph keeps the adapter and backend pins coherent", () => {
  require("../../../verification/clerk-auth/check-dependencies.cjs").run();
});
