import {
  deviceText,
  isBuiltinDataType,
  type DeviceDescription,
} from "@mamep2026/domain";
import { categoryNames } from "@mamep2026/register-table";
import { useAppStore } from "../../state/app-store";
export function Overview({
  device: d,
  types,
  plugin,
}: {
  device: DeviceDescription;
  types: string[];
  plugin?: string;
}) {
  const resolver = useAppStore((s) => s.dataTypeResolver);
  const lang = useAppStore((s) => s.workspace.preferences.language);
  const zh = lang === "zh-CN";
  const missing = new Set(
    Object.values(d.addressSpaces).flatMap((s) =>
      s.registers.flatMap((r) =>
        r.dataType &&
        r.dataType.includes(":") &&
        !isBuiltinDataType(r.dataType) &&
        !resolver.isKnown(r.dataType)
          ? [r.dataType]
          : [],
      ),
    ),
  );
  const fields = [
    [zh ? "来源插件" : "Plugin", plugin],
    [zh ? "发布者" : "Publisher", d.publisher],
    [zh ? "设备 ID" : "Device ID", d.id],
    [zh ? "厂商" : "Vendor", d.vendor],
    [zh ? "型号" : "Model", d.model],
    [zh ? "默认语言" : "Language", d.defaultLanguage],
    [zh ? "字节序" : "Byte order", d.byteOrder],
    [zh ? "字序" : "Word order", d.wordOrder],
  ];
  const description = deviceText(d.description, lang, d.defaultLanguage);
  const spaces = Object.entries(d.addressSpaces);
  return (
    <section className="device-overview">
      {!plugin && (
        <strong>
          {deviceText(d.name, lang, d.defaultLanguage)} · {d.version}
        </strong>
      )}
      {description && <p>{description}</p>}
      <dl>
        {fields.map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      <h3>{zh ? "地址空间" : "Address spaces"}</h3>
      {spaces.map(([name, s]) => (
        <div className="device-space" key={name}>
          <code>{name}</code>
          <span>
            {s.tableTypes
              .map((t) =>
                types.includes(t)
                  ? t
                  : t + (zh ? " (暂停映射)" : " (unavailable)"),
              )
              .join(", ")}
          </span>
          <strong>
            {s.registers.length} {zh ? "个寄存器" : "registers"}
          </strong>
        </div>
      ))}
      <p className="device-counts">
        <span>
          {zh ? "分类" : "Categories"}{" "}
          <b>{categoryNames(d.categories ?? []).size}</b>
        </span>
        <span>
          {zh ? "枚举表" : "Enums"} <b>{Object.keys(d.enums ?? {}).length}</b>
        </span>
        <span>
          {zh ? "文档" : "Documents"} <b>{d.documentation?.length ?? 0}</b>
        </span>
      </p>
      {!!missing.size && (
        <p>
          {zh
            ? "缺少数据类型，允许时使用 HEX，否则暂停读写"
            : "Missing types. Use HEX where allowed, otherwise suspend I/O"}
          {[...missing].join(", ")}
        </p>
      )}
    </section>
  );
}
