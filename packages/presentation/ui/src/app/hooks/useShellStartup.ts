import { useEffect } from "react";
import { useAfterFirstPaint } from "../after-first-paint";
import { markUiStartup } from "../startup-marks";
import { useAppStore } from "../../state/app-store";
import {
  loadConnectionSettingsModalModule,
  loadSettingsDrawerModule,
  loadWorkspaceImportModalModule,
  prefetchOverlayModulesAfterIdle,
} from "../../shared/overlay/overlay-modules";
import type { useToolPages } from "./useToolPages";

export function useShellStartup(toolPagesModel: ReturnType<typeof useToolPages>) {
  const { hostStatus, deferStartupContent } = toolPagesModel;
  // 通信日志/属性/插件面板属于非关键启动工作，等主壳与表格完成首帧后再挂载。
  // 顶栏与侧栏随同一个外壳提交，只等待一次绘制。
  const stagedShellBodyReady = useAfterFirstPaint(hostStatus === "ready");
  const shellBodyReady = !deferStartupContent || stagedShellBodyReady;
  const stagedBottomPanelReady = useAfterFirstPaint(hostStatus === "ready" && shellBodyReady);
  const bottomPanelReady = !deferStartupContent || stagedBottomPanelReady;
  // 先提交轻量外壳（Header/侧栏/布局），下一帧再挂载寄存器表。两部分各自成为
  // 独立 React commit，工作区恢复仍只发生一次，不展示默认表或默认行。
  const stagedWorkspaceContentReady = useAfterFirstPaint(hostStatus === "ready" && shellBodyReady);
  const workspaceContentReady = !deferStartupContent || stagedWorkspaceContentReady;
  const stagedRegisterTableContentReady = useAfterFirstPaint(
    hostStatus === "ready" && workspaceContentReady,
  );
  const registerTableContentReady = !deferStartupContent || stagedRegisterTableContentReady;
  useEffect(() => {
    if (hostStatus === "ready") markUiStartup("shell-ready");
  }, [hostStatus]);
  useEffect(() => {
    if (!shellBodyReady) return;
    markUiStartup("header-actions-ready");
    markUiStartup("shell-body-ready");
  }, [shellBodyReady]);
  useEffect(() => {
    if (workspaceContentReady) markUiStartup("workspace-content-ready");
  }, [workspaceContentReady]);
  useEffect(() => {
    if (registerTableContentReady) {
      markUiStartup("register-table-content-ready");
    }
  }, [registerTableContentReady]);
  useEffect(() => {
    if (bottomPanelReady) markUiStartup("bottom-panel-ready");
  }, [bottomPanelReady]);
  // 用户开始操作后，在空闲时段逐项预取交互模块。用户悬停/聚焦入口时会更早
  // 触发同一 import promise；两处不会重复下载，也不会把预取放进首屏关键路径。
  useEffect(() => {
    if (!shellBodyReady) return;
    return prefetchOverlayModulesAfterIdle([
      loadConnectionSettingsModalModule,
      loadSettingsDrawerModule,
      loadWorkspaceImportModalModule,
    ]);
  }, [shellBodyReady]);
  // 工作区加载恢复元数据（恢复提示）：加载后写入，用于主体顶部横幅。
  const workspaceRecovery = useAppStore((s) => s.workspaceRecovery);
  // 仅订阅表元数据（id/name）与从站地址：行数据变化不触发本组件重渲染，
  // 避免单行更新（编辑/WP 轮询）级联重渲染整个应用树（性能优化）。
  // 注意：useShallow 只对“原语值/原语数组”逐项浅比较，因此投影为两个原语数组，

  return {
    workspaceContentReady,
    registerTableContentReady,
    workspaceRecovery,
    bottomPanelReady,
    shellBodyReady,
  };
}
