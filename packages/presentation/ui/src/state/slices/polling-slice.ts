import {
  applyManualResult,
  applyPollResultStatus,
} from "../../features/register-table/rows/row-result";
import type { AppStoreState, StoreSetter, StoreReader } from "../app-store-types";
import { commitRowEdit } from "../helpers/row-edit";

export function createPollingSlice(set: StoreSetter, get: StoreReader) {
  return {
    setPollingEnabled: (rowId, enabled) => {
      const current = get().pollingOutcomes;
      if (current[rowId] !== undefined) {
        const pollingOutcomes = { ...current };
        delete pollingOutcomes[rowId];
        set({ pollingOutcomes });
      }
      commitRowEdit(get, set, rowId, (row) => ({
        ...row,
        pollingEnabled: enabled,
        updatedAt: Date.now(),
      }));
    },
  } satisfies Partial<AppStoreState>;
}

export function createReadResultsSlice(set: StoreSetter) {
  return {
    recordManualResult: (rowId, result, kind, options) =>
      set((state) => {
        const readSucceeded =
          result.ok &&
          (kind === "read" ||
            options?.writeOutcome?.kind === "write-succeeded-verify-matched" ||
            options?.writeOutcome?.kind === "write-succeeded-verify-mismatched");
        const rowReadCompletions = readSucceeded
          ? { ...state.rowReadCompletions, [rowId]: { receivedAt: Date.now() } }
          : state.rowReadCompletions;
        const next = applyManualResult(
          {
            rowResults: state.rowResults,
            rowDirty: state.rowDirty,
            rowSuccess: state.rowSuccess,
            cellValidationErrors: state.cellValidationErrors,
          },
          rowId,
          result,
          kind,
          options,
        );
        if (
          next.rowResults === state.rowResults &&
          next.rowDirty === state.rowDirty &&
          next.rowSuccess === state.rowSuccess &&
          next.cellValidationErrors === state.cellValidationErrors &&
          rowReadCompletions === state.rowReadCompletions
        ) {
          return state;
        }
        return {
          rowReadCompletions,
          cellValidationErrors: next.cellValidationErrors,
          rowResults: next.rowResults,
          rowDirty: next.rowDirty,
          rowSuccess: next.rowSuccess,
        };
      }),
    recordPollResult: (rowId, result) =>
      set((state) => {
        const rowReadCompletions = result.ok
          ? { ...state.rowReadCompletions, [rowId]: { receivedAt: Date.now() } }
          : state.rowReadCompletions;
        const next = applyPollResultStatus(
          {
            rowResults: state.rowResults,
            rowDirty: state.rowDirty,
            rowSuccess: state.rowSuccess,
            cellValidationErrors: state.cellValidationErrors,
          },
          rowId,
          result,
        );
        const outcome = result.ok ? "success" : "failure";
        const pollingOutcomes =
          state.pollingOutcomes[rowId] === outcome
            ? state.pollingOutcomes
            : { ...state.pollingOutcomes, [rowId]: outcome };
        if (
          next.rowResults === state.rowResults &&
          next.rowDirty === state.rowDirty &&
          next.rowSuccess === state.rowSuccess &&
          pollingOutcomes === state.pollingOutcomes &&
          next.cellValidationErrors === state.cellValidationErrors &&
          rowReadCompletions === state.rowReadCompletions
        ) {
          return state;
        }
        return {
          rowResults: next.rowResults,
          rowDirty: next.rowDirty,
          rowSuccess: next.rowSuccess,
          pollingOutcomes,
          rowReadCompletions,
          cellValidationErrors: next.cellValidationErrors,
        };
      }),
  } satisfies Partial<AppStoreState>;
}
