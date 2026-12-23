import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body) => {
    if (body[0] === "#") {
      const code =
        body[1].toLowerCase() === "x"
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[body.toLowerCase()] ?? all;
  });
}

/** Strip HTML tags and decode entities; keep single-line plain text. */
function cleanText(html) {
  const withoutTags = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(withoutTags).replace(/\s+/g, " ").trim();
}

export function tableRows(html) {
  const rows = [];
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [];
    for (const td of tr[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)) {
      cells.push(cleanText(td[2]));
    }
    rows.push(cells);
  }
  return rows;
}

/** Like tableRows but keeps rowspan/colspan so callers can inherit spanned cells. */
export function tableRowsWithSpans(html) {
  const rows = [];
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [];
    for (const td of tr[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)) {
      const attrs = td[1];
      cells.push({
        text: cleanText(td[2]),
        rowspan: Number(/rowspan="(\d+)"/i.exec(attrs)?.[1] ?? 1),
        colspan: Number(/colspan="(\d+)"/i.exec(attrs)?.[1] ?? 1),
      });
    }
    rows.push(cells);
  }
  return rows;
}

/** Find non-nested HTML tables and their character offsets. */
export function tablesIn(text, start = 0, end = text.length) {
  const slice = text.slice(start, end);
  const tables = [];
  for (const match of slice.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    tables.push({
      start: start + (match.index ?? 0),
      end: start + (match.index ?? 0) + match[0].length,
      html: match[0],
    });
  }
  return tables;
}

export function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

export function sectionRange(lines, startPattern, endPattern) {
  const start = lines.findIndex((line) => startPattern.test(line));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (endPattern?.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

/** Discover the base manual and the supplementary PRG markdown files. */
export function discoverSource(sourceDir) {
  const names = readdirSync(sourceDir)
    .filter((name) => name.endsWith(".md"))
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  const baseName = names.find((name) => name.includes("技术手册"));
  if (!baseName) throw new Error("Missing base technical manual markdown in " + sourceDir);
  const supplementNames = names.filter((name) => name.includes("补充说明"));
  if (!supplementNames.length)
    throw new Error("Missing supplementary markdown in " + sourceDir);
  return {
    base: {
      name: baseName,
      text: readFileSync(path.join(sourceDir, baseName), "utf8"),
    },
    supplements: supplementNames.map((name) => {
      const prg = /PRG\s*(\d+)/i.exec(name)?.[1] ?? "unknown";
      const ezz = /EZZ(\d+)/i.exec(name)?.[1] ?? "";
      return {
        name,
        prg,
        ezz,
        label: "PRG " + prg + (ezz ? "（EZZ" + ezz + "）" : ""),
        text: readFileSync(path.join(sourceDir, name), "utf8"),
      };
    }),
  };
}

export function normalizeLatex(text) {
  return text
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\mathrm\{([^{}]*)\}/g, "$1")
    .replace(/\^\{([^{}]*)\}/g, "^$1")
    .replace(/\\pm/g, "±")
    .replace(/\\times/g, "×")
    .replace(/\\le/g, "≤")
    .replace(/\\ge/g, "≥")
    .replace(/\$/g, "");
}

function tableToMarkdown(html) {
  const rows = tableRows(html);
  if (!rows.length) return "";
  if (rows[0].some((cell) => cell.includes("No.(Hex.)"))) return "";
  const lines = [];
  for (const row of rows) {
    const cells = row.filter((cell) => cell !== "");
    if (!cells.length) continue;
    if (cells.length === 1) lines.push(cells[0]);
    else lines.push("- " + cells.join(" | "));
  }
  return lines.join("\n");
}

/** Convert raw manual markdown into the restricted documentation subset. */
export function manualToMarkdown(raw) {
  let text = raw;
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  text = text.replace(/<img\b[^>]*>/gi, "");
  text = text.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) =>
    "\n" + tableToMarkdown(table) + "\n",
  );
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(?:p|div|li|tr)>/gi, "\n");
  text = text.replace(/<[^>]*>/g, "");
  text = normalizeLatex(decodeEntities(text));
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/[ \t]+/g, " ").trimEnd();
    const trimmed = line.trim();
    if (trimmed === "") {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    const heading = /^#{0,6}\s*[■◆]\s*(.+)$/.exec(trimmed);
    if (heading) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      out.push("## " + heading[1].trim());
      out.push("");
      continue;
    }
    const mdHeading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (mdHeading) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      out.push("## " + mdHeading[2].trim());
      out.push("");
      continue;
    }
    if (/^<!--/.test(trimmed)) continue;
    out.push(trimmed);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
