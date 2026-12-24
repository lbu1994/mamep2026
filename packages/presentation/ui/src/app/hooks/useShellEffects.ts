import { useEffect, useLayoutEffect } from "react";
import { deriveAppliedPrimary } from "../../features/plugin/theme-contributions";
import { useAppStore } from "../../state/app-store";
import type { useToolPages } from "./useToolPages";
import type { useWorkspaceSelection } from "./useWorkspaceSelection";
import type { useAppTheme } from "./useAppTheme";
import type { useSheetGroups } from "./useSheetGroups";
import type { useShellLayout } from "./useShellLayout";

export function useShellEffects(
  shellLayoutModel: ReturnType<typeof useShellLayout>,
  toolPagesModel: ReturnType<typeof useToolPages>,
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
  sheetGroupsModel: ReturnType<typeof useSheetGroups>,
  appThemeModel: ReturnType<typeof useAppTheme>,
) {
  const { sidebarListRef, sidebarRenamingSheetId } = shellLayoutModel;
  const { host } = toolPagesModel;
  const { setConnectionState, connectionState } = workspaceSelectionModel;
  const { activeSheetSlaveAddress, currentSheet } = sheetGroupsModel;
  const {
    theme,
    useEditorColors,
    colorSeed,
    language,
    pluginThemeReady,
    selectedThemeColor,
    themeColorSeed,
    setThemeColorSeed,
    effectiveThemeConfig,
  } = appThemeModel;
  useEffect(() => {
    sidebarListRef.current?.querySelectorAll<HTMLLIElement>("li[data-sheet-id]").forEach((el) => {
      // 正在重命名的表项不可拖拽：编辑输入框渲染在该 li 内，若 li 保持 draggable，
      // 用户在输入框上按住+拖动执行文本选择，不触发拖拽表项。
      // 其余表项保持可拖拽排序；本 effect 每次渲染后执行，随 sidebarRenamingSheetId 更新。
      el.draggable = el.dataset.sheetId !== sidebarRenamingSheetId;
    });
  });

  // 连接状态同步。
  useEffect(() => {
    if (host === null || host === undefined) return;
    setConnectionState(host.getConnectionState());
    const unsubscribe = host.subscribeConnectionState((state) => setConnectionState(state));
    return unsubscribe;
  }, [host, setConnectionState]);

  // 活动表 Slave Address / TCP Unit ID -> 会话：切换表/修改当前表值，或连接建立时，
  // 后续请求使用新值（TCP Unit ID 会话内动态修改——连接后按活动表值覆盖
  // profile.unitId 初始值，与「每表独立」语义一致）。
  useEffect(() => {
    if (host === null || host === undefined) return;
    host.setSlaveAddress(activeSheetSlaveAddress);
  }, [host, activeSheetSlaveAddress, connectionState]);

  // 主题同步到 <html data-mamep-theme>：index.css 的 --mamep-* 暗色令牌依赖该属性，
  // 与 antd ConfigProvider 的暗色算法一起切换（组件内不得散落主题判断）。
  useLayoutEffect(() => {
    document.documentElement.dataset.mamepTheme = theme;
    document.documentElement.toggleAttribute("data-mamep-editor-colors", useEditorColors);
    document.documentElement.toggleAttribute("data-mamep-default-accent", colorSeed === null);
    return () => {
      delete document.documentElement.dataset.mamepTheme;
      document.documentElement.removeAttribute("data-mamep-editor-colors");
      document.documentElement.removeAttribute("data-mamep-default-accent");
    };
  }, [theme, colorSeed, useEditorColors]);

  // 界面语言同步到 <html lang>（无障碍：屏幕阅读器据此选择发音；同时是「首屏偏好」的可观测
  // 标记——首帧渲染前由组合根 hydrate，见 apps/web/src/bootstrap/boot-preferences.ts）。
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // 主色种子回写：插件就绪后才把解析结果（或 null）写入 store → 启动缓存持久化，
  // 供下次刷新首帧直接着色。就绪前**不写**，否则会覆盖缓存种子（过渡着色依赖它）；
  // 值未变化则不写（避免 set → 重渲染 → effect 重复触发的循环）。
  useEffect(() => {
    if (!pluginThemeReady) return;
    const resolvedSeed = selectedThemeColor?.colorPrimary ?? null;
    if (resolvedSeed === themeColorSeed) return;
    setThemeColorSeed(resolvedSeed);
  }, [pluginThemeReady, selectedThemeColor, themeColorSeed, setThemeColorSeed]);

  // 主题主色同步到 --mamep-brand-primary / --mamep-focus-ring：
  // 消除 index.css 的第二份硬编码品牌色副本——CSS 变量经 document root 内联覆盖
  // （内联样式优先于 :root / [data-mamep-theme] 规则）；CSS 保留默认值兜底。
  //插件色只提供单一明亮主色（种子），暗色下 antd 算法会派生出不同主色，
  // 这里取「当前模式派生后的真实主色」写入变量，与 antd 实际渲染保持一致
  // （getDesignToken 只读计算，不喂回 ConfigProvider，避免二次派生）。
  useEffect(() => {
    const seed = effectiveThemeConfig?.token?.colorPrimary;
    if (typeof seed !== "string" || seed.length === 0) return;
    const applied = deriveAppliedPrimary(seed, theme === "dark");
    document.documentElement.style.setProperty("--mamep-brand-primary", applied);
    document.documentElement.style.setProperty("--mamep-focus-ring", applied);
  }, [effectiveThemeConfig, theme]);

  // 活动表 Address Transform（表级 Address Adjust）→ 会话：
  // 切换表/修改当前表配置时同步（host 端会话经 session-set-address-transform RPC）。
  const activeSheetAddressTransform = useAppStore(
    (s) =>
      s.workspace.sheets.find((sh) => sh.sheetId === currentSheet?.sheetId)?.addressTransform ??
      null,
  );

  return { activeSheetAddressTransform };
}
