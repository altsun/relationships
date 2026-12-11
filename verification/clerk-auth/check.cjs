const assert = require("node:assert/strict");
const path = require("node:path");

// Exhaustive finite abstraction of the actual pure decision functions.
// This does not prove JWT cryptography, SDK internals or production behavior.
const tokens = ["session_token", "api_key", "oauth_token", "m2m_token", "unknown", null, undefined];
const identities = ["fixture_user", "", null, undefined, 123, false];
const flags = [true, false, null, undefined, 1];
const sessionStatuses = ["active", "pending", null, undefined];
const statuses = ["signed-in", "signed-out", "handshake", "unexpected"];
const locations = ["https://fixture.invalid/handshake", "", null, undefined];
const authCases = [null, undefined, false, "fixture", ...tokens.flatMap(tokenType =>
  identities.flatMap(userId => flags.flatMap(isAuthenticated => sessionStatuses.map(sessionStatus => ({ tokenType, userId, isAuthenticated, sessionStatus })))))];
const responseCases = statuses.flatMap(status => locations.map(location => ({ status, location })));

function expectedAuth(a) {
  // Independently stated truth table: precisely one token type, one true flag,
  // and the single nonempty string representative in the bounded domain.
  return a != null && typeof a === "object" && a.tokenType === tokens[0]
    && a.userId === identities[0] && a.isAuthenticated === flags[0]
    && a.sessionStatus !== sessionStatuses[1];
}
function expectedResponse({ status, location }) {
  if (location === locations[0]) return "redirect";
  return [statuses[0], statuses[1]].includes(status) ? "continue" : "error";
}
function authFailures(policy) {
  return authCases.filter(a => policy(a) !== expectedAuth(a));
}
function responseFailures(policy) {
  return responseCases.filter(c => policy(c.status, c.location) !== expectedResponse(c));
}
function verify(policy) {
  assert.deepEqual(authFailures(policy.isAuthorizedSession), []);
  assert.deepEqual(responseFailures(policy.clerkResponseAction), []);
  const a = policy.isAuthorizedSession;
  const r = policy.clerkResponseAction;
  // Mutation controls: each removes a required premise or ordering rule.
  const controls = {
    acceptsMachine: authFailures(x => a(x && typeof x === "object" ? { ...x, tokenType: "session_token" } : x)),
    acceptsSignedOut: authFailures(x => a(x && typeof x === "object" ? { ...x, isAuthenticated: true } : x)),
    acceptsMissingId: authFailures(x => a(x && typeof x === "object" ? { ...x, userId: "fixture_user" } : x)),
    acceptsPending: authFailures(x => a(x && typeof x === "object" ? { ...x, sessionStatus: "active" } : x)),
    acceptsUnknownState: responseFailures((status, location) => r(status === "unexpected" ? "signed-out" : status, location)),
    skipsRedirect: responseFailures((status, _location) => r(status, null)),
    continuesBadHandshake: responseFailures((status, location) => r(status === "handshake" ? "signed-out" : status, location)),
    wrongPrecedence: responseFailures((status, location) => status === "handshake" ? "error" : r(status, location)),
  };
  for (const [name, failures] of Object.entries(controls)) assert.ok(failures.length, `Mutation survived: ${name}`);
  return { authCases: authCases.length, responseCases: responseCases.length,
    counterexamples: Object.fromEntries(Object.entries(controls).map(([name, failures]) => [name, failures.length])) };
}
module.exports = { verify };
if (require.main === module) {
  assert.ok(process.argv[2], "Usage: node check.cjs /path/to/compiled/auth-policy.js");
  console.log(JSON.stringify(verify(require(path.resolve(process.argv[2]))), null, 2));
}
