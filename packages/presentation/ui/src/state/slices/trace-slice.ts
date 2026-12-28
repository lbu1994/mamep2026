import { TraceBuffer } from "@mamep2026/application/trace-buffer";
import { requestRouteForSheet, sheetRouteError } from "../../host/request-route";
import { traceUnavailableReason } from "../../features/trace/trace-availability";
import { rowDataTypeError } from "@mamep2026/register-table";
import type {
  TraceWindowSample,
  AppStoreState,
  StoreSetter,
  StoreReader,
} from "../app-store-types";

const TRACE_CONTINUE_CAPACITY = 10000;

let nextTraceGeneration = 0;

export function createTraceWindowsSlice(set: StoreSetter) {
  return {
    openTraceWindow: (rowId) =>
      set((state) => {
        const row = state.workspace.sheets
          .flatMap((sheet) => sheet.rows)
          .find((candidate) => candidate.rowId === rowId);
        if (row === undefined) return state;
        const current = state.traceWindows[rowId];
        const traceFocusRequest = { rowId };
        const traceWindowOrder = [
          ...state.traceWindowOrder.filter(
            (key) => key !== rowId && state.traceWindows[key] !== undefined,
          ),
          rowId,
        ];
        if (current !== undefined) {
          // Move the existing keyed component last without replacing its model.
          return { traceWindowOrder, traceFocusRequest };
        }
        if (traceUnavailableReason(row) !== null) return state;
        return {
          traceFocusRequest,
          traceWindowOrder,
          traceWindows: {
            ...state.traceWindows,
            [rowId]: {
              rowId,
              bufferSize: "continue",
              // The default speed corresponds to an 860 ms sampling interval.
              speed: 40,
              // Wait for Play before starting any sampling requests.
              playing: false,
              started: false,
              buffer: new TraceBuffer<TraceWindowSample>(TRACE_CONTINUE_CAPACITY),
              generation: ++nextTraceGeneration,
              restartVersion: 0,
              nextNo: 1,
              binding: null,
              average: null,
              averageStats: null,
            },
          },
        };
      }),
    closeTraceWindow: (rowId) =>
      set((state) => {
        state.host?.traceStop(rowId);
        const windows = { ...state.traceWindows };
        delete windows[rowId];
        const traceFocusRequest =
          state.traceFocusRequest?.rowId === rowId ? null : state.traceFocusRequest;
        const traceWindowOrder = state.traceWindowOrder.filter((key) => key !== rowId);
        return { traceWindows: windows, traceWindowOrder, traceFocusRequest };
      }),
  } satisfies Partial<AppStoreState>;
}

export function createTraceBindingSlice(set: StoreSetter, get: StoreReader) {
  return {
    bindTrace: (rowId) => {
      const state = get();
      const current = state.traceWindows[rowId];
      const sheet = state.workspace.sheets.find((sheet) =>
        sheet.rows.some((row) => row.rowId === rowId),
      );
      const row = sheet?.rows.find((row) => row.rowId === rowId);
      if (
        !current?.playing ||
        state.connectionState !== "connected" ||
        state.host === null ||
        sheet === undefined ||
        row?.addressValue == null ||
        state.unavailablePluginSheetIds.has(sheet.sheetId) ||
        sheetRouteError(state.host, sheet) !== null ||
        rowDataTypeError(sheet.type, row, state.dataTypeResolver, sheet.addressLayout) !== null
      )
        return null;
      const binding = {
        generation: ++nextTraceGeneration,
        sheetId: sheet.sheetId,
        rowId,
        address: row.addressValue.value,
        quantity: row.registerCount,
        dataType: row.dataType,
        route: Object.freeze(requestRouteForSheet(state.host, sheet)),
      };
      set({
        traceWindows: {
          ...state.traceWindows,
          [rowId]: {
            ...current,
            started: true,
            generation: binding.generation,
            binding,
          },
        },
      });
      return binding;
    },
    invalidateTrace: (rowId) =>
      set((state) => {
        const current = state.traceWindows[rowId];
        if (current === undefined) return state;
        state.host?.traceStop(rowId);
        return {
          traceWindows: {
            ...state.traceWindows,
            [rowId]: {
              ...current,
              binding: null,
              generation: ++nextTraceGeneration,
              restartVersion: current.restartVersion + 1,
            },
          },
        };
      }),
    clearTrace: (rowId) => {
      get().invalidateTrace(rowId);
      set((state) => {
        const current = state.traceWindows[rowId];
        if (current === undefined) return state;
        current.buffer.clear();
        return {
          traceWindows: {
            ...state.traceWindows,
            [rowId]: {
              ...current,
              nextNo: 1,
              average: null,
              averageStats: null,
            },
          },
        };
      });
    },
  } satisfies Partial<AppStoreState>;
}

export function createTracePlaybackSlice(set: StoreSetter) {
  return {
    setTracePlaying: (rowId, playing) =>
      set((state) => {
        const current = state.traceWindows[rowId];
        if (current === undefined || current.playing === playing) return state;
        state.host?.traceStop(rowId);
        return {
          traceWindows: {
            ...state.traceWindows,
            [rowId]: {
              ...current,
              playing,
              binding: null,
              generation: ++nextTraceGeneration,
            },
          },
        };
      }),
    setTraceBufferSize: (rowId, bufferSize) =>
      set((state) => {
        const current = state.traceWindows[rowId];
        if (current === undefined) return state;
        current.buffer.resize(
          bufferSize === "continue" ? TRACE_CONTINUE_CAPACITY : Number(bufferSize),
        );
        return {
          traceWindows: {
            ...state.traceWindows,
            [rowId]: {
              ...current,
              bufferSize,
              average: null,
              averageStats: null,
            },
          },
        };
      }),
    setTraceSpeed: (rowId, speed) =>
      set((state) => {
        const current = state.traceWindows[rowId];
        if (current === undefined || current.speed === speed) return state;
        state.host?.traceStop(rowId);
        return {
          traceWindows: {
            ...state.traceWindows,
            [rowId]: {
              ...current,
              speed,
              binding: null,
              generation: ++nextTraceGeneration,
            },
          },
        };
      }),
  } satisfies Partial<AppStoreState>;
}

export function createTraceSamplesSlice(set: StoreSetter) {
  return {
    appendTraceSample: (rowId, sample) =>
      set((state) => {
        const current = state.traceWindows[rowId];
        const binding = current?.binding;
        if (
          !current?.playing ||
          binding == null ||
          state.connectionState !== "connected" ||
          sample.key !== rowId ||
          sample.rowId !== rowId ||
          sample.sheetId !== binding.sheetId ||
          sample.generation !== binding.generation ||
          sample.address !== binding.address ||
          sample.quantity !== binding.quantity ||
          sample.route.protocol !== binding.route.protocol ||
          sample.route.unitAddress !== binding.route.unitAddress ||
          JSON.stringify(sample.route.addressTransform) !==
            JSON.stringify(binding.route.addressTransform)
        )
          return state;
        current.buffer.push(
          Object.freeze({
            ...sample,
            route: Object.freeze({ ...sample.route }),
            no: current.nextNo,
          }),
        );
        return {
          traceWindows: {
            ...state.traceWindows,
            [rowId]: {
              ...current,
              nextNo: current.nextNo + 1,
              average: null,
              averageStats: null,
            },
          },
        };
      }),
    setTraceAverage: (rowId, average, stats = null) =>
      set((state) => {
        const current = state.traceWindows[rowId];
        if (current === undefined) return state;
        return {
          traceWindows: {
            ...state.traceWindows,
            [rowId]: { ...current, average, averageStats: stats },
          },
        };
      }),
  } satisfies Partial<AppStoreState>;
}
