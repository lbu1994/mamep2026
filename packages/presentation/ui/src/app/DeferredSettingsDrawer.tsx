import { lazy, Suspense, type ComponentProps } from "react";
import { loadSettingsDrawerModule } from "../shared/overlay/overlay-modules";

const SettingsDrawer = lazy(() =>
  loadSettingsDrawerModule().then((module) => ({
    default: module.SettingsDrawer,
  })),
);

export default function DeferredSettingsDrawer(props: ComponentProps<typeof SettingsDrawer>) {
  return (
    <Suspense fallback={null}>
      <SettingsDrawer {...props} />
    </Suspense>
  );
}
