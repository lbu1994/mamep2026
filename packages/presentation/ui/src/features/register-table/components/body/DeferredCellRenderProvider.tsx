import { useEffect, useState } from "react";
import { useAppStore } from "../../../../state/app-store";
import {
  createDeferredCellRenderStore,
  DeferredCellRenderContext,
} from "../../shared/deferred-render";

export function DeferredCellRenderProvider({
  children,
  deferStartup,
}: {
  children: React.ReactNode;
  deferStartup: boolean;
}): React.ReactNode {
  const [store] = useState(() => createDeferredCellRenderStore(deferStartup));
  const importReplacementPending = useAppStore(
    (state) =>
      state.workspaceImportDraft !== null &&
      state.workspace === state.workspaceImportDraft.workspace,
  );
  // 工作区导入替换时先使用轻量快照；草稿关闭后分批恢复真实单元格控件。
  if (importReplacementPending) store.setDeferredForRender(true);
  useEffect(() => {
    if (!importReplacementPending) store.setDeferred(false);
  }, [importReplacementPending, store]);
  return (
    <DeferredCellRenderContext.Provider value={store}>
      {children}
    </DeferredCellRenderContext.Provider>
  );
}
