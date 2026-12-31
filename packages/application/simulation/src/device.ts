import { appendCrc, crc16Modbus } from "@mamep2026/protocol-modbus";
import {
  deviceSchema,
  isBit,
  isExampleSignal,
  effectiveRules,
  maxCells,
  sample,
  settingsSchema,
  type Cell,
  type DeviceData,
  type GenerationRequest,
  type Rule,
  type Settings,
  type Table,
} from "./settings";
const functions = new Map<number, Table>([
  [1, "coil"],
  [2, "discrete-input"],
  [3, "holding-register"],
  [4, "input-register"],
  [15, "coil"],
  [16, "holding-register"],
]);
const key = (unit: number, t: Table, address: number) =>
  unit + "/" + t + "/" + address;
export type Generator = (
  id: string,
  request: GenerationRequest,
) => Promise<readonly number[]>;
export class VirtualDevice {
  private readonly memory = new Map<string, Cell>();
  private time: number;
  private started: number;
  private config: Settings;
  private protectedWords: readonly number[];
  private activeRules: Rule[];
  revision = 0;
  private readonly generate: Generator;
  private readonly now: () => number;
  private readonly random: () => number;
  constructor(
    data: DeviceData,
    generate: Generator,
    now = () => Date.now(),
    random = Math.random,
  ) {
    this.generate = generate;
    this.now = now;
    this.random = random;
    const valid = deviceSchema.parse(data);
    this.config = valid.settings;
    this.activeRules = effectiveRules(this.config.rules);
    this.protectedWords = this.signalAddresses();
    this.time = valid.elapsed;
    this.started = now();
    for (const cell of valid.cells)
      this.memory.set(key(cell[0], cell[1], cell[2]), cell);
  }
  isReadOnly(unit: number, start: number, count: number) {
    return (
      (unit === 0 || unit === 1) &&
      this.protectedWords.some(
        (address) => address >= start && address < start + count,
      )
    );
  }
  private signalAddresses() {
    return this.config.rules
      .filter(
        (rule) => rule.table === "holding-register" && isExampleSignal(rule),
      )
      .map((rule) => rule.start);
  }
  get settings() {
    return this.config;
  }
  private elapsed() {
    return (
      this.time +
      (this.config.paused
        ? 0
        : Math.max(0, this.now() - this.started) * this.config.speed)
    );
  }
  snapshot(): DeviceData {
    return {
      schemaVersion: 0,
      settings: this.config,
      elapsed: this.elapsed(),
      cells: [...this.memory.values()],
    };
  }
  configure(settings: Settings, restore = false) {
    const next = settingsSchema.parse(settings);
    this.time = this.elapsed();
    this.started = this.now();
    this.config = next;
    this.activeRules = effectiveRules(this.config.rules);
    this.protectedWords = this.signalAddresses();
    if (restore)
      for (const [id, [unit, t, address]] of this.memory)
        if (this.match(unit, t, address)) this.memory.delete(id);
    this.revision++;
  }
  private match(unit: number, table: Table, address: number) {
    return this.activeRules.find(
      (r) =>
        r.slave === unit &&
        r.table === table &&
        address >= r.start &&
        address <= r.end,
    );
  }
  private async read(
    unit: number,
    table: Table,
    start: number,
    count: number,
    current: () => boolean,
  ) {
    const time = Math.floor(this.elapsed());
    const values: number[] = [];
    while (values.length < count) {
      const address = start + values.length;
      const rule = this.match(unit, table, address);
      const stored =
        rule && isExampleSignal(rule)
          ? undefined
          : (this.memory.get(key(unit, table, address)) ??
            this.memory.get(key(0, table, address)));
      if (stored) {
        values.push(stored[3]);
        continue;
      }
      const value = rule ? sample(rule, time) : 0;
      if (value !== undefined || !rule) {
        values.push(value ?? 0);
        continue;
      }
      let quantity = 1;
      while (
        address + quantity <= rule.end &&
        values.length + quantity < count &&
        !this.memory.has(key(unit, table, address + quantity)) &&
        !this.memory.has(key(0, table, address + quantity))
      )
        quantity++;
      if (!current()) return null;
      const result = await this.generate(rule.source, {
        slaveAddress: unit,
        tableType: table,
        startAddress: address,
        quantity,
        simulationTimeMs: time,
      });
      if (
        !Array.isArray(result) ||
        result.length !== quantity ||
        Array.from(result).some(
          (v) =>
            !Number.isInteger(v) || v < 0 || v > (isBit(table) ? 1 : 65535),
        )
      )
        throw Error("Invalid generated data");
      values.push(...result);
    }
    return values;
  }
  private fault(
    unit: number,
    table: Table,
    start: number,
    count: number,
  ): Rule["fault"] {
    const rules = this.activeRules.filter(
      (r) =>
        r.slave === unit &&
        r.table === table &&
        r.start < start + count &&
        r.end >= start,
    );
    if (rules.length)
      return rules.find((r) => r.fault !== "normal")?.fault ?? "normal";
    const chance = this.random() * 100;
    return chance < this.config.timeout
      ? "timeout"
      : chance < this.config.timeout + this.config.exception
        ? "address"
        : "normal";
  }
  private write(
    unit: number,
    table: Table,
    start: number,
    count: number,
    frame: Uint8Array,
  ) {
    const updates: Cell[] = [];
    let size = this.memory.size;
    for (let i = 0; i < count; i++) {
      const value = isBit(table)
        ? ((frame[7 + (i >> 3)] ?? 0) >> (i % 8)) & 1
        : ((frame[7 + 2 * i] ?? 0) << 8) | (frame[8 + 2 * i] ?? 0);
      if (!this.memory.has(key(unit, table, start + i))) size++;
      updates.push([unit, table, start + i, value]);
    }
    // A broadcast sets a shared default and replaces earlier station overrides.
    if (size > maxCells) return false;
    if (unit === 0)
      for (const [id, [, t, address]] of this.memory) {
        if (t === table && address >= start && address < start + count)
          this.memory.delete(id);
      }
    for (const cell of updates)
      this.memory.set(key(unit, table, cell[2]), cell);
    this.revision++;
    return true;
  }
  async respond(
    frame: Uint8Array,
    current = () => true,
  ): Promise<Uint8Array | null> {
    const len = frame.length;
    if (len < 4 || len > 256 || crc16Modbus(frame) !== 0) return null;
    const unit = frame[0] ?? 0,
      fc = frame[1] ?? 0;
    if (unit > 247 || (unit === 0 && fc !== 15 && fc !== 16)) return null;
    const error = (code: number) =>
      unit === 0 ? null : appendCrc(Uint8Array.of(unit, fc | 128, code));
    const table = functions.get(fc);
    if (!table) return error(1);
    if (len < 8) return error(3);
    const view = new DataView(frame.buffer, frame.byteOffset, len);
    const start = view.getUint16(2),
      count = view.getUint16(4);
    const writing = fc === 15 || fc === 16;
    const bits = isBit(table);
    const limit = bits ? (writing ? 1968 : 2000) : writing ? 123 : 125;
    if (!count || count > limit) return error(3);
    if (start + count > 65536) return error(2);
    const bytes = bits ? Math.ceil(count / 8) : count * 2;
    if (writing ? len !== 9 + bytes || frame[6] !== bytes : len !== 8)
      return error(3);
    // Reject the entire range before a broadcast or multi-word write can change any cell.
    if (
      writing &&
      table === "holding-register" &&
      this.isReadOnly(unit, start, count)
    )
      return error(2);
    const fault = this.fault(unit, table, start, count);
    if (fault === "timeout") return null;
    if (fault === "function") return error(1);
    if (fault === "address") return error(2);
    if (fault === "value") return error(3);
    if (writing) {
      if (fault !== "ignore" && !this.write(unit, table, start, count, frame))
        return error(4);
      return unit === 0 ? null : appendCrc(frame.slice(0, 6));
    }
    const reply = new Uint8Array(3 + bytes);
    reply.set([unit, fc, bytes]);
    const values = await this.read(unit, table, start, count, current);
    if (!values) return null;
    values.forEach((v, i) => {
      if (bits) {
        const at = 3 + (i >> 3);
        reply[at] = (reply[at] ?? 0) | (v << (i % 8));
      } else {
        reply[3 + i * 2] = v >> 8;
        reply[4 + i * 2] = v;
      }
    });
    return appendCrc(reply);
  }
}
