import type { DataType } from "@mamep2026/domain";
import {
  createDataTypeResolver,
  decodeFloatWords,
  isFloatType,
  interpretRawValueAsNumber,
  type DataTypeResolver,
} from "@mamep2026/data-conversion";

const builtinResolver: DataTypeResolver = createDataTypeResolver();
/** 十进制显示文本（可含小数与指数）才参与平均；十六进制、二进制等文本不参与。 */
const DECIMAL_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

export interface TraceNumericSample {
  scalar?: boolean;
  no: number;
  rawValue: number;
  address?: number;
  rawValues?: readonly number[] | undefined;
  dataType: DataType;
}

export interface TraceAverage {
  value: number;
  sampleCount: number;
  firstNo: number;
  lastNo: number;
}

/** 对当前缓冲区内仍有明确数值语义的样本计算平均值。 */
export function computeTraceAverage(
  samples: readonly TraceNumericSample[],
  resolver: DataTypeResolver = builtinResolver,
): TraceAverage | null {
  let sum = 0;
  let sampleCount = 0;
  let firstNo: number | null = null;
  let lastNo: number | null = null;

  for (const sample of samples) {
    const value = traceNumericValue(sample, resolver);
    if (value === null) continue;
    sum += value;
    sampleCount += 1;
    firstNo ??= sample.no;
    lastNo = sample.no;
  }

  if (sampleCount === 0 || firstNo === null || lastNo === null) return null;
  return {
    value: sum / sampleCount,
    sampleCount,
    firstNo,
    lastNo,
  };
}

/** Decode floating-point samples from their original words, never a combined Number. */
export function traceNumericValue(
  sample: TraceNumericSample,
  resolver: DataTypeResolver = builtinResolver,
): number | null {
  if (sample.scalar) {
    const text = resolver
      .formatUnits(sample.rawValues ?? [sample.rawValue], sample.dataType, sample.address ?? 0)
      .trim();
    if (!DECIMAL_TEXT.test(text)) return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  }
  if (isFloatType(sample.dataType)) {
    const decoded = decodeFloatWords(sample.rawValues ?? [], sample.dataType);
    return decoded.ok ? decoded.value : null;
  }
  return interpretRawValueAsNumber(sample.rawValue, sample.dataType);
}
