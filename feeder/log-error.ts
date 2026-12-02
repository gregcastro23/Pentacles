/** SDK and runtime diagnostics can include authenticated WebSocket URLs. */
export function redactLogText(text: string): string {
  return text
    .replace(/([?&](?:token|access_token|auth|api_key)=)[^\s&#"'<>]+/gi, "$1[redacted]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, "$1[redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted JWT]");
}

export function logError(error: unknown): string {
  if (typeof error === "string") return redactLogText(error);
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return redactLogText(error.message);
  }
  return "Unknown error";
}
