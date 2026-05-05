export interface ToolInputRepair {
  tool: string;
  fields: string[];
  repairs: string[];
}

interface RepairState {
  input: Record<string, unknown>;
  fields: string[];
  repairs: string[];
}

export interface ToolInputRepairResult {
  input: Record<string, unknown>;
  repair: ToolInputRepair | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toolInputSchema(tool: unknown): Record<string, unknown> | null {
  if (!isRecord(tool) || typeof tool.name !== 'string') return null;
  return isRecord(tool.input_schema) ? tool.input_schema : null;
}

function schemaForTool(toolName: string, tools: unknown): Record<string, unknown> | null {
  if (!Array.isArray(tools)) return null;
  for (const tool of tools) {
    if (isRecord(tool) && tool.name === toolName) return toolInputSchema(tool);
  }
  return null;
}

function schemaProperties(schema: Record<string, unknown> | null): Record<string, Record<string, unknown>> {
  if (!schema || !isRecord(schema.properties)) return {};
  return Object.fromEntries(Object.entries(schema.properties).filter((item): item is [string, Record<string, unknown>] => isRecord(item[1])));
}

function requiredFields(schema: Record<string, unknown> | null): Set<string> {
  if (!schema || !Array.isArray(schema.required)) return new Set();
  return new Set(schema.required.filter((item): item is string => typeof item === 'string'));
}

function expectedType(property: Record<string, unknown>): string {
  return typeof property.type === 'string' ? property.type : '';
}

function itemType(property: Record<string, unknown>): string {
  const items = property.items;
  return isRecord(items) && typeof items.type === 'string' ? items.type : '';
}

function note(state: RepairState, field: string, repair: string): void {
  state.fields.push(field);
  state.repairs.push(`${field}:${repair}`);
}

function stripOptionalNulls(state: RepairState, properties: Record<string, Record<string, unknown>>, required: Set<string>): void {
  for (const field of Object.keys(state.input)) {
    if (!(field in properties) || required.has(field) || state.input[field] !== null) continue;
    delete state.input[field];
    note(state, field, 'optional_null_omitted');
  }
}

function parseJsonArray(value: string): unknown[] | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function arrayMatchesItems(value: unknown[], property: Record<string, unknown>): boolean {
  const expected = itemType(property);
  if (!expected) return true;
  return value.every((item) => typeof item === expected);
}

function repairArrayField(state: RepairState, field: string, property: Record<string, unknown>): void {
  const value = state.input[field];
  if (value === undefined || Array.isArray(value)) return;
  if (isRecord(value) && Object.keys(value).length === 0) {
    state.input[field] = [];
    note(state, field, 'empty_object_to_array');
    return;
  }
  if (typeof value !== 'string') return;
  const parsed = parseJsonArray(value);
  if (parsed && arrayMatchesItems(parsed, property)) {
    state.input[field] = parsed;
    note(state, field, 'json_array_string_parsed');
  } else if (itemType(property) === 'string' && value.trim()) {
    state.input[field] = [value];
    note(state, field, 'bare_string_wrapped');
  }
}

function repairArrayFields(state: RepairState, properties: Record<string, Record<string, unknown>>): void {
  for (const [field, property] of Object.entries(properties)) {
    if (expectedType(property) === 'array') repairArrayField(state, field, property);
  }
}

function isPathField(field: string): boolean {
  return ['path', 'filepath', 'file_path', 'absolutepath', 'absolute_path'].includes(field.toLowerCase());
}

function comparableLinkText(value: string): string {
  return value.replace(/^https?:\/\//i, '').replace(/\s+/g, '').replace(/\/$/, '').toLowerCase();
}

function unwrapDegenerateMarkdownLinks(value: string): string {
  return value.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)]*)\)/gi, (match, text: string, url: string) => {
    return comparableLinkText(text) === comparableLinkText(url) ? text : match;
  });
}

function repairPathFields(state: RepairState, properties: Record<string, Record<string, unknown>>): void {
  for (const [field, property] of Object.entries(properties)) {
    const value = state.input[field];
    if (!isPathField(field) || expectedType(property) !== 'string' || typeof value !== 'string') continue;
    const repaired = unwrapDegenerateMarkdownLinks(value);
    if (repaired === value) continue;
    state.input[field] = repaired;
    note(state, field, 'degenerate_markdown_link_unwrapped');
  }
}

export function repairToolInput(toolName: string, input: unknown, tools: unknown): ToolInputRepairResult {
  const schema = schemaForTool(toolName, tools);
  const state: RepairState = { input: isRecord(input) ? { ...input } : {}, fields: [], repairs: [] };
  const properties = schemaProperties(schema);
  stripOptionalNulls(state, properties, requiredFields(schema));
  repairArrayFields(state, properties);
  repairPathFields(state, properties);
  if (!state.repairs.length) return { input: state.input, repair: null };
  return {
    input: state.input,
    repair: { tool: toolName, fields: [...new Set(state.fields)], repairs: state.repairs },
  };
}

export function logToolInputRepair(repair: ToolInputRepair | null): void {
  if (!repair) return;
  console.error(`[hive] tool_input_repaired tool=${repair.tool} fields=${repair.fields.join(',')} repairs=${repair.repairs.join(',')}`);
}
