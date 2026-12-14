/** 声明数组是插件 SDK、安装包校验、宿主和界面共享的契约。 */
import {
  isCoreSheetType,
  isBuiltinDataType,
  pluginNamePattern,
} from "@mamep2026/domain";
import { z } from "zod";
import { toolsContributionSchema } from "./tools";
import type { ContributionPointId } from "./contributions";

/** 插件自带翻译的显示名（方案 A）：`en-US` 必填 / `zh-CN` 可选。
 * 缺失语言由消费方回退英文，再回退应用 i18n 的 `titleKey`（消费方解析见 ui 的 plugin-title）。 */
const LOCALIZED_TITLE_SCHEMA = z
  .object({
    "en-US": z.string().min(1),
    "zh-CN": z.string().min(1).optional(),
  })
  .strict();

/** panels：面板贡献（消费方 = 底部面板渲染，payload 为声明式描述）。
 * 可选 `title` 为插件自带翻译；缺失则回退 `titleKey`。
 * 当前消费方渲染标题 + 占位内容，交互组件由插件 runtime 提供。 */
export const PANELS_CONTRIBUTION_SCHEMA = z
  .array(
    z
      .object({
        id: z.string().regex(pluginNamePattern),
        titleKey: z.string().min(1),
        title: LOCALIZED_TITLE_SCHEMA.optional(),
      })
      .strict(),
  )
  .max(128)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Duplicate panel ID",
  );

const command = z
  .object({
    id: z.string().regex(pluginNamePattern),
    titleKey: z.string().min(1),
    operation: z.enum(["read", "write"]),
  })
  .strict();

const target = z
  .string()
  .refine(
    (id) =>
      isCoreSheetType(id) ||
      (id.split(":").length === 2 &&
        id.split(":").every((part) => pluginNamePattern.test(part))),
  );
export const COMMAND_CONTRIBUTION_SCHEMA = z
  .array(
    z.discriminatedUnion("scope", [
      command.extend({ scope: z.literal("device") }),
      command.extend({
        scope: z.literal("table"),
        targetTableTypes: z
          .array(target)
          .min(1)
          .max(128)
          .refine((ids) => new Set(ids).size === ids.length),
      }),
    ]),
  )
  .max(128)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Duplicate command ID",
  );

export const MENU_CONTRIBUTION_SCHEMA = z
  .array(
    z
      .object({
        command: z.string().regex(pluginNamePattern),
        location: z.enum(["table.toolbar", "table.communication-menu"]),
        icon: z.string().optional(),
      })
      .strict(),
  )
  .max(256)
  .refine(
    (items) =>
      new Set(items.map((item) => item.location + ":" + item.command)).size ===
      items.length,
    "Duplicate menu item",
  );
export type PluginCommand = z.infer<typeof COMMAND_CONTRIBUTION_SCHEMA>[number];
export type PluginMenu = z.infer<typeof MENU_CONTRIBUTION_SCHEMA>[number];

/** tableTypes[].hiddenColumns 允许隐藏的核心列 key（与 UI 列 key 对齐）。 */
const TABLE_COLUMN_IDS = [
  "no",
  "name",
  "addressAlias",
  "address",
  "wp",
  "read",
  "data",
  "write",
  "type",
  "comment",
] as const;

/** tableTypes：寄存器表类型（payload 为声明式描述）。 */
export const TABLE_TYPE_CONTRIBUTION_SCHEMA = z
  .object({
    id: z.string().regex(pluginNamePattern),
    protocolId: z.string().regex(pluginNamePattern),
    titleKey: z.string().min(1),
    /** 地址别名列：可选的另一种地址表示/编辑方式；format/parse 由 activate 注册。 */
    addressAlias: z
      .object({
        id: z.string().regex(pluginNamePattern),
        titleKey: z.string().min(1),
        /** 覆盖核心地址列标题（例如“编号”）；省略时保留核心“地址”文案。 */
        addressTitleKey: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    addressLayout: z
      .object({
        bits: z.union([z.literal(16), z.literal(32)]),
        stride: z.union([z.literal(1), z.literal(2)]),
        containingUnit: z.boolean().optional(),
        padShortHex: z.boolean().optional(),
        /** 新行默认数据类型（scalarTypes 首项优先）；必须是内置或已注册类型。 */
        defaultDataType: z
          .string()
          .refine((id) => isBuiltinDataType(id) || pluginNamePattern.test(id))
          .optional(),
        scalarTypes: z
          .array(
            z
              .object({
                type: z.string().regex(pluginNamePattern),
                label: z.string().min(1).max(64),
              })
              .strict(),
          )
          .min(1)
          .max(18)
          .refine(
            (options) =>
              new Set(options.map((o) => o.type)).size === options.length,
          )
          .optional(),
      })
      .strict()
      .refine(
        (layout) => !layout.padShortHex || !!layout.scalarTypes,
        "Short hex input requires a scalar table",
      )
      .optional(),
    /** 只影响渲染：隐藏指定的核心列，不改变数据语义或持久化。 */
    hiddenColumns: z
      .array(z.enum(TABLE_COLUMN_IDS))
      .max(TABLE_COLUMN_IDS.length)
      .refine(
        (keys) => new Set(keys).size === keys.length,
        "Duplicate column ids",
      )
      .optional(),
    hiddenTypeOptions: z.array(z.string().min(1).max(200)).max(128).optional(),
    /** 类型菜单允许出现的具体数据类型 ID；存在时只显示列出的类型。 */
    allowedTypeOptions: z
      .array(z.string().min(1).max(200))
      .min(1)
      .max(64)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Duplicate type options",
      )
      .optional(),
    /** 该表对应协议不支持写入：宿主隐藏写入入口；codec 仍须自行拒绝写入。 */
    writeDisabled: z.boolean().optional(),
  })
  .strict();

/** protocols：协议扩展（payload 为声明式描述）。 */
export const PROTOCOL_EXTENSION_CONTRIBUTION_SCHEMA = z
  .object({
    framing: z.enum(["modbus-pdu", "custom-frame"]),
    protocolId: z.string().regex(pluginNamePattern),
    titleKey: z.string().min(1),
  })
  .strict();

/** addressTransforms：表级地址变换（payload 为声明式描述，apply/validate 由 activate 注册进 AddressTransformRegistry）。 */
export const ADDRESS_TRANSFORM_CONTRIBUTION_SCHEMA = z
  .object({
    id: z.string().regex(pluginNamePattern),
    protocol: z.string().regex(pluginNamePattern),
    titleKey: z.string().optional(),
    /** 默认启用状态（表级配置缺省时采用；核心内置默认 OFF）。 */
    defaultConfig: z
      .object({
        enabled: z.boolean(),
        parameters: z
          .record(
            z.string(),
            z.union([z.string(), z.number().finite(), z.boolean()]),
          )
          .optional(),
      })
      .optional(),
  })
  .strict();

/** theme 色板预设：单条可选主题色（支持一个或多个；
 *  方案 A：插件可经 title 字段自带翻译，缺失语言由消费方回退英文；
 * 只要求提供**单一明亮模式主色**，暗色/hover/active 由 antd 色彩算法自动派生）。 */
export const THEME_COLOR_PRESET_SCHEMA = z
  .object({
    id: z.string().regex(pluginNamePattern),
    titleKey: z.string().min(1),
    /** 插件自带标题翻译（en-US 必填 / zh-CN 可选）；缺失语言时消费方回退英文。 */
    title: LOCALIZED_TITLE_SCHEMA.optional(),
    /** 单一明亮模式主色（种子）。链接色默认跟随主色；暗色主色/hover/active 由 antd 算法自动派生。 */
    colorPrimary: z.string().min(1),
  })
  .strict();

function collection<T extends z.ZodType>(
  schema: T,
  key: (item: z.output<T>) => string,
) {
  return z
    .array(schema)
    .max(128)
    .refine(
      (items) => new Set(items.map(key)).size === items.length,
      "Duplicate contribution ID",
    );
}
export const THEME_CONTRIBUTION_SCHEMA = collection(
  THEME_COLOR_PRESET_SCHEMA,
  (item) => item.id,
);
export const PROTOCOLS_SCHEMA = collection(
  PROTOCOL_EXTENSION_CONTRIBUTION_SCHEMA,
  (item) => item.protocolId,
);
export const TABLE_TYPES_SCHEMA = collection(
  TABLE_TYPE_CONTRIBUTION_SCHEMA,
  (item) => item.id,
);

export const ADDRESS_TRANSFORMS_SCHEMA = collection(
  ADDRESS_TRANSFORM_CONTRIBUTION_SCHEMA,
  (item) => item.id,
);

/** settings：Settings 弹窗分区（消费方渲染分区标题，交互组件由插件 runtime 提供）。 */
export const SETTINGS_CONTRIBUTION_SCHEMA = z
  .object({
    id: z.string().regex(pluginNamePattern),
    titleKey: z.string().min(1),
  })
  .strict();

/** dataTypes：数据类型注册（消费方查询类型注册表，解析由插件 resolver 提供）。 */
export const DATA_TYPE_CONTRIBUTION_SCHEMA = z
  .object({
    id: z.string().regex(pluginNamePattern),
    titleKey: z.string().min(1),
  })
  .strict();

/** documentation：文档/帮助面板。payload 为纯字符串（可 JSON 序列化）。 */
export const DOCUMENTATION_CONTRIBUTION_SCHEMA = z
  .object({
    id: z.string().regex(pluginNamePattern),
    titleKey: z.string().min(1),
    /** Markdown 子集内容（标题/段落/列表/代码块；UI 轻量渲染，不引重库）。 */
    markdown: z.string(),
  })
  .strict();

export const DATA_TYPES_SCHEMA = collection(
  DATA_TYPE_CONTRIBUTION_SCHEMA,
  (item) => item.id,
);
/** 仅提供占位或标题，不承诺稳定的交互接口。 */
export const EXPERIMENTAL_CONTRIBUTION_POINTS = ["panels", "settings"] as const;
export const contributionSchemas = {
  tools: toolsContributionSchema,
  panels: PANELS_CONTRIBUTION_SCHEMA,
  commands: COMMAND_CONTRIBUTION_SCHEMA,
  menus: MENU_CONTRIBUTION_SCHEMA,
  protocols: PROTOCOLS_SCHEMA,
  tableTypes: TABLE_TYPES_SCHEMA,
  dataTypes: DATA_TYPES_SCHEMA,
  addressTransforms: ADDRESS_TRANSFORMS_SCHEMA,
  themes: THEME_CONTRIBUTION_SCHEMA,
  settings: collection(SETTINGS_CONTRIBUTION_SCHEMA, (item) => item.id),
  documentation: collection(
    DOCUMENTATION_CONTRIBUTION_SCHEMA,
    (item) => item.id,
  ),
};

export interface BuiltinContributionPoint {
  id: ContributionPointId;
  schema: z.ZodType<unknown>;
  perItem: boolean;
}

export const BUILTIN_CONTRIBUTION_POINTS: readonly BuiltinContributionPoint[] =
  Object.entries(contributionSchemas).map(([id, schema]) => ({
    id,
    schema,
    perItem: [
      "protocols",
      "tableTypes",
      "dataTypes",
      "addressTransforms",
      "settings",
      "documentation",
    ].includes(id),
  }));

export const BUILTIN_CONTRIBUTION_POINT_IDS = BUILTIN_CONTRIBUTION_POINTS.map(
  (p) => p.id,
);
