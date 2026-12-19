import fs from "node:fs";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { sizeLimits, codePattern, lineOptions } from "../../tooling/architecture/size-limits.mjs";

// Strip CSS comments without consuming comment markers in quoted strings.
function cssLines(source) {
  const text = source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\//g, (part) =>
    part.startsWith("/*") ? part.replace(/[^\n]/g, "") : part,
  );
  return text.split("\n").filter((line) => line.trim()).length;
}

function functionPath(node) {
  const names = [];
  for (let item = node; item; item = item.parent) {
    const name = item.id?.name ?? item.key?.name ?? item.key?.value;
    if (name) names.push(String(name));
    else if (item.type === "CallExpression")
      names.push(item.callee.property?.name ?? item.callee.name ?? "call");
    else if (
      item.type === "ArrowFunctionExpression" ||
      (item.type === "FunctionExpression" && !item.parent.method && item.parent.type !== "MethodDefinition")
    )
      names.push("callback");
  }
  return names.reverse().join(".");
}

const linter = new Linter();
export function measureFile(file, source) {
  const limits = sizeLimits(file);
  if (file.endsWith(".css")) return { file, limits, lines: cssLines(source), functions: [] };
  const names = new Map();
  function record(node) {
    // Method reports start at the name, before the function parameter list.
    const start = node.parent.type === "MethodDefinition" || node.parent.method ? node.parent : node;
    names.set(start.range[0], { name: functionPath(node), end: node.range[1] });
  }
  const messages = linter.verify(
    source,
    {
      files: ["**/*.{js,ts,tsx,jsx,cjs,mjs,mts,cts}"],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { tsconfigRootDir: process.cwd() },
      },
      plugins: {
        size: {
          rules: {
            names: {
              create: () => ({
                FunctionDeclaration: record,
                FunctionExpression: record,
                ArrowFunctionExpression: record,
              }),
            },
          },
        },
      },
      rules: {
        "size/names": "warn",
        "max-lines": ["warn", lineOptions(0)],
        "max-lines-per-function": ["warn", lineOptions(limits.fn)],
      },
    },
    { filename: file, allowInlineConfig: false },
  );
  let lines = 0;
  const functions = [];
  const offsets = [0];
  for (const match of source.matchAll(/\r\n?|\n/g)) offsets.push(match.index + match[0].length);
  for (const message of messages) {
    const count = Number(message.message.match(/too many lines \((\d+)\)/)?.[1]);
    if (message.messageId !== "exceed" || !Number.isInteger(count))
      throw new Error(file + ": " + message.message);
    if (message.ruleId === "max-lines") lines = count;
    else {
      const offset = offsets[message.line - 1] + message.column - 1;
      const owner =
        names.get(offset) ??
        [...names].reverse().find(([start, info]) => start <= offset && info.end >= offset)?.[1];
      functions.push({
        name: owner?.name || message.message.split(" has too")[0],
        line: message.line,
        lines: count,
      });
    }
  }
  return { file, limits, lines, functions };
}

export function auditSizes(rows, baseline) {
  const current = {};
  const excess = [];
  const warnings = [];
  for (const { file, limits, lines, functions } of rows) {
    if (lines > limits.file) current[file] = [lines];
    for (const fn of functions) {
      if (limits.test) {
        warnings.push({ file, ...fn });
        continue;
      }
      const key = file + " | " + fn.name;
      (current[key] ??= []).push(fn.lines);
    }
  }
  // Sibling callbacks share a name. Compare every occurrence, largest first.
  for (const [key, sizes] of Object.entries(current)) {
    sizes.sort((a, b) => b - a);
    sizes.forEach((value, i) => {
      const previous = baseline[key]?.[i];
      if (previous === undefined || value > previous)
        excess.push("size | " + key + " | " + value + " > " + (previous ?? "limit"));
    });
  }
  const reduced = Object.keys(baseline).filter((key) =>
    baseline[key].some((value, i) => (current[key]?.[i] ?? 0) < value),
  );
  return { current, excess, reduced, warnings };
}

export function measureSizes(files) {
  return [...files]
    .filter((f) => codePattern.test(f) || f.endsWith(".css"))
    .map((file) => measureFile(file, fs.readFileSync(file, "utf8")));
}
