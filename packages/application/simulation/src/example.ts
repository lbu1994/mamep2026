import {
  createEmptyWorkspace,
  createRegisterSheet,
  createEmptyRow,
  RegisterAddress,
  type RegisterSheet,
  type TraceProfile,
  type Workspace,
} from "@mamep2026/domain";
import { tables, isBit, exampleSignals, exampleControls } from "./settings";

const holdingRows = [...exampleSignals, ...exampleControls];
const names = [
  holdingRows.map((row) => row.name),
  exampleSignals.map((row) => row.name),
  ["Run Command", "Enable", "Reset"],
  ["Remote", "Locked", "Ready"],
];
function signalTrace(sheet: RegisterSheet): TraceProfile {
  const channels = exampleSignals.map(({ address, name }, index) => {
    const row = sheet.rows.find((r) => r.addressValue?.value === address);
    if (!row) throw Error("Missing example signal row");
    return {
      id: "signal-" + address,
      rowId: row.rowId,
      address,
      quantity: 1,
      name,
      type: row.dataType,
      unit: "",
      scalar: true,
      color: index,
      enabled: true,
      visible: true,
      group: index + 1,
      scale: 1,
      offset: 0,
      digits: 0,
    };
  });
  return {
    id: "simulation-signals",
    number: 1,
    name: "Signals",
    open: false,
    channels,
    plots: channels.map((c) => ({
      id: c.group,
      name: c.name,
      left: [c.id],
      right: [],
      collapsed: false,
    })),
    config: {
      interval: 100,
      limit: 1000,
      unit: "points",
      mode: "continuous",
    },
    mode: "wave",
    format: "value",
    axis: "elapsed",
    side: null,
    split: 50,
    width: 25,
    scales: [],
    columns: ["elapsed"],
    columnWidths: {},
    analysis: null,
    scope: "all",
    waitSeconds: 0,
    log: "errors",
  };
}

export function exampleWorkspace(
  preferences: Workspace["preferences"],
): Workspace {
  const workspace = createEmptyWorkspace();
  workspace.preferences = preferences;
  workspace.sheets = tables.map((type, index) => {
    const title = [
      "HOLDING REGISTERS",
      "INPUT REGISTERS",
      "COILS",
      "DISCRETE INPUTS",
    ][index];
    const sheet = createRegisterSheet(title + " 1", index, type);
    sheet.slaveAddress = 1;
    sheet.registerRadix = "dec";
    sheet.rows = (names[index] ?? []).map((name, rowIndex) => {
      const holding =
        type === "holding-register" ? holdingRows[rowIndex] : undefined;
      const address = holding?.address ?? rowIndex;
      const result = RegisterAddress.create(address);
      if (!result.ok) throw Error(result.error.code);
      const dataType =
        holding && "dataType" in holding
          ? holding.dataType
          : isBit(type)
            ? "bool"
            : "unsigned";
      return {
        ...createEmptyRow(type),
        order: rowIndex + 1,
        name,
        addressDraft: String(address),
        addressValue: result.value,
        dataType,
        registerCount: 1,
      };
    });
    if (type === "holding-register") {
      sheet.traceProfiles = [signalTrace(sheet)];
    }
    return sheet;
  });
  workspace.sheetNameCounters = Object.fromEntries(tables.map((t) => [t, 2]));
  workspace.activeSheetId = workspace.sheets[0]?.sheetId ?? null;
  return workspace;
}
