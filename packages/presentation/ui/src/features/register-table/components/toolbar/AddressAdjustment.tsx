import { lazy, Suspense } from "react";
import Checkbox from "antd/es/checkbox";
import Input from "antd/es/input";
import { DeferredSelect } from "../body/DeferredSelect";
import type { useRegisterTable } from "../../hooks/useRegisterTable";

const AddressAdjustModal = lazy(() => import("antd/es/modal"));

const TransformNumberInput = lazy(() => import("antd/es/input-number"));

export function AddressAdjustment({ model }: { model: ReturnType<typeof useRegisterTable> }) {
  const { hasAddressAdjust } = model.editMenuModel;
  const { adjustOpen, setAdjustOpen, tableMenuTriggerRef } = model.tableControlsModel;
  const { t, sheetId } = model.tableContributionsModel;
  const { sheetAddressTransform, availableTransforms, setSheetAddressTransform } =
    model.tableSettingsModel;
  return (
    <>
      {hasAddressAdjust && (
        <Suspense fallback={null}>
          <AddressAdjustModal
            open={adjustOpen}
            destroyOnHidden
            title={t("table.addressAdjust")}
            footer={null}
            width={360}
            onCancel={() => setAdjustOpen(false)}
            focusable={{ focusTriggerAfterClose: false }}
            afterClose={() => tableMenuTriggerRef.current?.focus()}
          >
            <div className="table-toolbar__adjust">
              {sheetAddressTransform?.enabled &&
                !availableTransforms.some(
                  ({ payload }) => payload.id === sheetAddressTransform.transformId,
                ) && (
                  <span role="alert">
                    {t("errors.addressTransformInvalid")} ({sheetAddressTransform.transformId})
                  </span>
                )}
              <DeferredSelect
                aria-label={t("table.addressAdjust")}
                style={{ minWidth: 140 }}
                value={sheetAddressTransform?.enabled ? sheetAddressTransform.transformId : ""}
                options={[
                  {
                    value: "",
                    label: t("table.addressAdjustOff"),
                    title: "",
                  },
                  ...availableTransforms.map(({ payload }) => ({
                    value: payload.id,
                    label: payload.titleKey ? t(payload.titleKey) : payload.id,
                  })),
                ]}
                onChange={(id) => {
                  const transform = availableTransforms.find(
                    ({ payload }) => payload.id === id,
                  )?.payload;
                  setSheetAddressTransform(
                    sheetId,
                    transform === undefined
                      ? null
                      : {
                          transformId: transform.id,
                          enabled: true,
                          ...(transform.defaultConfig?.parameters
                            ? {
                                parameters: {
                                  ...transform.defaultConfig.parameters,
                                },
                              }
                            : {}),
                        },
                  );
                }}
              />
              {sheetAddressTransform?.enabled
                ? Object.entries(sheetAddressTransform.parameters ?? {}).map(([name, value]) => (
                    <label key={name}>
                      {name}
                      {typeof value === "boolean" ? (
                        <Checkbox
                          aria-label={name}
                          checked={value}
                          onChange={(event) => {
                            setSheetAddressTransform(sheetId, {
                              ...sheetAddressTransform,
                              parameters: {
                                ...sheetAddressTransform.parameters,
                                [name]: event.target.checked,
                              },
                            });
                          }}
                        />
                      ) : typeof value === "number" ? (
                        <Suspense fallback={<span aria-hidden="true" />}>
                          <TransformNumberInput
                            aria-label={name}
                            value={value}
                            style={{ width: 96 }}
                            onChange={(next) => {
                              if (typeof next !== "number" || !Number.isFinite(next)) return;
                              setSheetAddressTransform(sheetId, {
                                ...sheetAddressTransform,
                                parameters: {
                                  ...sheetAddressTransform.parameters,
                                  [name]: next,
                                },
                              });
                            }}
                          />
                        </Suspense>
                      ) : (
                        <Input
                          aria-label={name}
                          value={value}
                          style={{ width: 96 }}
                          onChange={(event) => {
                            setSheetAddressTransform(sheetId, {
                              ...sheetAddressTransform,
                              parameters: {
                                ...sheetAddressTransform.parameters,
                                [name]: event.target.value,
                              },
                            });
                          }}
                        />
                      )}
                    </label>
                  ))
                : null}
            </div>
          </AddressAdjustModal>
        </Suspense>
      )}
    </>
  );
}
