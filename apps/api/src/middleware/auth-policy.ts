// Pure decisions: no I/O, headers, credentials or context mutation.
export function clerkResponseAction(status: string, location: string | null | undefined) {
  if (location) return "redirect";
  return status === "signed-in" || status === "signed-out" ? "continue" : "error";
}

export function isAuthorizedSession(auth: unknown): boolean {
  if (!auth || typeof auth !== "object") return false;
  const value = auth as { tokenType?: unknown; isAuthenticated?: unknown; userId?: unknown; sessionStatus?: unknown };
  return value.tokenType === "session_token"
    && value.isAuthenticated === true
    && value.sessionStatus !== "pending"
    && typeof value.userId === "string"
    && value.userId.length > 0;
}
