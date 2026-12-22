/** Check raw property names before JSON.parse loses duplicate entries. */
export function deviceInputIssues(text: string): string[] {
  const stack: Set<string>[] = [];
  const issues: string[] = [];
  const tokens = /"(?:[^"\\]|\\.)*"\s*:?|[{}[\]]/g;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token === "{" || token === "[") stack.push(new Set());
    else if (token === "}" || token === "]") stack.pop();
    else if (token.endsWith(":")) {
      const key: unknown = JSON.parse(token.slice(0, -1));
      if (typeof key !== "string") continue;
      const keys = stack.at(-1);
      if (keys?.has(key))
        issues.push("Duplicate JSON key " + key + " at offset " + match.index);
      if (key === "__proto__")
        issues.push("Unsupported JSON property at offset " + match.index);
      keys?.add(key);
    }
    if (stack.length > 64) return ["Device JSON exceeds 64 nesting levels"];
    if (issues.length >= 100) break;
  }
  return issues;
}
