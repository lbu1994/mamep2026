import { startTransition, useEffect, useState } from "react";

/** Release deferred content in a task after paint, with a hidden-tab fallback. */
export function useAfterFirstPaint(enabled: boolean): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled || ready) return;
    let frame: number | null = null;
    let paintTask: ReturnType<typeof setTimeout> | null = null;
    let released = false;
    const markReady = (): void => {
      if (released) return;
      released = true;
      clearTimeout(timer);
      startTransition(() => setReady(true));
    };
    const timer = setTimeout(markReady, 100);
    if (typeof requestAnimationFrame === "function") {
      frame = requestAnimationFrame(() => {
        // A frame callback runs before paint. Starting React work inside it can
        // combine consecutive startup stages into the same blocking task.
        paintTask = setTimeout(markReady, 0);
      });
    }
    return () => {
      clearTimeout(timer);
      if (paintTask !== null) clearTimeout(paintTask);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [enabled, ready]);

  return enabled && ready;
}
