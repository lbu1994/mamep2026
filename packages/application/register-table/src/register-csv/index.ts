export { RegisterCsvError, CSV_BYTE_LIMIT } from "./format";
export type {
  ParsedRegisterCsv,
  RegisterCsvIssue,
  RegisterCsvImportPreview,
  RegisterCsvMode,
} from "./format";

import { parseRecords } from "./format";
import { prepareRows } from "./prepare";
import { serializeRows } from "./serialize";
export { registerCsvFileName } from "./serialize";

/** The UI schedules these steps between paints. Non-UI callers can run them synchronously. */
export const registerCsvSteps = { parseRecords, prepareRows, serializeRows };

function finish<T>(task: Generator<void, T>): T {
  let step = task.next();
  while (!step.done) step = task.next();
  return step.value;
}

export const parseRegisterCsv = (source: string) =>
  finish(parseRecords(source));
export const prepareRegisterCsvImport = (
  ...args: Parameters<typeof prepareRows>
) => finish(prepareRows(...args));
export const serializeRegisterCsv = (
  ...args: Parameters<typeof serializeRows>
) => finish(serializeRows(...args));
