/** 折叠时底部面板仅保留标签栏的高度（px）。 */
export const COLLAPSED_BOTTOM_PANEL_HEIGHT = 40;

export const OVERLAY_FOCUS_CONFIG = { focusable: { focusTriggerAfterClose: true } };

/**
 * 侧栏下拉菜单对齐：角位对齐默认只翻转（adjustY），弹层比触发点上下空间都高时
 * 不会位移，会直接越出窗口底部，末尾条目无法点击。补 shiftY 让浮层整体回到可视区。
 */
export const SIDEBAR_MENU_ALIGN = {
  overflow: { adjustX: true, adjustY: true, shiftY: true },
} as const;

/** Sheet 名重命名入口来源：页签头（tab）或侧边栏（sidebar），决定编辑态落在哪一处。 */
export type RenameSource = "tab" | "sidebar";
