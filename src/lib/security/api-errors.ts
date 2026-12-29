export interface SafeErrorMatcher {
  match: string | RegExp;
  message: string;
}

export function toSafeErrorMessage(
  err: unknown,
  fallback: string,
  knownErrors: readonly (string | SafeErrorMatcher)[] = [],
): string {
  if (err instanceof Error) {
    const raw = err.message.trim();
    for (const entry of knownErrors) {
      if (typeof entry === "string") {
        if (raw === entry) return entry;
      } else if (typeof entry.match === "string") {
        if (raw === entry.match) return entry.message;
      } else if (entry.match.test(raw)) {
        return entry.message;
      }
    }
  }
  console.error(fallback, err);
  return fallback;
}
