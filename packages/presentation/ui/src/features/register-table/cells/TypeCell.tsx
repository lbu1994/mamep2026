import { memo, useContext } from "react";
import { DownOutlined } from "@ant-design/icons";
import type { DataType, RegisterRow, RowId, SheetType } from "@mamep2026/domain";
import { coreTableTypeMeta } from "@mamep2026/domain";
import { isUnixTimestampType } from "@mamep2026/data-conversion";
import { rowDataTypeError } from "@mamep2026/register-table";
import {
  combineRadixScale,
  dataTypeLabelKey,
  RADIX_LABEL_KEYS,
  RADIX_OPTIONS,
  registerTypeCaption,
} from "../editing/type-split";
import { useAppStore } from "../../../state/app-store";
import type { RowFailure } from "../rows/row-result";
import { usePluginContributions } from "../../plugin/use-contributions";
import type { DataTypeContribution, TableTypeContribution } from "../../plugin/plugin-registries";
import { RegisterTypePicker } from "../components/RegisterTypePicker";
import { MobileNativeSelectContext, useTableTranslation } from "../shared/table-context";
import { useDeferredCellPlaceholder } from "../shared/deferred-render";
import { DeferredCellPlaceholder } from "./DeferredCellPlaceholder";
import { CellTooltip } from "./PollingCell";

type RegisterRowLayout = NonNullable<TableTypeContribution["addressLayout"]>;

interface TypeCellProps {
  layout?: RegisterRowLayout | undefined;
  addressDraft: string;
  addressValue: RegisterRow["addressValue"];
  registers: RegisterRow["registers"];
  sheetType: SheetType;
  registerCount: number;
  rowId: RowId;
  dataType: DataType;
}

export const TypeCell = memo(function TypeCell(props: TypeCellProps) {
  const { t } = useTableTranslation();
  // Row memoization must not retain an error after validation clears it.
  const errorKey = useAppStore((s) => {
    return rowDataTypeError(props.sheetType, props, s.dataTypeResolver, props.layout)
      ?.userMessageKey;
  });
  const error = errorKey === undefined ? undefined : { messageKey: errorKey, detail: null };
  const useNativeSelect = useContext(MobileNativeSelectContext);
  const placeholder = useDeferredCellPlaceholder();
  const labelKey = dataTypeLabelKey(props.dataType);
  const label =
    props.layout?.scalarTypes?.find((o) => o.type === props.dataType)?.label ??
    (labelKey === null ? String(props.dataType) : t(labelKey));
  return placeholder && !useNativeSelect && !coreTableTypeMeta(props.sheetType)?.bitValue ? (
    <DeferredCellPlaceholder
      className={`register-table__virtual-placeholder--select${
        error === undefined ? "" : " register-table__virtual-placeholder--error"
      }`}
    >
      <span className="register-table__virtual-placeholder-select-value">
        {registerTypeCaption(label, props.dataType)}
        {props.layout?.scalarTypes && error ? ` · ${t("errors.rowRepairRequired")}` : ""}
      </span>
      <span className="register-table__virtual-placeholder-select-arrow">
        <DownOutlined />
      </span>
    </DeferredCellPlaceholder>
  ) : (
    <TypeControl {...props} error={error} />
  );
});

function TypeControl({
  layout,
  sheetType,
  registerCount,
  rowId,
  dataType,
  error,
}: TypeCellProps & { error: RowFailure | undefined }): React.ReactNode {
  const { t, i18n } = useTableTranslation();
  const setRowDataType = useAppStore((s) => s.setRowDataType);
  const host = useAppStore((s) => s.host);
  // 插件数据类型：贡献点声明（id/titleKey）+ 已注册运行时（resolver.list）。
  // 注意：订阅 resolver 对象本身（稳定引用），list() 在渲染时调用避免 selector 返回新数组触发无限重渲染。
  const dataTypeResolver = useAppStore((s) => s.dataTypeResolver);
  const dataTypeContributions = usePluginContributions<DataTypeContribution>(host, "dataTypes");
  const registeredTypes = dataTypeResolver.list();
  const pluginDataTypeOptions = dataTypeContributions
    .filter((c) => registeredTypes.includes(c.payload.id))
    .map((c) => ({
      value: c.payload.id,
      label: i18n.exists(c.payload.titleKey) ? t(c.payload.titleKey) : c.payload.id,
    }));
  const errorTip =
    error !== undefined
      ? i18n.exists(error.messageKey)
        ? t(error.messageKey)
        : error.messageKey
      : undefined;
  return (
    <CellTooltip
      title={errorTip ?? (isUnixTimestampType(dataType) ? t("table.unixTimestampHint") : undefined)}
      placement="topLeft"
    >
      <RegisterTypePicker
        dataType={dataType}
        label={t("table.type")}
        scaleLabel={t("table.scale")}
        invalid={error !== undefined}
        repairLabel={
          layout?.scalarTypes && error
            ? `${layout.scalarTypes.find((o) => o.type === dataType)?.label ?? dataType} · ${t("errors.rowRepairRequired")}`
            : undefined
        }
        onChange={(nextType) => setRowDataType(rowId, nextType)}
        options={
          layout?.scalarTypes?.map((o) => ({ value: o.type, label: o.label })) ?? [
            ...RADIX_OPTIONS.filter(
              (r) => coreTableTypeMeta(sheetType) === null || r !== "bool",
            ).map((r) => {
              const type = combineRadixScale(r, "1", registerCount);
              const disabled =
                type === null || !dataTypeResolver.isValidRegisterCount(type, registerCount);
              const counts = r === "float" ? [2, 4] : dataTypeResolver.registerCounts(type ?? r);
              return {
                value: r,
                dataType: type ?? r,
                label: t(RADIX_LABEL_KEYS[r]),
                disabled,
                title: disabled
                  ? t("table.typeRegisterCounts", {
                      counts: Array.isArray(counts) ? counts.join(", ") : counts,
                    })
                  : "",
              };
            }),
            ...pluginDataTypeOptions.map((o) => ({
              ...o,
              disabled: registerCount !== 1,
              title: registerCount !== 1 ? t("table.typeRegisterCounts", { counts: "1" }) : "",
            })),
          ]
        }
      />
    </CellTooltip>
  );
}
