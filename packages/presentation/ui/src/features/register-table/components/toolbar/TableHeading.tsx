import { Suspense } from "react";
import { CheckOutlined, DownOutlined } from "@ant-design/icons";
import { Select } from "../body/DeferredSelect";
import type { useRegisterTable } from "../../hooks/useRegisterTable";

const SLAVE_ADDRESS_OPTIONS = Array.from({ length: 256 }, (_, value) => ({
  value,
  label: String(value),
  title: "",
}));

export function TableHeading({ model }: { model: ReturnType<typeof useRegisterTable> }) {
  const { tableTypeTitle, slaveAddressInputId, t, sheetId } = model.tableContributionsModel;
  const { activeProtocol, slaveAddress, setSheetSlaveAddress } = model.tableSettingsModel;
  const { addressOptionHeight } = model.tableControlsModel;
  const { selectedDevice } = model.actionMenuModel;
  const { selectedRowIds } = model.tableSelectionModel;
  const { rows, query, visibleRows } = model.tableSearchModel;
  return (
    <div className="table-heading">
      <strong title={tableTypeTitle}>{tableTypeTitle}</strong>
      <div className="table-heading__details">
        <span className="table-toolbar__slave">
          {selectedDevice && (
            <span
              className="table-toolbar__device"
              title={selectedDevice.name + selectedDevice.status}
            >
              <span>{selectedDevice.name}</span>
              {selectedDevice.status}
            </span>
          )}
          <label htmlFor={slaveAddressInputId} className="table-toolbar__slave-label">
            {activeProtocol === "tcp" ? t("table.unitIdLabel") : t("table.slaveAddressLabel")}
          </label>
          <Suspense
            fallback={<span className="table-toolbar__address-loading">{slaveAddress}</span>}
          >
            <Select<number>
              key={sheetId}
              id={slaveAddressInputId}
              size="small"
              variant="borderless"
              popupMatchSelectWidth
              classNames={{ popup: { root: "table-address-popup" } }}
              listItemHeight={addressOptionHeight}
              listHeight={addressOptionHeight * 6}
              styles={{ popup: { listItem: { height: addressOptionHeight } } }}
              optionRender={({ value, label }) => (
                <span className="table-address-option">
                  <span>{label}</span>
                  {value === slaveAddress && <CheckOutlined aria-hidden />}
                </span>
              )}
              suffixIcon={<DownOutlined aria-hidden />}
              aria-label={activeProtocol === "tcp" ? t("table.unitId") : t("table.slaveAddress")}
              showSearch={{ optionFilterProp: "label" }}
              options={SLAVE_ADDRESS_OPTIONS}
              value={slaveAddress}
              onChange={(value) => setSheetSlaveAddress(sheetId, value)}
              className="table-toolbar__address-select"
              title=""
            />
          </Suspense>
        </span>
        {selectedRowIds.length > 0 ? (
          <span className="table-toolbar__info">
            {t("table.rowsSelected", { count: selectedRowIds.length })}
          </span>
        ) : null}
        <span className="table-toolbar__info" role="status" data-row-count={rows.length}>
          {query
            ? t("table.searchCount", {
                matched: visibleRows.length,
                count: rows.length,
              })
            : t("table.rowCount", { count: rows.length })}
        </span>
      </div>
    </div>
  );
}
