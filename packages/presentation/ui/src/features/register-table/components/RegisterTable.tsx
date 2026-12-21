import { lazy, memo, Suspense, useMemo } from "react";
import { useTranslation } from "react-i18next";
import Flex from "antd/es/flex";
import Typography from "antd/es/typography";
import { useAfterFirstPaint } from "../../../app/after-first-paint";
import { AddressAdjustment } from "./toolbar/AddressAdjustment";
import { MobileNativeSelectContext, TableTranslationContext } from "../shared/table-context";
import { DeferredCellRenderProvider } from "./body/DeferredCellRenderProvider";
import type { RegisterTableProps } from "../shared/table-layout";
import { RegisterTableToolbar } from "./toolbar/RegisterTableToolbar";
import { TableBody } from "./body/TableBody";
import { useRegisterTable } from "../hooks/useRegisterTable";

const CsvDialog = lazy(() => import("../csv/CsvDialog"));

const RegisterTableContent = memo(function RegisterTableContent(
  props: RegisterTableProps,
): React.ReactNode {
  const model = useRegisterTable(props);
  const { isMobileLayout, rowHeight, flexRef } = model.tableControlsModel;
  const { tableReady } = model.tableSearchModel;
  const { tableBodyHeight } = model.tableHeightModel;
  return (
    <MobileNativeSelectContext.Provider value={isMobileLayout}>
      <Flex
        vertical
        style={
          {
            height: "100%",
            "--register-row-height": rowHeight + "px",
          } as React.CSSProperties
        }
        ref={flexRef}
        data-startup-hydrated={tableReady && tableBodyHeight > 0}
      >
        <RegisterTableToolbar model={model} />
        <input
          hidden
          type="file"
          accept=".csv,text/csv"
          ref={model.tableControlsModel.csvInput}
          data-testid="register-csv-file"
          onChange={({ currentTarget }) => {
            const file = currentTarget.files?.[0];
            currentTarget.value = "";
            if (file) model.tableControlsModel.setCsvAction(file);
          }}
        />
        {model.tableControlsModel.csvAction && (
          <Suspense fallback={null}>
            <CsvDialog
              key={props.sheetId}
              action={model.tableControlsModel.csvAction}
              table={model.tableContributionsModel}
              setAction={model.tableControlsModel.setCsvAction}
            />
          </Suspense>
        )}
        <AddressAdjustment model={model} />
        <TableBody model={model} />
      </Flex>
    </MobileNativeSelectContext.Provider>
  );
});

/**
 * 启动外壳与重表体之间的最后一道调度边界：生产启动先提交轻量占位，再让包含大量
 * selector、DnD 和 antd Table 的内部组件在独立 transition 中挂载。
 * 测试与嵌入式场景不设置 `deferBody` 时保持同步渲染。
 */
export const RegisterTable = memo(function RegisterTable(props: RegisterTableProps) {
  const { t, i18n } = useTranslation();
  const translation = useMemo(() => ({ t, i18n }), [t, i18n]);
  const staged = useAfterFirstPaint(props.deferBody === true);
  if (props.deferBody === true && !staged) {
    return (
      <div className="register-table-startup" role="status" aria-label={t("app.loading")}>
        <Typography.Text type="secondary">{t("app.loading")}</Typography.Text>
      </div>
    );
  }
  return (
    <TableTranslationContext.Provider value={translation}>
      <DeferredCellRenderProvider deferStartup={props.deferBody === true}>
        <RegisterTableContent {...props} />
      </DeferredCellRenderProvider>
    </TableTranslationContext.Provider>
  );
});
