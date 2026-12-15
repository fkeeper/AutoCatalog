import defaults from "../../contracts/defaults.json";
import schema from "../../contracts/settings.schema.json";
import vocabulary from "../../contracts/vocabulary.json";

export type Platform = "chatgpt" | "gemini";
export type Endpoint = "chrome" | "edge" | "windows";
export interface Capabilities {
  read: boolean;
  navigate: boolean;
  history: boolean;
  records: boolean;
}
export interface Turn {
  id: string;
  question: string;
  revision: string;
  headings: string[];
}
export interface Item {
  id: string;
  title: string;
  parent?: string;
}
export interface Message {
  version: number;
  requestId: string;
  epoch: number;
  operation: string;
  scope: unknown;
  payload: unknown;
}

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
// The bundled schema contains closed objects and bounded integers only.
function conforms(value: unknown, rule: unknown): boolean {
  if (!object(rule)) return false;
  if (rule.type === "integer")
    return (
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= Number(rule.minimum) &&
      value <= Number(rule.maximum)
    );
  const props = rule.properties;
  if (rule.type !== "object" || !object(value) || !object(props)) return false;
  return (
    Object.keys(value).length === Object.keys(props).length &&
    Object.keys(props).every((k) => Object.hasOwn(value, k) && conforms(value[k], props[k]))
  );
}
export function validSettings(value: unknown): value is typeof defaults {
  return conforms(value, schema);
}
if (!validSettings(defaults)) throw new Error("VALIDATION_ERROR");
export const settings = defaults;

interface Diagnostic {
  timestampUtc: string;
  platform: Platform;
  endpoint: Endpoint;
  module: string;
  code: string;
  elapsedMs: number;
  count: number;
}
export class Diagnostics {
  private events: Diagnostic[] = [];
  record(
    platform: Platform,
    endpoint: Endpoint,
    module: string,
    code: string,
    elapsedMs: number,
    count: number,
  ) {
    if (
      !vocabulary.platform.includes(platform) ||
      !vocabulary.endpoint.includes(endpoint) ||
      !vocabulary.module.includes(module) ||
      !vocabulary.code.includes(code)
    )
      return;
    if (![elapsedMs, count].every((v) => Number.isSafeInteger(v) && v >= 0 && v <= 2147483647))
      return;
    // Construct a new event instead of spreading exceptions or host data.
    this.events.push({
      timestampUtc: new Date().toISOString(),
      platform,
      endpoint,
      module,
      code,
      elapsedMs,
      count,
    });
    if (this.events.length > 100) this.events.shift();
  }
  snapshot() {
    return this.events.map((e) => ({ ...e }));
  }
}
