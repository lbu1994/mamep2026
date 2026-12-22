import {rowFormatContext} from "@mamep2026/register-table";
import { rowDataTypeError } from "@mamep2026/register-table";
import { useAppStore } from "../../../state/app-store";
import { ReadAllResultMessage } from "../components/ReadAllResultMessage";
import { requestRouteForSheet, sheetRouteError } from "../../../host/request-route";
import { isCommunicationAvailable } from "../../../host/communication-gate";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";

export function useReadAll(
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableControlsModel: ReturnType<typeof useTableControls>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
) {
  const { host, sheetId, message } = tableContributionsModel;
  const { readAllSeqRef, setReadAllRunning, readAllHandleRef } = tableControlsModel;
  const { appendMessage } = tableSearchModel;
  const handleReadAll = async (): Promise<void> => {
    if (
      host === null ||
      host === undefined ||
      !isCommunicationAvailable(useAppStore.getState().connectionState)
    ) {
      return;
    }
    const sheet = useAppStore
      .getState()
      .workspace.sheets.find((candidate) => candidate.sheetId === sheetId);
    if (sheet === undefined || sheetRouteError(host, sheet)) return;
    const seq = ++readAllSeqRef.current;
    setReadAllRunning(true);
    const handle = host.readAllRows(
      sheet.rows.map((row) => ({
        key: row.rowId,
        ...rowFormatContext(row),
        sheetId,
        address:
          rowDataTypeError(
            sheet.type,
            row,
            useAppStore.getState().dataTypeResolver,
            sheet.addressLayout,
          ) !== null
            ? null
            : (row.addressValue?.value ?? null),
        // 多寄存器范围行：一次 FC03 批量读取全部连续寄存器。
        ...(row.registerCount > 1 ? { quantity: row.registerCount } : {}),
      })),
      requestRouteForSheet(host, sheet),
    );
    readAllHandleRef.current = handle;
    const result = await handle.promise;
    if (result.ok) {
      appendMessage({
        timestamp: Date.now(),
        level: "info",
        messageKey: "table.batchSummary",
        params: {
          success: result.value.successCount,
          failure: result.value.failureCount,
          skipped: result.value.skippedCount,
          cancelled: result.value.cancelledCount,
        },
        detail: null,
      });
      // 全局提示：富内容展示批次统计（成功/失败/跳过/取消 + 耗时），
      // 与底部面板消息并存；content 为 ReactNode，AntApp 上下文内渲染（i18n 可用）。
      message.open({
        content: <ReadAllResultMessage summary={result.value} />,
        duration: 5,
      });
    } else {
      // 批次整体失败（如未连接）：给出明确提示；逐行失败经轮询结果通道标记状态点。
      appendMessage({
        timestamp: Date.now(),
        level: "error",
        messageKey: "messages.readAllFailed",
        params: { detail: result.error.code },
        detail: result.error.code,
      });
    }
    // 竞态守卫：仅最新一次读取负责收尾（取消后重新读取时，过期 promise 不干预新状态）。
    if (seq === readAllSeqRef.current) {
      setReadAllRunning(false);
      readAllHandleRef.current = null;
    }
  };

  /** 取消运行中的全表读取：立即退出运行态，宿主导致 promise 落定后不再改状态。 */
  const handleCancelReadAll = (): void => {
    readAllHandleRef.current?.cancel();
    readAllSeqRef.current += 1;
    readAllHandleRef.current = null;
    setReadAllRunning(false);
  };

  return { handleCancelReadAll, handleReadAll };
}
