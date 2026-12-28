import { lazy, Suspense } from "react";
import { loadConnectionSettingsModalModule } from "../shared/overlay/overlay-modules";

const ConnectionSettingsModal = lazy(() =>
  loadConnectionSettingsModalModule().then((module) => ({
    default: module.ConnectionSettingsModal,
  })),
);

export default function DeferredConnectionSettingsModal() {
  return (
    <Suspense fallback={null}>
      <ConnectionSettingsModal />
    </Suspense>
  );
}
