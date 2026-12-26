import { useEffect } from "react";
import { declaresScalarType } from "@mamep2026/domain";
import {
  formatFloatWords,
  isFloatType,
  isUnixTimestampType,
  formatTimestampWords,
} from "@mamep2026/data-conversion";
import { ok } from "@mamep2026/domain";
import { closeTopOverlay } from "../../shared/overlay/overlay-close";
import { useAppStore } from "../../state/app-store";
import { hasPlatformCapability } from "../../host/host-contracts";
import type { useToolPages } from "./useToolPages";
import type { useWorkspaceSelection } from "./useWorkspaceSelection";
import type { useShellLayout } from "./useShellLayout";
import type { useShellEffects } from "./useShellEffects";

export function useHostEffects(
  toolPagesModel: ReturnType<typeof useToolPages>,
  shellEffectsModel: ReturnType<typeof useShellEffects>,
  workspaceSelectionModel: ReturnType<typeof useWorkspaceSelection>,
  shellLayoutModel: ReturnType<typeof useShellLayout>,
) {
  const { host } = toolPagesModel;
  const { activeSheetAddressTransform } = shellEffectsModel;
  const { connectionState } = workspaceSelectionModel;
  const { appendTraceSample } = shellLayoutModel;
  useEffect(() => {
    if (host === null || host === undefined) return;
    host.setAddressTransform(activeSheetAddressTransform);
  }, [host, activeSheetAddressTransform, connectionState]);

  // 屏幕常亮（KeepAwake）：只要存在持续轮询或追踪就保持屏幕不休眠。
  // 先经能力矩阵门控，再调用生命周期桥；值变化时才调用（幂等）。
  const hasContinuousWork = useAppStore(
    (s) =>
      s.traceWindowOrder.length > 0 ||
      s.workspace.sheets.some((sheet) => sheet.traceProfiles?.some((p) => p.open)) ||
      s.workspace.sheets.some((sheet) => sheet.rows.some((row) => row.pollingEnabled)),
  );
  useEffect(() => {
    if (host === null || !hasPlatformCapability(host.capabilities, "keepAwake")) {
      return;
    }
    host.setKeepScreenOn?.(hasContinuousWork);
  }, [host, hasContinuousWork]);

  // 硬件返回键（Android）：先关最上层覆盖层（移动端抽屉等，经 overlay-close 栈），
  // 无覆盖层时不消费 → 宿主兜底最小化应用（不退出进程）。
  useEffect(() => {
    if (host === null || !hasPlatformCapability(host.capabilities, "hardwareBack")) {
      return;
    }
    const unsubscribe = host.onHardwareBack?.(() => closeTopOverlay()) ?? null;
    return () => {
      unsubscribe?.();
    };
  }, [host]);

  // Trace 采样 -> store。
  useEffect(() => {
    if (host === null || host === undefined) return;
    return host.subscribeTraceSample((sample) => {
      if ("blocks" in sample) return;
      const state = useAppStore.getState();
      const sheet = state.workspace.sheets.find((sh) =>
        sh.rows.some((row) => row.rowId === sample.key),
      );
      const row = sheet?.rows.find((r) => r.rowId === sample.key);
      if (row === undefined) return;
      if (isUnixTimestampType(row.dataType) && sample.rawValues?.length !== row.registerCount)
        return;
      const scalar = declaresScalarType(sheet?.addressLayout, row.dataType);
      const compositeText = scalar
        ? ok(
            state.dataTypeResolver.formatUnits(
              sample.rawValues ?? [sample.rawValue],
              row.dataType,
              sample.address,
            ),
          )
        : isUnixTimestampType(row.dataType)
          ? formatTimestampWords(sample.rawValues ?? [])
          : isFloatType(row.dataType)
            ? formatFloatWords(sample.rawValues ?? [], row.dataType)
            : null;
      if (compositeText !== null && !compositeText.ok) return;
      appendTraceSample(row.rowId, {
        ...sample,
        no: sample.sequence,
        ...(scalar && { scalar }),
        value: compositeText?.value ?? state.dataTypeResolver.format(sample.rawValue, row.dataType),
        rawValue: sample.rawValue,
        dataType: row.dataType,
      });
    });
  }, [host, appendTraceSample]);
}
