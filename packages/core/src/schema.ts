import { z, type ZodType } from 'zod';

/** JSON value produced for an LLM tool input schema. */
export type JsonValue = null | string | number | boolean | JsonValue[] | JsonObject;

/** JSON object produced for an LLM tool input schema. */
export interface JsonObject {
  [key: string]: JsonValue;
}

/**
 * Builds the strict tool schema sent to the model.
 * Every property is required, optional properties are nullable, and `pattern` is removed.
 * Zod still enforces `pattern` when the arguments are validated.
 */
export function toolInputJsonSchema(schema: ZodType): JsonObject {
  const raw: unknown = z.toJSONSchema(schema);
  const cloned = JSON.parse(JSON.stringify(raw)) as JsonObject;
  delete cloned['$schema'];
  tighten(cloned);
  return cloned;
}

function tighten(node: JsonObject): void {
  stripLlmNoise(node);
  if (node['type'] === 'object' && isJsonObject(node['properties'])) {
    const properties = node['properties'];
    const required = new Set(stringList(node['required']));
    for (const key of Object.keys(properties)) {
      const property = properties[key];
      if (!isJsonObject(property)) continue;
      tighten(property);
      if (!required.has(key)) properties[key] = withNull(property);
    }
    node['required'] = Object.keys(properties);
    node['additionalProperties'] = false;
  }
  for (const key of ['items', 'additionalItems', 'contains', 'not', 'propertyNames'] as const) {
    const child = node[key];
    if (isJsonObject(child)) tighten(child);
  }
  for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const) {
    const list = node[key];
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (isJsonObject(entry)) tighten(entry);
    }
  }
}

function stripLlmNoise(node: JsonObject): void {
  delete node['pattern'];
  delete node['default'];
  for (const key of Object.keys(node)) {
    if (key.startsWith('x-vl-')) delete node[key];
  }
}

function withNull(schema: JsonObject): JsonObject {
  if (hasNull(schema)) return schema;
  if (Array.isArray(schema['anyOf'])) {
    return { ...schema, anyOf: [...schema['anyOf'], { type: 'null' }] };
  }
  if (Array.isArray(schema['oneOf'])) {
    return { ...schema, oneOf: [...schema['oneOf'], { type: 'null' }] };
  }
  if ('const' in schema) {
    return { anyOf: [schema, { type: 'null' }] };
  }
  if (Array.isArray(schema['enum'])) {
    const next: JsonObject = { ...schema, enum: [...schema['enum'], null] };
    const type = addNullType(schema['type']);
    if (type !== undefined) next['type'] = type;
    return next;
  }
  const type = addNullType(schema['type']);
  if (type !== undefined) return { ...schema, type };
  return { anyOf: [schema, { type: 'null' }] };
}

function hasNull(schema: JsonObject): boolean {
  if (schema['type'] === 'null') return true;
  if (Array.isArray(schema['type']) && schema['type'].includes('null')) return true;
  if (Array.isArray(schema['enum']) && schema['enum'].includes(null)) return true;
  const branches = schema['anyOf'] ?? schema['oneOf'];
  return Array.isArray(branches) && branches.some((entry) => isJsonObject(entry) && entry['type'] === 'null');
}

function addNullType(type: JsonValue | undefined): JsonValue | undefined {
  if (typeof type === 'string') return type === 'null' ? type : [type, 'null'];
  if (Array.isArray(type)) return type.includes('null') ? type : [...type, 'null'];
  return undefined;
}

function stringList(value: JsonValue | undefined): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
