import { lazy, Suspense } from "react";
import { loadWorkspaceImportModalModule } from "../shared/overlay/overlay-modules";

const WorkspaceImportModal = lazy(() =>
  loadWorkspaceImportModalModule().then((module) => ({
    default: module.WorkspaceImportModal,
  })),
);

export default function DeferredWorkspaceImportModal() {
  return (
    <Suspense fallback={null}>
      <WorkspaceImportModal />
    </Suspense>
  );
}
