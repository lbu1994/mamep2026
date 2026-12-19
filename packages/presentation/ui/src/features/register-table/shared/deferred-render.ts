import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

interface DeferredCellRenderStore {
  getSnapshot(): DeferredCellRenderSnapshot;
  subscribe(listener: () => void): () => void;
  setDeferred(deferred: boolean): void;
  setDeferredForRender(deferred: boolean): void;
  setScrolling(scrolling: boolean): void;
  setScrollingForRender(scrolling: boolean): void;
}

interface DeferredCellRenderSnapshot {
  deferred: boolean;
  scrolling: boolean;
  version: number;
}

export function createDeferredCellRenderStore(initiallyScrolling = false): DeferredCellRenderStore {
  let snapshot: DeferredCellRenderSnapshot = {
    deferred: false,
    scrolling: initiallyScrolling,
    version: 0,
  };
  const listeners = new Set<() => void>();
  let notifyGeneration = 0;
  let pendingNotifications: Array<() => void> = [];
  const notifyInBatches = (generation: number): void => {
    if (generation !== notifyGeneration) return;
    const batch = pendingNotifications.splice(0, 1);
    for (const listener of batch) {
      if (listeners.has(listener)) listener();
    }
    if (pendingNotifications.length > 0) {
      setTimeout(() => notifyInBatches(generation), 0);
    }
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setDeferred: (next) => {
      if (snapshot.deferred === next) return;
      snapshot = {
        ...snapshot,
        deferred: next,
        version: snapshot.version + 1,
      };
      if (next) {
        for (const listener of listeners) listener();
        return;
      }
      // Notify one row per task so restoring controls does not commit the full window at once.
      notifyGeneration += 1;
      pendingNotifications = [...listeners];
      setTimeout(() => notifyInBatches(notifyGeneration), 0);
    },
    setDeferredForRender: (next) => {
      if (snapshot.deferred === next) return;
      snapshot = {
        ...snapshot,
        deferred: next,
        version: snapshot.version + 1,
      };
    },
    setScrolling: (next) => {
      if (snapshot.scrolling === next) return;
      snapshot = { ...snapshot, scrolling: next };
      if (next) {
        for (const listener of listeners) listener();
        return;
      }
      // Ready rows return a stable snapshot and ignore this notification.
      // New rows restore all their cells together after scrolling stops.
      notifyGeneration += 1;
      pendingNotifications = [...listeners];
      setTimeout(() => notifyInBatches(notifyGeneration), 0);
    },
    setScrollingForRender: (next) => {
      if (snapshot.scrolling === next) return;
      snapshot = { ...snapshot, scrolling: next };
    },
  };
}

export const DeferredCellRenderContext = createContext<DeferredCellRenderStore | null>(null);

const fallbackDeferredCellRenderStore = createDeferredCellRenderStore();

export function useDeferredCellRenderStore(): DeferredCellRenderStore {
  return useContext(DeferredCellRenderContext) ?? fallbackDeferredCellRenderStore;
}

function scatterDelayMs(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) | 0;
  }
  return (Math.abs(hash) % 192) * 2;
}

export const DeferredRowContext = createContext(false);

/** Subscribe once per row so its cells enter the interactive state together. */
export function useDeferredRowPlaceholder(key: string): boolean {
  const store = useDeferredCellRenderStore();
  const [settledRow, setSettledRow] = useState(() => {
    const { deferred, scrolling, version } = store.getSnapshot();
    return { key, version: deferred || scrolling ? -1 : version };
  });
  const getPendingSnapshot = useCallback(() => {
    const snapshot = store.getSnapshot();
    // Ready rows ignore scroll notifications; an import version still invalidates them.
    return !snapshot.deferred && settledRow.key === key && settledRow.version === snapshot.version
      ? null
      : snapshot;
  }, [key, settledRow, store]);
  const pending = useSyncExternalStore(store.subscribe, getPendingSnapshot, getPendingSnapshot);
  useEffect(() => {
    if (pending === null || pending.deferred || pending.scrolling) return;
    const timer = setTimeout(() => {
      const current = store.getSnapshot();
      // A new wheel event or import can supersede this scheduled upgrade.
      if (current.deferred || current.scrolling || current.version !== pending.version) return;
      setSettledRow({ key, version: pending.version });
    }, scatterDelayMs(key));
    return () => clearTimeout(timer);
  }, [key, pending, store]);
  return pending !== null;
}

export function useDeferredCellPlaceholder(): boolean {
  return useContext(DeferredRowContext);
}
