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
}: {
  device: DeviceDescription;
  types: string[];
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
  return (
    <section>
      <strong>
        {deviceText(d.name, lang, d.defaultLanguage)} · {d.version}
      </strong>
      <p>
        {[
          d.publisher,
          d.id,
          d.vendor,
          d.model,
          d.defaultLanguage,
          d.byteOrder,
          d.wordOrder,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p>{deviceText(d.description, lang, d.defaultLanguage)}</p>
      {Object.entries(d.addressSpaces).map(([name, s]) => (
        <p key={name}>
          {name} · {s.registers.length} {zh ? "个寄存器" : "registers"} ·{" "}
          {s.tableTypes
            .map((t) =>
              types.includes(t)
                ? t
                : t + (zh ? " (暂停映射)" : " (unavailable)"),
            )
            .join(", ")}
        </p>
      ))}
      <p>
        {zh ? "分类 / 枚举表 / 文档" : "Categories / Enums / Documents"}
        {categoryNames(d.categories ?? []).size} /{" "}
        {Object.keys(d.enums ?? {}).length} / {d.documentation?.length ?? 0}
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
