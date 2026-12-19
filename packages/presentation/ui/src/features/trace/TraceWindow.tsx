import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Button from "antd/es/button";
import Card from "antd/es/card";
import Flex from "antd/es/flex";
import Input from "antd/es/input";
import Select from "antd/es/select";
import Slider from "antd/es/slider";
import Space from "antd/es/space";
import Table from "antd/es/table";
import Tooltip from "antd/es/tooltip";
import Typography from "antd/es/typography";
import {
  CloseOutlined,
  DownloadOutlined,
  PauseOutlined,
  PlayCircleOutlined,
} from "@ant-design/icons";
import { useShallow } from "zustand/react/shallow";
import type { ColumnsType } from "antd/es/table";
import type { RegisterRow, RowId } from "@mamep2026/domain";
import { useAppStore, type BufferSizeOption } from "../../state/app-store";
import { computeTraceAverage } from "./trace-statistics";
import { dataTypeLabelKey } from "../register-table/editing/type-split";
import { traceSpeedToInterval } from "./trace-speed";
import { isCommunicationAvailable } from "../../host/communication-gate";

const TRACE_WINDOW_WIDTH = 360;
const TRACE_WINDOW_TOP = 80;
// 为表格行菜单和拖拽入口保留右边距。
const TRACE_WINDOW_RIGHT_MARGIN = 76;
const DRAG_MIN_MOVE_PX = 3;

interface TraceWindowProps {
  rowId: RowId;
  windowIndex?: number;
}

export function TraceWindow({ rowId, windowIndex = 0 }: TraceWindowProps): React.ReactNode {
  const { t } = useTranslation();
  const host = useAppStore((s) => s.host);
  const communicationAvailable = useAppStore((s) =>
    isCommunicationAvailable(s.connectionState),
  );
  const fieldId = useId();
  const playReasonId = useId();
  const row = useAppStore((s) =>
    s.workspace.sheets.flatMap((sh) => sh.rows).find((r) => r.rowId === rowId),
  );
  const sheetRoute = useAppStore(
    useShallow((s) => {
      const sheet = s.workspace.sheets.find((candidate) =>
        candidate.rows.some((candidateRow) => candidateRow.rowId === rowId),
      );
      return sheet === undefined
        ? null
        : {
            type: sheet.type,
            slaveAddress: sheet.slaveAddress,
            addressTransform: sheet.addressTransform,
          };
    }),
  );
  const windowModel = useAppStore((s) => s.traceWindows[rowId]);
  const focusRequest = useAppStore((s) =>
    s.traceFocusRequest?.rowId === rowId ? s.traceFocusRequest : null,
  );
  const windowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusRequest === null) return;
    // Wait for the menu to close and restore its focus before focusing Trace.
    const frame = requestAnimationFrame(() => windowRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);
  const closeTraceWindow = useAppStore((s) => s.closeTraceWindow);
  const clearTrace = useAppStore((s) => s.clearTrace);
  const bindTrace = useAppStore((s) => s.bindTrace);
  const setTracePlaying = useAppStore((s) => s.setTracePlaying);
  const setTraceBufferSize = useAppStore((s) => s.setTraceBufferSize);
  const setTraceSpeed = useAppStore((s) => s.setTraceSpeed);
  const setTraceAverage = useAppStore((s) => s.setTraceAverage);
  const updateRow = useAppStore((s) => s.updateRow);

  useEffect(() => {
    if (
      windowModel?.playing &&
      communicationAvailable &&
      row?.addressValue !== null &&
      row?.addressValue !== undefined &&
      host !== null &&
      sheetRoute !== null
    ) {
      const binding = bindTrace(rowId);
      if (binding !== null)
        host.traceStart(
          rowId,
          binding.address,
          traceSpeedToInterval(windowModel.speed),
          binding.quantity,
          binding.route,
          { sheetId: binding.sheetId, rowId, generation: binding.generation },
        );
    } else {
      host?.traceStop(rowId);
    }
    return () => host?.traceStop(rowId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    windowModel?.playing,
    windowModel?.speed,
    windowModel?.restartVersion,
    host,
    rowId,
    row?.dataType,
    communicationAvailable,
    row?.addressValue?.value,
    row?.registerCount,
    sheetRoute?.type,
    sheetRoute?.slaveAddress,
    sheetRoute?.addressTransform,
  ]);

  // 初次打开时错开标题栏，切换活动窗口时保留拖动后的位置。
  const [position, setPosition] = useState(() => ({
    x: Math.max(
      0,
      window.innerWidth - TRACE_WINDOW_WIDTH - TRACE_WINDOW_RIGHT_MARGIN - (windowIndex % 5) * 24,
    ),
    y: TRACE_WINDOW_TOP + (windowIndex % 5) * 24,
  }));
  const [dragging, setDragging] = useState(false);
  const dragState = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  // 拖动期间禁用文本选择，避免选中窗口内文本。
  useEffect(() => {
    if (!dragging) return;
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.userSelect = prevSelect;
    };
  }, [dragging]);

  const onTitlePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ): void => {
    if (event.button !== 0) return;
    dragState.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
    };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onTitlePointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ): void => {
    const drag = dragState.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) < DRAG_MIN_MOVE_PX && Math.abs(dy) < DRAG_MIN_MOVE_PX) {
      return;
    }
    setPosition({ x: drag.originX + dx, y: drag.originY + dy });
  };

  const endTitleDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (dragState.current?.pointerId !== event.pointerId) return;
    dragState.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  if (windowModel === undefined || row === undefined) return null;

  const samples = windowModel.buffer.snapshot();

  const bufferOptions: Array<{ value: BufferSizeOption; label: string }> = [
    { value: "continue", label: t("trace.bufferContinue") },
    ...(["100", "500", "1000", "1500", "2000", "3000"] as const).map((v) => ({
      value: v,
      label: v,
    })),
  ];

  const stopAndAverage = (): void => {
    setTracePlaying(rowId, false);
    const average = computeTraceAverage(samples, useAppStore.getState().dataTypeResolver);
    if (average === null) {
      setTraceAverage(rowId, null, null);
      return;
    }
    setTraceAverage(rowId, String(Math.round(average.value * 10000) / 10000), {
      sampleCount: average.sampleCount,
      firstNo: average.firstNo,
      lastNo: average.lastNo,
    });
  };

  const saveTrace = (): void => {
    const payload = {
      title: t("trace.title"),
      name: row.name,
      address: row.addressDraft,
      type: row.dataType,
      samples,
      average: windowModel.average,
      averageStats: windowModel.averageStats,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `trace-${row.rowId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const columns: ColumnsType<{ no: number; value: string }> = [
    { title: t("trace.no"), dataIndex: "no", width: 70, align: "center" },
    { title: t("trace.data"), dataIndex: "value", align: "center" },
  ];

  const typeKey = dataTypeLabelKey(row.dataType);
  const displayType = typeKey === null ? row.dataType : t(typeKey);
  const title = [t("trace.windowTitle"), row.name || row.addressDraft].filter(Boolean).join(" · ");
  const status = windowModel.playing ? "trace.sampling" : windowModel.started ? "trace.inactive" : "trace.ready";

  return (
    <Card
      ref={windowRef}
      tabIndex={-1}
      role="dialog"
      aria-label={title}
      data-trace-row-id={rowId}
      size="small"
      className="trace-window"
      style={{
        position: "fixed",
        left: `clamp(8px, ${position.x}px, max(8px, calc(100vw - ${TRACE_WINDOW_WIDTH + 8}px)))`,
        top: `clamp(8px, ${position.y}px, max(8px, calc(100dvh - 160px)))`,
        width: `min(${TRACE_WINDOW_WIDTH}px, calc(100vw - 16px))`,
        maxHeight: `calc(100dvh - clamp(8px, ${position.y}px, max(8px, 100dvh - 160px)) - 8px)`,
        overflow: "auto",
        zIndex: 1000,
      }}
      title={
        <div
          className="trace-window__title"
          style={{ userSelect: "none", cursor: "move" }}
          onPointerDown={onTitlePointerDown}
          onPointerMove={onTitlePointerMove}
          onPointerUp={endTitleDrag}
          onPointerCancel={endTitleDrag}
        >
          <span className="trace-window__title-text" title={title}>{title}</span>
          <span className="trace-window__state" role="status">
            <span aria-hidden="true" className={windowModel.playing
              ? "trace-window__status-dot trace-window__status-dot--live"
              : "trace-window__status-dot"} />
            {t(status)}
          </span>
        </div>
      }
      extra={
        <Tooltip title={t("trace.close")}>
          <Button
            size="small"
            type="text"
            aria-label={t("trace.close")}
            icon={<CloseOutlined />}
            onClick={() => closeTraceWindow(rowId)}
          />
        </Tooltip>
      }
    >
      <Flex vertical gap={12}>
        {/* 寄存器信息 */}
        <div className="trace-window__group trace-window__group--fields">
          <Flex vertical gap={6}>
            <Flex align="center" gap={6}>
              <label className="trace-window__label" htmlFor={`${fieldId}-name`}>
                {t("trace.name")}
              </label>
              <Input
                size="small"
                style={{ flex: 1, minWidth: 0 }}
                id={`${fieldId}-name`}
                value={row.name}
                onChange={(e) =>
                  updateRow(row.rowId, (current: RegisterRow) => ({
                    ...current,
                    name: e.target.value,
                    updatedAt: Date.now(),
                  }))
                }
              />
            </Flex>
            <Flex align="center" gap={6}>
              <label className="trace-window__label" htmlFor={`${fieldId}-address`}>
                {t("trace.address")}
              </label>
              <Input
                size="small"
                variant="borderless"
                className="trace-window__mono trace-window__reading"
                style={{ flex: 1, minWidth: 0 }}
                id={`${fieldId}-address`}
                value={row.addressDraft}
                readOnly
              />
              <label className="trace-window__label" htmlFor={`${fieldId}-type`}>
                {t("trace.type")}
              </label>
              <Input
                size="small"
                variant="borderless"
                className="trace-window__mono trace-window__reading"
                style={{ flex: 1, minWidth: 0 }}
                id={`${fieldId}-type`}
                title={displayType}
                value={displayType}
                readOnly
              />
            </Flex>
          </Flex>
        </div>

        {/* 采样控制 */}
        <div className="trace-window__group">
          <Flex vertical gap={6}>
            <Flex align="center" gap={8} wrap>
              <Space size={6} wrap>
                <Tooltip
                  title={
                    communicationAvailable
                      ? undefined
                      : t("table.connectBeforeCommunication")
                  }
                >
                  <span>
                    <Button
                      size="small"
                      type={
                        windowModel.playing || !communicationAvailable
                          ? "default"
                          : "primary"
                      }
                      icon={<PlayCircleOutlined />}
                      aria-label={t(
                        windowModel.started ? "trace.resume" : "trace.play",
                      )}
                      disabled={!communicationAvailable || windowModel.playing}
                      aria-describedby={
                        communicationAvailable ? undefined : playReasonId
                      }
                      onClick={() => setTracePlaying(rowId, true)}
                    >
                      {t(windowModel.started ? "trace.resume" : "trace.play")}
                    </Button>
                  </span>
                </Tooltip>
                {!communicationAvailable ? (
                  <span id={playReasonId} className="register-table__sr-only">
                    {t("table.connectBeforeCommunication")}
                  </span>
                ) : null}
                <Button
                  size="small"
                  icon={<PauseOutlined aria-hidden="true" />}
                  disabled={!windowModel.playing}
                  onClick={() => setTracePlaying(rowId, false)}
                >
                  {t("trace.pause")}
                </Button>
                <Button size="small" onClick={() => clearTrace(rowId)}>
                  {t("trace.clear")}
                </Button>
                <Button
                  size="small"
                  onClick={stopAndAverage}
                >
                  {t("trace.stop")}
                </Button>
              </Space>
              <span className="trace-window__btn-spacer" />
              <Button
                size="small"
                icon={<DownloadOutlined />}
                onClick={saveTrace}
              >
                {t("trace.save")}
              </Button>
            </Flex>
            <Flex align="center" gap={6}>
              <Typography.Text id={`${fieldId}-bufferSize`} className="trace-window__label">
                {t("trace.bufferSize")}
              </Typography.Text>
              <Select
                size="small"
                style={{ width: 110 }}
                aria-labelledby={`${fieldId}-bufferSize`}
                value={windowModel.bufferSize}
                onChange={(v: BufferSizeOption) => setTraceBufferSize(rowId, v)}
                options={bufferOptions}
              />
            </Flex>
            <Flex className="trace-window__speed" align="center" gap={8} style={{ width: "100%" }}>
              <Typography.Text id={`${fieldId}-speed`} className="trace-window__label">
                {t("trace.speed")}
              </Typography.Text>
              <Typography.Text className="trace-window__label">
                {t("trace.quick")}
              </Typography.Text>
              <Slider
                ariaLabelledByForHandle={`${fieldId}-speed`}
                style={{ flex: 1, minWidth: 0 }}
                min={0}
                max={100}
                value={windowModel.speed}
                onChange={(v) => setTraceSpeed(rowId, v)}
              />
              <Typography.Text className="trace-window__label">
                {t("trace.slow")}
              </Typography.Text>
            </Flex>
          </Flex>
        </div>

        {/* 采样数据列表 */}
        <div className="trace-window__group">
          <Table
            size="small"
            rowKey="no"
            columns={columns}
            dataSource={samples}
            pagination={false}
            scroll={{ y: 200 }}
          />
        </div>

        {/* 统计读数 */}
        <div className="trace-window__average-box">
          <Typography.Text className="trace-window__label">
            {t("trace.average")}
          </Typography.Text>
          <Input
            size="small"
            variant="borderless"
            className="trace-window__average"
            aria-label={t("trace.average")}
            value={windowModel.average ?? ""}
            readOnly
          />
          {windowModel.averageStats !== null && (
            <Typography.Text className="trace-window__average-range">
              {t("trace.averageRange", {
                count: windowModel.averageStats.sampleCount,
                first: windowModel.averageStats.firstNo,
                last: windowModel.averageStats.lastNo,
              })}
            </Typography.Text>
          )}
        </div>
      </Flex>
    </Card>
  );
}
