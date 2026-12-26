import { traceCommand } from "./trace-disk";
import { deviceTransferRequestSchema, decodeToolBytes } from "@mamep2026/plugin-api/host";
import { storedSheetCheckRequestSchema } from "@mamep2026/plugin-api/host";
import { z } from "zod";
import {
  pluginContributionQueryPayloadSchema,
  pluginRpcPayloadSchema,
  pluginRuntimeLoadPayloadSchema,
  pluginRuntimeUnloadPayloadSchema,
  pluginStoreDataPayloadSchema,
  requestRoutePayloadSchema,
  registerRowPayloadSchema,
  sessionBatchCancelPayloadSchema,
  sessionBatchReadPayloadSchema,
  sessionTcpConnectPayloadSchema,
  sessionWriteRowPayloadSchema,
} from "./session-payloads";
import {
  protocolVersionSchema,
  messageIdSchema,
  sessionConnectPayloadSchema,
} from "./host-payloads";

const requestBase = {
  protocolVersion: protocolVersionSchema,
  type: z.literal("request"),
  messageId: messageIdSchema,
};

export const hostRequestSchema = z.discriminatedUnion("kind", [
  z.object({ ...requestBase, kind: z.literal("trace-disk"), payload: traceCommand }),
  z.object({
    ...requestBase,
    kind: z.literal("get-capabilities"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("get-app-version"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("copy-text-to-clipboard"),
    payload: z.object({ text: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("read-text-from-clipboard"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("select-serial-port"),
    // 渲染进程回传串口选择结果；空串 = 用户取消（对应主进程 callback("")）。
    payload: z.object({ portId: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("get-color-theme"),
    // VSCode 端骨架：查询当前颜色主题（get-color-theme request kind）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("debug:get-state"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("debug:fake-tcp-drop"),
    // dev/e2e 探针：断开假 TCP 设备当前客户端，返回是否命中设备。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("serial-enumerate"),
    // VSCode：Extension Host 直接枚举系统串口（无浏览器授权手势约束）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-connect"),
    payload: sessionConnectPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-disconnect"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-get-state"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-set-slave-address"),
    payload: z.object({ slave: z.number() }),
  }),
  z.object({
    ...requestBase,
    // TCP Unit ID 会话内动态修改：渲染端按活动协议路由，TCP 走本 kind。
    kind: z.literal("session-set-unit-id"),
    payload: z.object({ unitId: z.number() }),
  }),
  z.object({
    ...requestBase,
    // 表级 Address Adjust：host 端会话同步活动表地址变换配置。
    kind: z.literal("session-set-address-transform"),
    payload: requestRoutePayloadSchema.shape.addressTransform.unwrap(),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("device-transfer"),
    payload: deviceTransferRequestSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-read-row"),
    payload: z.object({
      row: registerRowPayloadSchema,
      route: requestRoutePayloadSchema,
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-write-row"),
    // 写后回读：payload 可携带每表 writeVerify 配置。
    payload: sessionWriteRowPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-batch-read"),
    // 远程批任务：batchId 由渲染端生成，供 session-batch-cancel 关联取消。
    payload: sessionBatchReadPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-revoke-rows"),
    payload: z.strictObject({
      rowIds: z.array(z.string().min(1)).min(1).max(100000),
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-batch-cancel"),
    // 远程批任务取消：按 batchId 取消活动批任务（未知 id 为安全 no-op）。
    payload: sessionBatchCancelPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-update-polling-targets"),
    payload: z.object({
      rows: z.array(
        z.object({
          key: z.string(),
          sheetId: z.string(),
          address: z.number(),
          /** 覆盖的连续寄存器数：缺省/1=单寄存器。 */
          quantity: z.number().int().min(1).optional(),
          rowFormat: z.string().optional(),
          route: requestRoutePayloadSchema,
        }),
      ),
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-polling-start"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-polling-stop"),
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-trace-start"),
    payload: z.object({
      key: z.string(),
      address: z.number(),
      speedMs: z.number().int().min(1).max(60000),
      /** 覆盖的连续寄存器数：缺省/1=单寄存器。 */
      quantity: z.number().int().min(1).optional(),
      route: requestRoutePayloadSchema,
      identity: z
        .object({
          sheetId: z.string().min(1),
          rowId: z.string().min(1),
          generation: z.number().int().nonnegative(),
          plan: z
            .object({
              version: z.literal(1),
              taskId: z.string().min(1).max(200),
              durationMs: z.number().positive().optional(),
              rounds: z.number().int().positive().optional(),
              reads: z
                .array(
                  z.object({
                    address: z.number().int().min(0).max(0xffffffff),
                    quantity: z.number().int().min(1).max(125),
                    rowId: z.string().min(1),
                  }),
                )
                .min(1)
                .max(32),
            })
            .optional(),
        })
        .optional(),
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-trace-stop"),
    payload: z.object({ key: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("session-tcp-connect"),
    // 两端 TCP 接线：profile 即完整连接参数（host/port/unitId/超时/重试）。
    payload: sessionTcpConnectPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("save-text-file"),
    // 通信日志 CSV 导出：渲染端序列化好的 CSV 文本 + 建议文件名；落盘由平台侧完成。
    payload: z
      .object({
        suggestedName: z.string().min(1),
        content: z.string().max(48 * 1024 * 1024),
        encoding: z.enum(["utf8", "base64"]).optional(),
        mimeType: z.string().optional(),
      })
      .refine((value) => {
        if (value.encoding !== "base64") return true;
        if (value.content.length > Math.ceil((8 * 1024 * 1024) / 3) * 4) return false;
        try {
          return decodeToolBytes(value.content).length <= 8 * 1024 * 1024;
        } catch {
          return false;
        }
      }, "Invalid or oversized binary file"),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("open-text-file"),
    // 工作区导入：桌面端打开文件对话框并读取 UTF-8 文本；suggestedName 为可选的
    // 默认文件名/目录提示，平台侧可不采用。用户取消返回 content:null（非错误）。
    payload: z.object({
      suggestedName: z.string().optional(),
      format: z.literal("csv").optional(),
    }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-load"),
    // Electron 文件持久化：主进程文件仓储 load，返回序列化 JSON 字符串。
    payload: z.object({}).strict(),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-save"),
    // Electron 文件持久化：content 为 serializeWorkspace 序列化 JSON
    // 字符串；主进程先 parseWorkspace 校验再原子落盘。
    payload: z.object({ content: z.string() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-clear"),
    // Electron 文件持久化：清除主文件与备份（用户重置损坏工作区用）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-create-backup"),
    // 崩溃后状态恢复：主进程将当前工作区文件轮转为备份。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("workspace-recovery"),
    payload: z.object({ action: z.enum(["restore", "export"]) }).strict(),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-host-state"),
    payload: z.object({ check: storedSheetCheckRequestSchema.optional() }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-host-reload"),
    payload: z.object({ pluginId: z.string().min(1) }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-store-load"),
    // 插件存储：返回已安装插件清单 + 启用状态（空 store 返回空数组）。
    payload: z.object({}),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-store-save"),
    // 插件存储：data 为插件存储载荷（manifest + enabled）。
    payload: z.object({ data: pluginStoreDataPayloadSchema }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-store-recovery"),
    // 插件存储恢复：inspect=只读诊断；cleanup=删除无法解析的记录。
    payload: z.object({ action: z.enum(["inspect", "cleanup"]) }),
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-runtime-load"),
    // 插件运行时桥： 宿主返回能力错误，运行时语义补齐。
    payload: pluginRuntimeLoadPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-runtime-unload"),
    payload: pluginRuntimeUnloadPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-rpc"),
    payload: pluginRpcPayloadSchema,
  }),
  z.object({
    ...requestBase,
    kind: z.literal("plugin-contribution-query"),
    payload: pluginContributionQueryPayloadSchema,
  }),
]);

export type HostRequestMessage = z.infer<typeof hostRequestSchema>;
