import { hasPlatformCapability } from "../../host/host-contracts";
import { useMemo, useState } from "react";
import { App, Tabs } from "antd";
import { buildDeviceIndex } from "@mamep2026/register-table";
import { type DeviceDescription } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { renderMarkdown } from "../help/documentation-markdown";
import { type Entry, useDevices, issue } from "./state";
import { Overview } from "./Overview";

export default function Manager() {
  const { entries, focus, error } = useDevices();
  const language = useAppStore((s) => s.workspace.preferences.language),
    zh = language === "zh-CN";
  const [filter, search] = useState("");
  const selected = entries.find((e) => e.key === focus?.key);
  const matches = entries.filter((e) =>
    [e.group, e.displayName, e.pluginId, e.deviceId]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  return (
    <div className="device-manager">
      <nav>
        <input
          value={filter}
          placeholder={zh ? "搜索设备" : "Find device"}
          onChange={(e) => search(e.target.value)}
        />
        {[...new Set(matches.map((e) => e.group))].map((group) => (
          <section key={group}>
            <h4>{group}</h4>
            {matches
              .filter((e) => e.group === group)
              .map((e) => (
                <button
                  style={{ width: "100%" }}
                  key={e.key}
                  aria-pressed={e === selected}
                  onClick={() => useDevices.setState({ focus: { key: e.key } })}
                >
                  {e.displayName} · {e.version}
                </button>
              ))}
          </section>
        ))}
        {error && <p role="alert">{error}</p>}
        {!entries.length &&
          (zh
            ? "请在设置 → 插件中安装设备 JSON"
            : "Install device JSON in Settings → Plugins")}
      </nav>
      {selected && (
        <Details
          entry={selected}
          key={JSON.stringify([selected.key, focus?.doc, selected.version])}
          lang={language}
          doc={focus?.doc}
        />
      )}
    </div>
  );
}
function Details({
  entry,
  lang,
  doc,
}: {
  entry: Entry;
  lang: string;
  doc: string | undefined;
}) {
  const d = useMemo(() => entry.load(), [entry]);
  const host = useAppStore((s) => s.host);
  const { message } = App.useApp();
  const [tab, go] = useState(doc ? "docs" : "overview"),
    [documentId, open] = useState(doc ?? d.documentation?.[0]?.id);
  const zh = lang === "zh-CN";
  const docs = d.documentation ?? [];
  const saveSupported =
    host && host.capabilities.workspaceExport !== "unsupported";
  const canCopy = host && hasPlatformCapability(host.capabilities, "clipboard");
  async function exportFile(copy: boolean) {
    if (!host) return;
    try {
      const result = copy
        ? await host.copyTextToClipboard(entry.source)
        : await host.saveTextFile({
            suggestedName: d.id + ".device.json",
            content: entry.source,
            mimeType: "application/json",
          });
      if (!result.ok)
        throw Error(result.error.technicalMessage ?? result.error.code);
      if (copy) void message.success(zh ? "已复制" : "Copied");
    } catch (e) {
      void message.error(issue(e));
    }
  }
  return (
    <article>
      <header>
        <button onClick={() => useDevices.setState({ focus: { key: "" } })}>
          ← {zh ? "目录" : "Devices"}
        </button>
        <strong>
          {entry.displayName} · {entry.version}
        </strong>
        <button
          disabled={!saveSupported}
          onClick={() => void exportFile(false)}
        >
          {zh ? "导出 JSON" : "Export JSON"}
        </button>
      </header>
      {!saveSupported && (
        <p>
          {zh
            ? "此平台无法保存 JSON，可在 JSON 页签查看原文。"
            : "Saving is unavailable. View the original in JSON."}
        </p>
      )}
      <Tabs
        activeKey={tab}
        onChange={go}
        items={[
          {
            key: "overview",
            label: zh ? "概览" : "Overview",
            children: (
              <>
                <p>{entry.pluginId}</p>
                <Overview device={d} types={entry.types} />
              </>
            ),
          },
          {
            key: "registers",
            label: zh ? "寄存器" : "Registers",
            children: (
              <Definitions
                device={d}
                lang={lang}
                open={(id) => {
                  open(id);
                  go("docs");
                }}
              />
            ),
          },
          {
            key: "docs",
            label: zh ? "文档" : "Documentation",
            children: docs.length ? (
              <>
                <select
                  aria-label="Document"
                  value={documentId}
                  onChange={(e) => open(e.target.value)}
                >
                  {docs.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
                {renderMarkdown(
                  docs.find((v) => v.id === documentId)?.markdown ?? "",
                )}
              </>
            ) : zh ? (
              "暂无文档"
            ) : (
              "No documentation"
            ),
          },
          {
            key: "json",
            label: "JSON",
            children: (
              <>
                <button
                  disabled={!canCopy}
                  onClick={() => void exportFile(true)}
                >
                  {zh ? "复制" : "Copy"}
                </button>
                <pre>{entry.source}</pre>
              </>
            ),
          },
        ]}
      />
    </article>
  );
}
function Definitions({
  device,
  lang,
  open,
}: {
  device: DeviceDescription;
  lang: string;
  open: (id: string) => void;
}) {
  const [space, select] = useState(Object.keys(device.addressSpaces)[0] ?? "");
  const [query, search] = useState(""),
    [page, set] = useState(0);
  const index = useMemo(() => {
    const info = device.addressSpaces[space];
    if (!info) return;
    return buildDeviceIndex(
      { ...device, addressSpaces: { [space]: info } },
      "",
      { type: info.tableTypes[0] ?? "" },
      lang,
    );
  }, [space, device, lang]);
  const items = index?.search(query) ?? [];
  return (
    <>
      <header>
        <select
          aria-label="Address space"
          value={space}
          onChange={(e) => {
            select(e.target.value);
            set(0);
          }}
        >
          {Object.keys(device.addressSpaces).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input
          value={query}
          placeholder={
            lang === "zh-CN" ? "寄存器或分类" : "Register or category"
          }
          onChange={(e) => {
            search(e.target.value);
            set(0);
          }}
        />
        <button disabled={!page} onClick={() => set(page - 1)}>
          ←
        </button>
        {page + 1}/{Math.max(1, Math.ceil(items.length / 50))}
        <button
          disabled={items.length <= (page + 1) * 50}
          onClick={() => set(page + 1)}
        >
          →
        </button>
      </header>
      {items.slice(page * 50, page * 50 + 50).map((i) => (
        <details key={i.register.id}>
          <summary>
            {i.address} × {i.count} {i.name} {i.dataType} {i.register.unit}
          </summary>
          <p>{i.description}</p>
          {i.register.documentationId && (
            <button onClick={() => open(i.register.documentationId ?? "")}>
              {i.register.documentationId}
            </button>
          )}
          <pre>{JSON.stringify(i.register, null, 2)}</pre>
        </details>
      ))}
    </>
  );
}
