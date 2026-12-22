import type { DeviceOrder } from "@mamep2026/domain";
/** Both permutations are involutions. Always leave the wire-order source intact. */
export function orderWords(
  words: readonly number[],
  type: string,
  order?: DeviceOrder,
): number[] {
  const copy = [...words];
  if (
    !order ||
    !(
      /^(?:unsigned|signed)(?:-|$)/.test(type) ||
      type === "float32" ||
      type === "float64" ||
      type === "unix-timestamp"
    )
  )
    return copy;
  if (order.wordOrder === "low-first") copy.reverse();
  if (order.byteOrder === "little")
    return copy.map((word) => ((word & 255) << 8) | (word >>> 8));
  return copy;
}
export function orderWord(
  word: number,
  type: string,
  order?: DeviceOrder,
): number {
  return order?.byteOrder === "little"
    ? (orderWords([word], type, order)[0] ?? word)
    : word;
}
