import { PERMISSION_LABEL_KEYS, type PermissionId } from "@mamep2026/plugin-api/host";

/** 权限 → i18n 标签键映射：共享自 plugin-api，未登记权限回退显示原始字符串。 */
export function permissionLabel(t: (key: string) => string, permission: PermissionId): string {
  const labelKey = PERMISSION_LABEL_KEYS[permission];
  return labelKey !== undefined ? t(labelKey) : permission;
}
