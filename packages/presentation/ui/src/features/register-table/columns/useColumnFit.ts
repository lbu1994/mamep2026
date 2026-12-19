import { useEffect, useMemo } from "react";
import type { RegisterRow } from "@mamep2026/domain";
import { dataTypeLabelKey, registerTypeCaption } from "../editing/type-split";
import type { DataTypeContribution } from "../../plugin/plugin-registries";
import { fitRegisterColumns } from "./fit-register-columns";
import type { useTableContributions } from "../hooks/useTableContributions";
import type { useTableSearch } from "../hooks/useTableSearch";
import type { useTableControls } from "../hooks/useTableControls";
import type { useTableSettings } from "../hooks/useTableSettings";
import type { useIdentityColumns } from "./useIdentityColumns";
import type { useAddressColumns } from "./useAddressColumns";
import type { useDataColumns } from "./useDataColumns";
import type { useCommentColumns } from "./useCommentColumns";

export function useColumnFit(
  identityColumnsModel: ReturnType<typeof useIdentityColumns>,
  addressColumnsModel: ReturnType<typeof useAddressColumns>,
  dataColumnsModel: ReturnType<typeof useDataColumns>,
  commentColumnsModel: ReturnType<typeof useCommentColumns>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableControlsModel: ReturnType<typeof useTableControls>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
  tableSettingsModel: ReturnType<typeof useTableSettings>,
) {
  const { identityColumns } = identityColumnsModel;
  const { addressColumns } = addressColumnsModel;
  const { dataColumns } = dataColumnsModel;
  const { commentColumns } = commentColumnsModel;
  const { pluginTable, host, t, i18n, addressAliasHandlers, sheetId } = tableContributionsModel;
  const { flexRef, pendingFitRef, setColWidths, colWidthsRef, setSheetColumnWidths } =
    tableControlsModel;
  const { tableReady, visibleRows, searchResult, searchExpandedKeys, expandedKeys, addressLayout } =
    tableSearchModel;
  const { registerRadix } = tableSettingsModel;
  const baseColumns = useMemo(
    () =>
      [...identityColumns, ...addressColumns, ...dataColumns, ...commentColumns].filter(
        (column) => !pluginTable?.hiddenColumns?.some((key) => key === column.key),
      ),
    [identityColumns, addressColumns, dataColumns, commentColumns, pluginTable?.hiddenColumns],
  );
  function fitColumns(): void {
    const root = flexRef.current;
    if (!root) return;
    if (!tableReady || root.querySelector("th[data-column-key]") === null) {
      pendingFitRef.current = true;
      return;
    }
    const typeContributions =
      host?.pluginRegistry?.getContributions<DataTypeContribution>("dataTypes") ?? [];
    const widths = fitRegisterColumns({
      columns: baseColumns.map((column) => ({
        key: String(column.key),
        title:
          typeof column.title === "string"
            ? column.title
            : t(registerRadix === "hex" ? "table.addressHex" : "table.addressDec"),
      })),
      rows: visibleRows,
      expanded: new Set(
        searchResult ? (searchExpandedKeys ?? searchResult.expandedKeys) : expandedKeys,
      ),
      root,
      radix: registerRadix,
      t,
      typeCaption: (type) => {
        const scalar = addressLayout?.scalarTypes?.find((option) => option.type === type);
        if (scalar) return scalar.label;
        const key =
          dataTypeLabelKey(type) ??
          typeContributions.find(({ payload }) => payload.id === type)?.payload.titleKey;
        return registerTypeCaption(key && i18n.exists(key) ? t(key) : type, type);
      },
      ...(addressAliasHandlers !== null
        ? {
            addressAliasText: (row: RegisterRow) => {
              if (row.registerCount !== 1 || row.addressValue === null) return "";
              const formatted = addressAliasHandlers.format(row.addressValue.value, {
                bits: addressLayout?.bits ?? 16,
              });
              return formatted.ok ? formatted.value : "";
            },
          }
        : {}),
    });
    setColWidths(widths);
    colWidthsRef.current = widths;
    setSheetColumnWidths(sheetId, widths);
  }
  // 表体在首帧后才挂载（deferBody），此间表头还不存在、无法测量。此时只记下请求，
  // 等表体挂载后的下一次渲染再执行，避免把各列写成最小宽度。
  useEffect(() => {
    if (!tableReady || !pendingFitRef.current) return;
    pendingFitRef.current = false;
    fitColumns();
  });

  return { baseColumns, fitColumns };
}
