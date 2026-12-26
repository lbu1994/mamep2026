import { useEffect, useState } from "react";
import type { AppHost } from "../../../host/host";

// Probe the extension host without opening a chooser or creating a recording.
export function useTraceDisk(host: AppHost | null | undefined) {
  const [trusted, setTrusted] = useState<AppHost>();
  useEffect(() => {
    if (host?.platform !== "vscode" || !host.traceDisk) return;
    let active = true;
    void host.traceDisk({ version: 1, key: "capability", op: "check" }).then(
      (result) => {
        if (active && result.state === "written") setTrusted(host);
      },
      () => {
        if (active) setTrusted(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [host]);
  return host?.platform === "vscode" && host !== trusted ? undefined : host?.traceDisk;
}
