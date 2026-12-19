/**
 * Address Adjust 地址变换（插件外部化：自 packages/application/register-table/src/validation/address.ts 移出）。
 * 保留现名（用户决策）：transformId "address-adjust:subtract-one" 不变（工作区数据零迁移）。
 * 语义：ON 时发送地址 = 用户地址 − 1，0 下溢报错（决策）。
 */
import {
  createMamepError,
  fail,
  ok,
  type AddressTransform,
} from "@mamep2026/domain";

export const ADDRESS_ADJUST_TRANSFORM_ID = "address-adjust:subtract-one";

/** 表级 Address Adjust 变换（发送 = 用户 − 1，0 下溢报错）。 */
export const ADDRESS_ADJUST_TRANSFORM: AddressTransform = {
  id: ADDRESS_ADJUST_TRANSFORM_ID,
  protocol: "rtu",
  titleKey: "plugin-address-adjust:transformTitle",
  defaultConfig: { enabled: false },
  apply(userAddress) {
    if (userAddress === 0) {
      return fail(
        createMamepError({
          code: "ADDRESS_ADJUST_UNDERFLOW",
          category: "validation",
          userMessageKey:
            "plugin-address-adjust:addressAdjustUnderflow",
          technicalMessage: "address 0 cannot be adjusted by -1",
        }),
      );
    }
    return ok(userAddress - 1);
  },
  validate(userAddress) {
    if (userAddress === 0) {
      return fail(
        createMamepError({
          code: "ADDRESS_ADJUST_UNDERFLOW",
          category: "validation",
          userMessageKey:
            "plugin-address-adjust:addressAdjustUnderflow",
          technicalMessage: "address 0 cannot be adjusted by -1",
        }),
      );
    }
    return ok(null);
  },
};

/** 解析 Address Adjust 变换（按 id）；未知 id 返回 null。 */
export function resolveAddressAdjustTransform(
  transformId: string,
): AddressTransform | null {
  return transformId === ADDRESS_ADJUST_TRANSFORM_ID
    ? ADDRESS_ADJUST_TRANSFORM
    : null;
}

/** 运行时解析器（供会话/host 注入，与插件 AddressTransformRegistry 一致）。 */
export function createAddressAdjustResolver(): (
  transformId: string,
) => AddressTransform | null {
  return (transformId) => resolveAddressAdjustTransform(transformId);
}
