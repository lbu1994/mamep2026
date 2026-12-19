// Analyze workspace source paths and skip the installed copies of shared packages.
export const options = {
  outputType: "json",
  tsPreCompilationDeps: true,
  doNotFollow: { path: "(^|/)node_modules/" },
  exclude: { path: "(^|/)(node_modules|dist|release|coverage|test-reports)/" },
  ruleSet: {
    forbidden: [
      {
        name: "unresolved-relative",
        severity: "error",
        from: {},
        to: { couldNotResolve: true, path: "^\\." },
      },
      {
        name: "domain-to-outer-layer",
        severity: "error",
        from: { path: "^packages/domain/[^/]+/src/", pathNot: "\\.test\\." },
        to: {
          path: "^(apps|plugins|packages/(platform|plugin|presentation|application))/",
        },
      },
      {
        name: "shared-to-app",
        severity: "error",
        from: { path: "^packages/" },
        to: { path: "^apps/" },
      },
    ],
  },
};

export const resolveOptions = {
  extensions: [".ts", ".tsx", ".d.ts", ".mjs", ".js", ".json", ".css"],
  exportsFields: ["exports"],
  conditionNames: ["types", "import", "node", "default"],
};
