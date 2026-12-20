import { createClerkClient, type ClerkClient } from "@clerk/backend";
import { getAuthObjectForAcceptedToken, type AuthOptions, type GetAuthFnNoRequest } from "@clerk/backend/internal";
import { getAuth } from "@clerk/hono";
import { createMiddleware } from "hono/factory";
import { clerkResponseAction, isAuthorizedSession } from "./auth-policy.js";

// Singleton client: reuse the SDK instance across warm requests.
const clerk = createClerkClient({
  secretKey: process.env.CLERK_SECRET_KEY!,
  publishableKey: process.env.CLERK_PUBLISHABLE_KEY!,
});

// The optional client is a server-side test seam, never derived from a request.
export function clerkMiddleware(client: ClerkClient = clerk) {
  return createMiddleware(async (c, next) => {
    const requestState = await client.authenticateRequest(c.req.raw, {
      secretKey: process.env.CLERK_SECRET_KEY!,
      publishableKey: process.env.CLERK_PUBLISHABLE_KEY!,
      acceptsToken: "session_token",
    });
    const location = requestState.headers?.get("location");
    requestState.headers?.forEach((value, key) => c.res.headers.append(key, value));
    const action = clerkResponseAction(requestState.status, location);
    if (action === "redirect" && location) return c.redirect(location, 307);
    if (action === "error") throw new Error("Clerk: unexpected authentication state without redirect");

    // Keep the SDK's default pending-session handling. The authenticated
    // state is per request; only the backend client is shared.
    const auth = requestState.toAuth();
    if (!auth) throw new Error("Clerk: missing authentication result");
    // Official getAuth calls the context value with AuthOptions. Use the
    // same token projection as @clerk/hono, without broadening authentication.
    const authFn = ((options?: AuthOptions) => getAuthObjectForAcceptedToken({
      authObject: auth,
      acceptsToken: options?.acceptsToken,
    })) as GetAuthFnNoRequest;
    c.set("clerkAuth", authFn);
    c.set("clerk", client);
    await next();
  });
}

export const requireAuth = createMiddleware(async (c, next) => {
  const auth = getAuth(c, { acceptsToken: "session_token" });
  if (!isAuthorizedSession(auth)) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});
