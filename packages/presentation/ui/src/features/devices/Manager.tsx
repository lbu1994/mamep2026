import {
  ArrowLeftOutlined,
  CopyOutlined,
  DownloadOutlined,
} from "@ant-design/icons";
import { hasPlatformCapability } from "../../host/host-contracts";
import { useMemo, useState } from "react";
import { openDeviceSettings } from "./feedback";
import { useToolWindows } from "../plugin/tool-windows";
import { App, Tabs, Select, Button } from "antd";
import { buildDeviceIndex } from "@mamep2026/register-table";
import { type DeviceDescription } from "@mamep2026/domain";
import { useAppStore } from "../../state/app-store";
import { renderMarkdown } from "../help/documentation-markdown";
import { type Entry, useDevices, issue } from "./state";
import { PageControls, pageSize } from "./PageControls";
import { Overview } from "./Overview";

export default function Manager() {
  const entries = useDevices((s) => s.entries);
  const focus = useDevices((s) => s.focus);
  const error = useDevices((s) => s.error);
  const language = useAppStore((s) => s.workspace.preferences.language),
    zh = language === "zh-CN";
  const [filter, search] = useState("");
  const matches = entries.filter((e) =>
    [e.group, e.displayName, e.pluginId, e.deviceId]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  const selected = entries.find((e) => e.key === focus?.key);
  return (
    <div className="device-manager">
      <nav aria-label={zh ? "已安装设备" : "Installed devices"}>
        <h2>
          {zh ? "设备目录" : "Devices"} <small>{matches.length}</small>
        </h2>
        <input
          type="search"
          autoComplete="off"
          name="device-search"
          aria-label={zh ? "搜索设备" : "Find device"}
          value={filter}
          placeholder={zh ? "搜索设备" : "Find device"}
          onChange={(e) => search(e.target.value)}
        />
        {[...new Set(matches.map((e) => e.group))].map((group) => (
          <section key={group}>
            <h3>{group}</h3>
            {matches
              .filter((e) => e.group === group)
              .map((e) => (
                <button
                  title={e.displayName + " · " + e.pluginId}
                  key={e.key}
                  aria-pressed={e === selected}
                  onClick={() => useDevices.setState({ focus: { key: e.key } })}
                >
                  <span>{e.displayName}</span>
                  <small>{e.version}</small>
                </button>
              ))}
          </section>
        ))}
        {error && <p role="alert">{error}</p>}
        {!!entries.length && !matches.length && (
          <p role="status">{zh ? "没有匹配的设备" : "No matching devices"}</p>
        )}
        {!entries.length && (
          <Button onClick={openDeviceSettings}>
            {zh ? "安装设备描述文件" : "Install device description"}
          </Button>
        )}
      </nav>
      {selected ? (
        <Details
          entry={selected}
          key={JSON.stringify([
            selected.key,
            focus?.doc,
            focus?.register,
            selected.version,
          ])}
          lang={language}
          doc={focus?.doc}
          register={focus?.register}
        />
      ) : (
        <div className="device-empty">
          {matches.length
            ? zh
              ? "选择设备查看定义和文档"
              : "Select a device to see its registers and documentation."
            : zh
              ? "设备管理"
              : "Device Manager"}
        </div>
      )}
    </div>
  );
}
function Details({
  entry,
  lang,
  doc,
  register,
}: {
  register: string | undefined;
  entry: Entry;
  lang: string;
  doc: string | undefined;
}) {
  const d = useMemo(() => entry.load(), [entry]);
  const host = useAppStore((s) => s.host);
  const { message } = App.useApp();
  const [tab, go] = useState(
      doc ? "docs" : register ? "registers" : "overview",
    ),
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
        <button
          className="device-back"
          onClick={() => useDevices.setState({ focus: { key: "" } })}
        >
          <ArrowLeftOutlined aria-hidden />
          {zh ? "目录" : "Devices"}
        </button>
        <Button
          type="text"
          onClick={() => useToolWindows.getState().activate(null)}
        >
          {zh ? "返回表格" : "Back to table"}
        </Button>
        <h2>
          {entry.displayName} <small>{entry.version}</small>
        </h2>
        <button
          disabled={!saveSupported}
          onClick={() => void exportFile(false)}
        >
          <DownloadOutlined aria-hidden />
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
              <Overview
                device={d}
                types={entry.types}
                plugin={entry.pluginId}
              />
            ),
          },
          {
            key: "registers",
            label: zh ? "寄存器" : "Registers",
            children: (
              <Definitions
                target={register}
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
                <Select
                  aria-label={zh ? "文档" : "Document"}
                  value={documentId}
                  onChange={open}
                  options={docs.map((v) => ({ label: v.title, value: v.id }))}
                />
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
                  <CopyOutlined aria-hidden />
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
  target,
}: {
  target: string | undefined;
  device: DeviceDescription;
  lang: string;
  open: (id: string) => void;
}) {
  const initial = useMemo(
    () =>
      Object.entries(device.addressSpaces).find(([, v]) =>
        v.registers.some((r) => r.id === target),
      ),
    [target, device],
  );
  const [space, select] = useState(
    initial?.[0] ?? Object.keys(device.addressSpaces)[0] ?? "",
  );
  const [focused, focus] = useState(target);
  const [query, search] = useState(""),
    [page, set] = useState(0);
  const index = useMemo(() => {
    const info = device.addressSpaces[space];
    if (!info) return;
    return buildDeviceIndex(
      { ...device, addressSpaces: { [space]: info } },
      "",
      { type: info.tableTypes[0] ?? "", definitionMode: "value" },
      lang,
    );
  }, [space, device, lang]);
  const items = useMemo(
    () =>
      focused
        ? (index?.items.filter((i) => i.register.id === focused) ?? [])
        : (index?.search(query) ?? []),
    [index, query, focused],
  );
  const zh = lang === "zh-CN";
  return (
    <>
      <header className="device-filter">
        <Select
          aria-label={zh ? "地址空间" : "Address space"}
          value={space}
          onChange={(value) => {
            select(value);
            focus(undefined);
            set(0);
            search("");
          }}
          options={Object.keys(device.addressSpaces).map((value) => ({
            value,
            label: value,
          }))}
        />
        <input
          type="search"
          name="definition-search"
          aria-label={zh ? "寄存器或分类" : "Register or category"}
          autoComplete="off"
          value={query}
          placeholder={
            lang === "zh-CN" ? "寄存器或分类" : "Register or category"
          }
          onChange={(e) => {
            focus(undefined);
            search(e.target.value);
            set(0);
          }}
        />
        {focused && (
          <Button onClick={() => focus(undefined)}>
            {zh ? "显示全部" : "Show all"}
          </Button>
        )}
        <PageControls page={page} count={items.length} set={set} zh={zh} />
      </header>
      {!items.length && (
        <p className="device-empty" role="status">
          {zh ? "没有匹配的寄存器" : "No matching registers"}
        </p>
      )}
      {items.slice(page * pageSize, (page + 1) * pageSize).map((i) => (
        <details
          key={space + "/" + i.register.id}
          className="device-definition"
          open={focused === i.register.id || undefined}
        >
          <summary>
            <code>
              {i.address}
              {i.count > 1 && " × " + i.count}
            </code>
            <strong>{i.name}</strong>
            <small>
              {i.dataType} {i.register.unit}
            </small>
          </summary>
          {i.description && <p>{i.description}</p>}
          {i.register.documentationId && (
            <button onClick={() => open(i.register.documentationId ?? "")}>
              {i.register.documentationId}
            </button>
          )}
          <RegisterJson value={i.register} zh={zh} />
        </details>
      ))}
    </>
  );
}
function RegisterJson({ value, zh }: { value: object; zh: boolean }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded
          ? zh
            ? "收起 JSON"
            : "Hide JSON"
          : zh
            ? "查看寄存器 JSON"
            : "Register JSON"}
      </button>
      {expanded && <pre>{JSON.stringify(value, null, 2)}</pre>}
    </>
  );
}
