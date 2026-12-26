import Button from "antd/es/button";
import Dropdown from "antd/es/dropdown";
import Input from "antd/es/input";
import {
  DownOutlined,
  LoadingOutlined,
  SearchOutlined,
  TableOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import { TraceButton } from "../../../trace/studio/TraceButton";
import { TableHeading } from "./TableHeading";
import type { useRegisterTable } from "../../hooks/useRegisterTable";

export function RegisterTableToolbar({ model }: { model: ReturnType<typeof useRegisterTable> }) {
  const { directActions, tableMenuItems, commMenuItems } = model.actionMenuModel;
  const { t, communicationAvailable, communicationReasonId } = model.tableContributionsModel;
  const { searchText, changeSearch } = model.tableSearchModel;
  const {
    setTouchMenu,
    setKeyboardMenu,
    openMenu,
    setOpenMenu,
    menuInteraction,
    changeCommandMenu,
    commandMenuProps,
    tableMenuTriggerRef,
    readAllRunning,
  } = model.tableControlsModel;
  return (
    <header className="table-toolbar">
      <div
        className="register-table__summary"
        data-direct-actions={directActions.length > 0 || undefined}
      >
        <TableHeading model={model} />
        <Input
          className="register-table__search"
          role="searchbox"
          aria-label={t("table.searchRegisters")}
          placeholder={t("table.searchRegisters")}
          prefix={<SearchOutlined aria-hidden />}
          value={searchText}
          allowClear
          onChange={(event) => changeSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && searchText && !event.nativeEvent.isComposing) {
              event.stopPropagation();
              changeSearch("");
            }
          }}
        />
        <div
          className="table-toolbar__group"
          onPointerOverCapture={(event) => {
            setTouchMenu(event.pointerType === "touch");
            setKeyboardMenu(false);
          }}
          onClickCapture={(event) => setKeyboardMenu(event.detail === 0)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !openMenu) return;
            event.stopPropagation();
            // 二级菜单由 Menu 自身收起并把焦点送回父菜单项。
            if (
              event.target instanceof Element &&
              event.target.closest(".register-command-submenu")
            )
              return;
            event.currentTarget
              .querySelector<HTMLButtonElement>('button[aria-expanded="true"]')
              ?.focus();
            setOpenMenu(null);
          }}
        >
          <TraceButton sheetId={model.tableContributionsModel.sheetId} />
          {directActions.map(({ item }) => (
            <Button
              key={item.key}
              data-testid={item["data-testid"]}
              disabled={item.disabled}
              title={item.title}
              aria-description={item["aria-description"]}
              onClick={item.onClick}
            >
              {item.label}
            </Button>
          ))}
          <Dropdown
            {...menuInteraction}
            placement="bottomRight"
            destroyOnHidden
            open={openMenu === "table"}
            onOpenChange={(open) => changeCommandMenu("table", open)}
            classNames={{ root: "register-command-menu" }}
            menu={{
              ...commandMenuProps,
              items: tableMenuItems,
              "aria-label": t("table.tableMenu"),
            }}
          >
            <Button
              ref={tableMenuTriggerRef}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") changeCommandMenu("table", true);
              }}
              icon={<TableOutlined aria-hidden />}
              className="table-menu-trigger"
              aria-haspopup="menu"
              aria-expanded={openMenu === "table"}
            >
              <span>{t("table.tableMenu")}</span>
              <DownOutlined aria-hidden />
            </Button>
          </Dropdown>
          <Dropdown
            {...menuInteraction}
            placement="bottomRight"
            destroyOnHidden
            open={openMenu === "communication"}
            onOpenChange={(open) => changeCommandMenu("communication", open)}
            classNames={{ root: "register-command-menu" }}
            menu={{
              ...commandMenuProps,
              items: commMenuItems,
              "aria-label": t("table.commMenu"),
            }}
          >
            <Button
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") changeCommandMenu("communication", true);
              }}
              icon={
                readAllRunning ? <LoadingOutlined spin aria-hidden /> : <SwapOutlined aria-hidden />
              }
              className="table-menu-trigger table-menu-trigger--comm"
              aria-haspopup="menu"
              aria-expanded={openMenu === "communication"}
            >
              <span>{t("table.commMenu")}</span>
              <DownOutlined aria-hidden />
            </Button>
          </Dropdown>
        </div>
        {!communicationAvailable && (
          <span id={communicationReasonId} className="register-table__sr-only">
            {t("table.connectBeforeCommunication")}
          </span>
        )}
      </div>
    </header>
  );
}
