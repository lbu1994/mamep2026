import type { MenuProps } from "antd/es/menu";
import {
  CheckOutlined,
  ColumnWidthOutlined,
  RedoOutlined,
  ControlOutlined,
  NumberOutlined,
  CheckCircleOutlined,
  UndoOutlined,
  ImportOutlined,
  ExportOutlined,
} from "@ant-design/icons";
import { tableShortcut } from "../../../shared/keyboard/shortcuts";
import { CommandLabel } from "../components/toolbar/CommandLabel";
import {
  WRITE_VERIFY_OPTIONS,
  writeVerifyOptionLabel,
  writeVerifyOptionMs,
} from "../shared/write-verify";
import type { useTableContributions } from "./useTableContributions";
import type { useTableSearch } from "./useTableSearch";
import type { useTableControls } from "./useTableControls";
import type { useTableSelection } from "./useTableSelection";
import type { useTableSettings } from "./useTableSettings";
import type { useColumnFit } from "../columns/useColumnFit";

export function useEditMenu(
  tableSettingsModel: ReturnType<typeof useTableSettings>,
  tableContributionsModel: ReturnType<typeof useTableContributions>,
  tableSelectionModel: ReturnType<typeof useTableSelection>,
  columnFitModel: ReturnType<typeof useColumnFit>,
  tableSearchModel: ReturnType<typeof useTableSearch>,
  tableControlsModel: ReturnType<typeof useTableControls>,
) {
  const {
    availableTransforms,
    sheetAddressTransform,
    registerRadix,
    writeVerifyValue,
    setSheetWriteVerify,
  } = tableSettingsModel;
  const { t, sheetId } = tableContributionsModel;
  const { canUndo, undo, canRedo, redo } = tableSelectionModel;
  const { fitColumns } = columnFitModel;
  const { addressLayout } = tableSearchModel;
  const { setSheetRegisterRadix, setAdjustOpen } = tableControlsModel;
  const hasAddressAdjust = availableTransforms.length > 0 || sheetAddressTransform?.enabled;
  const editItems: NonNullable<MenuProps["items"]> = [
    {
      key: "undo",
      label: <CommandLabel text={t("table.undo")} detail="Ctrl+Z" />,
      icon: <UndoOutlined />,
      disabled: !canUndo,
      onClick: undo,
    },
    {
      key: "redo",
      label: <CommandLabel text={t("table.redo")} detail="Ctrl+Y" />,
      icon: <RedoOutlined />,
      disabled: !canRedo,
      onClick: redo,
    },
    {
      key: "import",
      label: t("table.importTable"),
      icon: <ImportOutlined />,
      onClick: () => {
        if (tableContributionsModel.host?.capabilities.workspaceImport === "upload") {
          tableControlsModel.csvInput.current?.click();
        } else {
          tableControlsModel.setCsvAction("import");
        }
      },
    },
    {
      key: "export",
      label: t("table.exportTable"),
      icon: <ExportOutlined />,
      onClick: () => tableControlsModel.setCsvAction("export"),
    },
    {
      key: "restoreColumns",
      label: (
        <CommandLabel
          text={t("table.restoreColumnLayout")}
          detail={tableShortcut("restoreColumnLayout").comboLabel}
        />
      ),
      icon: <ColumnWidthOutlined />,
      onClick: fitColumns,
    },
  ];
  const settingsItems: NonNullable<MenuProps["items"]> = [
    ...(addressLayout?.scalarTypes
      ? []
      : [
          {
            key: "address",
            icon: <NumberOutlined />,
            popupClassName: "register-command-submenu",
            label: (
              <CommandLabel
                text={t("table.settingsAddress")}
                detail={t(registerRadix === "hex" ? "table.radixHex" : "table.radixDec")}
              />
            ),
            children: (["dec", "hex"] as const).map((radix) => ({
              key: radix,
              label: t(radix === "dec" ? "table.radixDec" : "table.radixHex"),
              role: "menuitemradio" as const,
              "aria-checked": registerRadix === radix,
              icon: (
                <CheckOutlined
                  style={{
                    visibility: registerRadix === radix ? "visible" : "hidden",
                  }}
                />
              ),
              onClick: () => {
                if (radix !== registerRadix) setSheetRegisterRadix(sheetId, radix);
              },
            })),
          },
        ]),
    {
      key: "verify",
      icon: <CheckCircleOutlined />,
      popupClassName: "register-command-submenu",
      label: (
        <CommandLabel
          text={t("table.writeVerify")}
          detail={t(writeVerifyOptionLabel(writeVerifyValue), {
            ms: writeVerifyOptionMs(writeVerifyValue),
          })}
        />
      ),
      children: WRITE_VERIFY_OPTIONS.map(({ value, settings }) => ({
        key: `verify-${value}`,
        label: t(writeVerifyOptionLabel(value), {
          ms: writeVerifyOptionMs(value),
        }),
        role: "menuitemradio",
        "aria-checked": writeVerifyValue === value,
        icon: (
          <CheckOutlined
            style={{
              visibility: writeVerifyValue === value ? "visible" : "hidden",
            }}
          />
        ),
        onClick: () => {
          if (value !== writeVerifyValue) setSheetWriteVerify(sheetId, settings);
        },
      })),
    },
    ...(hasAddressAdjust
      ? [
          {
            key: "adjust",
            icon: <ControlOutlined />,
            label: t("table.addressAdjust"),
            onClick: () => setAdjustOpen(true),
          },
        ]
      : []),
  ];

  return { hasAddressAdjust, editItems, settingsItems };
}
