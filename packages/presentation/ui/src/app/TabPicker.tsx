import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Dropdown from "antd/es/dropdown";
import { CheckOutlined, SearchOutlined } from "@ant-design/icons";
import { SidebarGlyph } from "../assets/SidebarGlyph";

interface TabEntry {
  key: string;
  name: string;
  detail: string;
  icon?: ReactNode;
}

interface PickerProps {
  activeKey: string;
  activate: (key: string) => void;
  close: (key: string) => void;
  entries: () => TabEntry[];
}

export function TabPicker({ activeKey, activate, entries, close }: PickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  function choose(action: (key: string) => void, key: string) {
    // 只剩一个标签时切换按钮会卸载，保留导航容器，在标签更新后归还焦点。
    const tabs = button.current?.parentElement;
    action(key);
    setOpen(false);
    requestAnimationFrame(() => {
      tabs?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    });
  }
  return (
    <Dropdown
      open={open}
      onOpenChange={setOpen}
      trigger={["click"]}
      placement="bottomRight"
      align={{ overflow: { shiftX: true, adjustY: true } }}
      destroyOnHidden
      popupRender={() => (
        <TabSearch
          activeKey={activeKey}
          entries={entries()}
          activate={(key) => choose(activate, key)}
          close={(key) => choose(close, key)}
          dismiss={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    >
      <button
        ref={button}
        type="button"
        className="sheet-tab__picker"
        aria-label={t("mobile.switchTab")}
        title={t("mobile.switchTab")}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <SidebarGlyph name="right" />
      </button>
    </Dropdown>
  );
}

function TabSearch({
  activeKey, activate, entries, close, dismiss,
}: Omit<PickerProps, "entries"> & { entries: TabEntry[]; dismiss: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const results = entries.filter(({ name, detail }) =>
    (name + " " + detail).toLowerCase().includes(needle),
  );
  return (
    <section
      className="tab-search mamep-menu"
      role="dialog"
      aria-label={t("mobile.switchTab")}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        const { key, currentTarget, target } = event;
        if (key === "Escape") dismiss();
        else if (key === "Enter" && target instanceof HTMLInputElement && results[0]) activate(results[0].key);
        else if (key === "ArrowDown" || key === "ArrowUp") {
          const nodes = Array.from(currentTarget.querySelectorAll<HTMLElement>("input, button[aria-current]"));
          const index = nodes.findIndex((node) => node === target);
          nodes[(index + (key === "ArrowDown" ? 1 : nodes.length - 1)) % nodes.length]?.focus();
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <label>
        <SearchOutlined aria-hidden />
        <input
          autoFocus
          aria-label={t("topbar.findTab")}
          placeholder={t("topbar.findTab")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="tab-search__results">
        {!results.length && <p role="status">{t("topbar.noTabsFound")}</p>}
        {results.map(({ key, name, detail, icon }) => (
          <div className="tab-search__row" key={key}>
            <button className="mamep-menu-item" type="button" aria-current={key === activeKey} onClick={() => activate(key)}>
              {icon}
              <span className="sheet-tab__label">
                <span className="sheet-tab__stem">{name}</span>
                <small>{detail}</small>
              </span>
              {key === activeKey && <CheckOutlined aria-hidden />}
            </button>
            <button
              type="button"
              className="tab-search__close mamep-menu-item"
              aria-label={`${t("table.closeSheet")} ${name}`}
              onClick={() => close(key)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
