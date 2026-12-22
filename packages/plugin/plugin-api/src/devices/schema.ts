import { z } from "zod";

const name = z.string().min(1);
const key = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const locale = z.string().regex(/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/);
const localized = z.union([
  name,
  z
    .record(locale, name)
    .refine((v) => Object.keys(v).length > 0, "Empty translation map"),
]);
const order = {
  byteOrder: z.enum(["big", "little"]).optional(),
  wordOrder: z.enum(["low-first", "high-first"]).optional(),
};
const enumeration = z
  .record(z.string().regex(/^(?:0|-?[1-9][0-9]*)$/), localized)
  .refine((v) => Object.keys(v).length > 0, "Empty enum");
const field = {
  name: localized,
  enum: enumeration.optional(),
  enumRef: name.optional(),
};
const word = z.int().nonnegative().optional();
const bit = z.int().min(0).max(15);
const reference = z.union([z.number(), name]).optional();
const extensions = z.record(z.string(), z.unknown()).optional();
const category = z.strictObject({
  id: name,
  name: localized,
  get children() {
    return z.array(category).optional();
  },
});
const qualified = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,79}:[a-z][a-z0-9-]{0,79}$/);
const register = z.strictObject({
  ...field,
  ...order,
  id: name,
  address: z.union([
    z.int().min(0).max(0xffffffff),
    z.string().regex(/^0x[0-9a-fA-F]+$/),
  ]),
  count: z.int().min(1).max(65536).optional(),
  dataType: z
    .union([
      z.enum([
        "uint16",
        "int16",
        "uint32",
        "int32",
        "uint64",
        "int64",
        "bool",
        "hex",
        "binary",
        "string",
        "float32",
        "float64",
        "unix-timestamp",
      ]),
      qualified,
    ])
    .optional(),
  scale: z
    .union([
      z.literal(1),
      z.literal(0.1),
      z.literal(0.01),
      z.literal(0.001),
      z.literal(0.0001),
    ])
    .optional(),
  aliases: z.array(name).optional(),
  categories: z.array(name).optional(),
  description: localized.optional(),
  unit: name.optional(),
  min: reference,
  max: reference,
  default: reference,
  bits: z.array(z.strictObject({ ...field, word, bit })).optional(),
  bitFields: z
    .array(
      z.strictObject({
        ...field,
        word,
        startBit: bit,
        width: z.int().min(1).max(16),
      }),
    )
    .optional(),
  documentationId: name.optional(),
  extensions,
});
export const deviceDescriptionSchema = z.strictObject({
  $schema: name.optional(),
  schemaVersion: z.literal(0),
  publisher: key,
  id: key,
  name: localized,
  version: z
    .string()
    .regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/),
  vendor: name.optional(),
  model: name.optional(),
  description: localized.optional(),
  defaultLanguage: locale.optional(),
  ...order,
  extensions,
  categories: z.array(category).optional(),
  enums: z.record(name, enumeration).optional(),
  documentation: z
    .array(z.strictObject({ id: name, title: name, markdown: name }))
    .optional(),
  addressSpaces: z.record(
    name,
    z.strictObject({
      tableTypes: z
        .array(
          z.union([
            qualified,
            z.enum([
              "holding-register",
              "input-register",
              "coil",
              "discrete-input",
            ]),
          ]),
        )
        .min(1),
      registers: z.array(register),
    }),
  ),
});
/** Emit the editor contract from the structural validator. Contextual checks run on installation. */
export function deviceJsonSchema() {
  const schema = z.toJSONSchema(deviceDescriptionSchema, {
    unrepresentable: "any",
  });
  function constrain(node: unknown): void {
    if (!node || typeof node !== "object") return;
    if (
      "propertyNames" in node &&
      typeof node.propertyNames === "object" &&
      node.propertyNames &&
      "pattern" in node.propertyNames
    )
      Object.assign(node, { minProperties: 1 });
    if (
      "properties" in node &&
      typeof node.properties === "object" &&
      node.properties &&
      "addressSpaces" in node.properties &&
      typeof node.properties.addressSpaces === "object" &&
      node.properties.addressSpaces
    )
      Object.assign(node.properties.addressSpaces, { minProperties: 1 });
    if (
      "properties" in node &&
      typeof node.properties === "object" &&
      node.properties &&
      "enumRef" in node.properties
    ) {
      Object.assign(node, { not: { required: ["enum", "enumRef"] } });
    }
    for (const item of Object.values(node)) constrain(item);
  }
  constrain(schema);
  return schema;
}
