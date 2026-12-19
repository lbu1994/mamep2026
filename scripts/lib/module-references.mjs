import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const TEST_SOURCE_PATTERN =
  /\.(?:test|spec|run|test-utils)\.[cm]?[jt]sx?$|(?:^|\/)(?:test|tests|testing)(?:\/|$)/;

const CONFIG_SOURCE_PATTERN =
  /(?:^|\/)[^/]*\.config\.[cm]?[jt]s$|(?:^|\/)(?:scripts?|tools|tooling)(?:\/|$)|^plugins\/page-test-setup\.ts$/;

export function toPosixPath(filePath) {
  return filePath.split(path.sep).join("/");
}

export function isInside(directory, candidate) {
  const relative = path.relative(directory, candidate);
  return (
    relative !== "" &&
    !relative.startsWith(`..${path.sep}`) &&
    relative !== ".." &&
    !path.isAbsolute(relative)
  );
}

function scriptKindFor(filePath) {
  if (filePath.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (filePath.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (filePath.endsWith(".js") || filePath.endsWith(".mjs") || filePath.endsWith(".cjs")) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function isFullyTypeOnlyImport(node) {
  const clause = node.importClause;
  if (clause === undefined) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name !== undefined) return false;
  return (
    clause.namedBindings !== undefined &&
    ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.length > 0 &&
    clause.namedBindings.elements.every((element) => element.isTypeOnly)
  );
}

function isFullyTypeOnlyExport(node) {
  if (node.isTypeOnly) return true;
  return (
    node.exportClause !== undefined &&
    ts.isNamedExports(node.exportClause) &&
    node.exportClause.elements.length > 0 &&
    node.exportClause.elements.every((element) => element.isTypeOnly)
  );
}

function stringLiteralText(node) {
  return node !== undefined && ts.isStringLiteral(node) ? node.text : null;
}

/**
 * 使用 TypeScript AST 提取静态、动态、类型与 CommonJS 引用，避免正则被换行或注释误导。
 */
export function extractModuleReferences(filePath, sourceText = null) {
  const text = sourceText ?? fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(
    filePath,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(filePath),
  );
  const references = [];
  const add = (specifier, typeOnly) => {
    if (specifier !== null) references.push({ specifier, typeOnly });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      add(stringLiteralText(node.moduleSpecifier), isFullyTypeOnlyImport(node));
    } else if (ts.isExportDeclaration(node)) {
      add(stringLiteralText(node.moduleSpecifier), isFullyTypeOnlyExport(node));
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(stringLiteralText(node.arguments[0]), false);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "require"
    ) {
      add(stringLiteralText(node.arguments[0]), false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(stringLiteralText(node.argument.literal), true);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return references;
}

export function parsePackageSpecifier(specifier) {
  if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) {
    return null;
  }
  const parts = specifier.split("/");
  if (specifier.startsWith("@")) {
    if (parts.length < 2) return null;
    return {
      packageName: parts.slice(0, 2).join("/"),
      subpath: parts.slice(2).join("/"),
    };
  }
  return {
    packageName: parts[0],
    subpath: parts.slice(1).join("/"),
  };
}

export function isRuntimeSource(filePath) {
  const normalized = toPosixPath(filePath);
  return !TEST_SOURCE_PATTERN.test(normalized) && !CONFIG_SOURCE_PATTERN.test(normalized);
}
