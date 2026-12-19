/**
 * 地址别名注册表（插件）。
 *
 * `tableType.addressAlias` 只声明别名列的存在与标题；`format`/`parse` 是函数，
 * 不能进入可序列化 manifest，由插件 `activate` 时经本注册表登记，并随该次激活撤销。
 * 宿主只把别名当作“地址列的另一种可编辑表示”，不解释任何厂商语义。
 */
import { createMamepError, fail, ok, type Result } from "@mamep2026/domain";

/** 别名格式化/解析上下文：地址宽度由插件表布局决定。 */
export interface AddressAliasContext {
  readonly bits: number;
}

/** 地址别名运行时处理函数。 */
export interface AddressAliasHandlers {
  /** 把已提交的地址格式化为别名文本；无法表示时返回结构化错误。 */
  format(address: number, context: AddressAliasContext): Result<string>;
  /** 把别名文本解析为地址；非法输入返回结构化错误。 */
  parse(text: string, context: AddressAliasContext): Result<number>;
}

export interface AddressAliasRegistry {
  /** 注册运行时处理函数；同 id 重复注册返回错误（不覆盖）。 */
  register(id: string, handlers: AddressAliasHandlers): Result<void>;
  /** 按 id 取处理函数；未注册返回 undefined。 */
  get(id: string): AddressAliasHandlers | undefined;
  /** 全部已注册别名 id（注册顺序）。 */
  list(): string[];
}

/** 建注册表（Map 存储，注册顺序保留）。 */
export function createAddressAliasRegistry(): AddressAliasRegistry & {
  remove(id: string): void;
} {
  const aliases = new Map<string, AddressAliasHandlers>();
  return {
    register(id, handlers) {
      if (
        id.trim() === "" ||
        typeof handlers.format !== "function" ||
        typeof handlers.parse !== "function"
      ) {
        return fail(
          createMamepError({
            code: "PLUGIN_ADDRESS_ALIAS_INVALID",
            category: "plugin",
            severity: "error",
            retryable: false,
            userMessageKey: "errors.internal",
            technicalMessage: `invalid address alias registration: ${id}`,
          }),
        );
      }
      if (aliases.has(id)) {
        return fail(
          createMamepError({
            code: "PLUGIN_ADDRESS_ALIAS_ALREADY_REGISTERED",
            category: "plugin",
            severity: "error",
            retryable: false,
            userMessageKey: "errors.internal",
            technicalMessage: `address alias already registered: ${id}`,
          }),
        );
      }
      aliases.set(id, handlers);
      return ok(undefined);
    },
    remove(id) {
      aliases.delete(id);
    },
    get(id) {
      return aliases.get(id);
    },
    list() {
      return [...aliases.keys()];
    },
  };
}
