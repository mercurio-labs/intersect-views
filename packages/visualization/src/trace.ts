/**
 * Reads an Intersect Run version 2 trace and answers what held at a time.
 *
 * A trace declares its signals once. Each entry carries only the signals that
 * changed, so the value of a signal at a time is its last recorded value at or
 * before that time. Every signal may name the model element it belongs to, by
 * the durable key scene nodes carry as `binding.key`.
 */

export type TraceValue = string | number | boolean | null;

export interface TraceUnit {
  label: string;
  base?: Record<string, number>;
  factor?: number;
  offset?: number;
}

export type TraceValueType = "real" | "int" | "bool" | "string" | { enum: string[] };

export interface TraceSignal {
  id: number;
  component: string;
  variable: string;
  type: TraceValueType;
  unit?: TraceUnit;
  /** The language's durable key for the model element this signal belongs to. */
  element?: string;
  /**
   * For an enumerated signal, the model element each value stands for, such as
   * the state a state machine's `state` value names.
   */
  elements?: Record<string, string>;
}

export interface TraceCause {
  /** The model element responsible, such as a transition. */
  element?: string;
  /** The composition rule that fired, when one did. */
  rule?: string;
  label?: string;
}

export const traceEntryKinds = [
  "run_start",
  "event_delivered",
  "input_rejected",
  "event_emitted",
  "step_fired",
  "time_advanced",
  "sample",
  "run_end",
] as const;
export type TraceEntryKind = (typeof traceEntryKinds)[number];

export interface TraceEntry {
  seq: number;
  /** Ticks of the trace clock. */
  time: number;
  kind: TraceEntryKind;
  component?: string;
  label?: string;
  /** Signal identifier to new value, for the signals that changed here. */
  values?: Record<string, TraceValue>;
  cause?: TraceCause;
}

export interface RunTrace {
  format: typeof traceFormat;
  plan?: { name: string; digest?: string };
  clock: { nanosPerTick: number };
  components: { id: string; kind: string; element?: string; digest?: string }[];
  signals: TraceSignal[];
  entries: TraceEntry[];
}

export const traceFormat = "intersect.run.trace.v2";
const maximumEntries = 1_000_000;

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw Error(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || value === "") throw Error(`${what} must be text`);
  return value;
}

function count(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw Error(`${what} must be a non-negative integer`);
  }
  return value;
}

/** Checks the parts a reader relies on. Throws with the first problem found. */
export function validateTrace(value: unknown): RunTrace {
  const trace = record(value, "A trace");
  if (trace.format !== traceFormat) throw Error(`Expected a ${traceFormat} trace`);
  if (count(record(trace.clock, "The trace clock").nanosPerTick, "nanosPerTick") === 0) {
    throw Error("nanosPerTick must be positive");
  }
  if (!Array.isArray(trace.components) || !Array.isArray(trace.signals) || !Array.isArray(trace.entries)) {
    throw Error("A trace needs components, signals and entries");
  }
  if (trace.entries.length > maximumEntries) throw Error("The trace has too many entries");
  const components = new Set<string>();
  for (const item of trace.components) {
    const id = text(record(item, "A component").id, "A component id");
    if (components.has(id)) throw Error(`Component ${id} is declared twice`);
    components.add(id);
  }
  const signals = new Set<number>();
  for (const item of trace.signals) {
    const signal = record(item, "A signal");
    const id = count(signal.id, "A signal id");
    if (signals.has(id)) throw Error(`Signal ${id} is declared twice`);
    signals.add(id);
    const component = text(signal.component, "A signal's component");
    if (!components.has(component)) throw Error(`Signal ${id} names unknown component ${component}`);
    text(signal.variable, "A signal's variable");
  }
  let previous = 0;
  for (const [index, item] of trace.entries.entries()) {
    const entry = record(item, "An entry");
    const time = count(entry.time, "An entry's time");
    if (time < previous) throw Error(`Entry ${index} goes back in time`);
    previous = time;
    if (!(traceEntryKinds as readonly unknown[]).includes(entry.kind)) {
      throw Error(`Entry ${index} has unknown kind ${String(entry.kind)}`);
    }
    if (entry.values === undefined) continue;
    for (const [id, changed] of Object.entries(record(entry.values, "An entry's values"))) {
      if (!signals.has(Number(id)) || String(Number(id)) !== id) {
        throw Error(`Entry ${index} names unknown signal ${id}`);
      }
      if (changed !== null && !["string", "number", "boolean"].includes(typeof changed)) {
        throw Error(`Entry ${index} has a value that is not a scalar`);
      }
    }
  }
  return value as RunTrace;
}

/** One signal's value at a time, with the declaration that says what it is. */
export interface SignalValue {
  signal: TraceSignal;
  value: TraceValue;
}

/** An entry that marks something happening, as opposed to a recording tick. */
export function isEvent(entry: TraceEntry): boolean {
  return (
    entry.kind === "event_delivered" ||
    entry.kind === "input_rejected" ||
    entry.kind === "event_emitted" ||
    entry.kind === "step_fired"
  );
}

/** Answers what held at a time without rereading the entries each time. */
export class TraceIndex {
  readonly trace: RunTrace;
  /** The first and last tick the trace covers. */
  readonly start: number;
  readonly end: number;
  readonly events: readonly TraceEntry[];
  private readonly changes = new Map<number, { time: number; value: TraceValue }[]>();
  private readonly componentElements = new Map<string, string>();

  constructor(trace: RunTrace) {
    this.trace = trace;
    for (const component of trace.components) {
      if (component.element) this.componentElements.set(component.id, component.element);
    }
    for (const signal of trace.signals) this.changes.set(signal.id, []);
    for (const entry of trace.entries) {
      for (const [id, value] of Object.entries(entry.values ?? {})) {
        const changes = this.changes.get(Number(id));
        const last = changes?.at(-1);
        // Several entries can share a tick; the last one stands for it.
        if (last?.time === entry.time) last.value = value;
        else changes?.push({ time: entry.time, value });
      }
    }
    this.start = trace.entries[0]?.time ?? 0;
    this.end = trace.entries.at(-1)?.time ?? 0;
    this.events = trace.entries.filter(isEvent);
  }

  /** Seconds for a tick count on this trace's clock. */
  seconds(time: number): number {
    return (time * this.trace.clock.nanosPerTick) / 1e9;
  }

  /** The value of one signal at a time, or undefined before its first value. */
  valueAt(signal: number, time: number): TraceValue | undefined {
    const changes = this.changes.get(signal) ?? [];
    let low = 0;
    let high = changes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (changes[middle].time <= time) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? undefined : changes[low - 1].value;
  }

  /** Every signal that has a value at a time. */
  valuesAt(time: number): SignalValue[] {
    const result: SignalValue[] = [];
    for (const signal of this.trace.signals) {
      const value = this.valueAt(signal.id, time);
      if (value !== undefined) result.push({ signal, value });
    }
    return result;
  }

  /**
   * The model element a signal is shown on: its own, or else the element its
   * component stands for. Undefined when the trace names neither.
   */
  elementOf(signal: TraceSignal): string | undefined {
    return signal.element ?? this.componentElements.get(signal.component);
  }

  /**
   * The slice: values at a time grouped by model element, then by variable.
   * A signal with no element of its own belongs to its component's element.
   * Where the trace names neither, it is grouped under `component:<id>`, so
   * nothing recorded is hidden.
   */
  byElement(time: number): Map<string, Map<string, SignalValue>> {
    const elements = new Map<string, Map<string, SignalValue>>();
    for (const item of this.valuesAt(time)) {
      const key = this.elementOf(item.signal) ?? `component:${item.signal.component}`;
      let group = elements.get(key);
      if (!group) elements.set(key, (group = new Map()));
      group.set(item.signal.variable, item);
    }
    return elements;
  }

  /**
   * The model elements that are active at a time: for every signal whose
   * current value names an element, that element. A view marks the nodes whose
   * `binding.key` is in this set. No language knowledge is needed.
   */
  activeElements(time: number): Set<string> {
    const active = new Set<string>();
    for (const signal of this.trace.signals) {
      if (!signal.elements) continue;
      const value = this.valueAt(signal.id, time);
      const key = typeof value === "string" && Object.hasOwn(signal.elements, value) ? signal.elements[value] : undefined;
      if (key) active.add(key);
    }
    return active;
  }

  /**
   * The model elements responsible for the most recent event at or before a
   * time, such as the transition that fired: how the run came to be as it is.
   * Events that share that tick all count. Empty before the first event.
   */
  firedElements(time: number): Set<string> {
    const fired = new Set<string>();
    let latest: number | undefined;
    for (let at = this.events.length - 1; at >= 0; at -= 1) {
      const entry = this.events[at];
      if (entry.time > time) continue;
      if (latest !== undefined && entry.time !== latest) break;
      latest = entry.time;
      if (entry.cause?.element) fired.add(entry.cause.element);
    }
    return fired;
  }

  /** The times at which one signal changed, with the value it took. */
  series(signal: number): readonly { time: number; value: TraceValue }[] {
    return this.changes.get(signal) ?? [];
  }

  /** The first event strictly after a time, or undefined. */
  nextEvent(time: number): TraceEntry | undefined {
    return this.events.find((entry) => entry.time > time);
  }

  /** The last event strictly before a time, or undefined. */
  previousEvent(time: number): TraceEntry | undefined {
    for (let at = this.events.length - 1; at >= 0; at -= 1) {
      if (this.events[at].time < time) return this.events[at];
    }
    return undefined;
  }
}

export interface SignalDifference {
  component: string;
  variable: string;
  element?: string;
  /** The first tick at which the two runs disagree on this signal. */
  firstAt: number;
}

export interface TraceComparison {
  /** The first tick at which any shared signal differs, or null if none does. */
  divergedAt: number | null;
  differences: SignalDifference[];
  /** Signals recorded in only one of the runs, as `component.variable`. */
  unmatched: string[];
}

/**
 * Compares two runs signal by signal. Signals are matched by component and
 * variable, so two runs of the same plan line up whatever their signal ids.
 */
export function compareTraces(first: TraceIndex, second: TraceIndex): TraceComparison {
  const name = (signal: TraceSignal) => `${signal.component}.${signal.variable}`;
  const others = new Map(second.trace.signals.map((signal) => [name(signal), signal]));
  const differences: SignalDifference[] = [];
  const unmatched: string[] = [];
  for (const signal of first.trace.signals) {
    const other = others.get(name(signal));
    others.delete(name(signal));
    if (!other) {
      unmatched.push(name(signal));
      continue;
    }
    const times = new Set<number>();
    for (const change of first.series(signal.id)) times.add(change.time);
    for (const change of second.series(other.id)) times.add(change.time);
    const firstAt = [...times]
      .sort((a, b) => a - b)
      .find((time) => first.valueAt(signal.id, time) !== second.valueAt(other.id, time));
    if (firstAt !== undefined) {
      differences.push({
        component: signal.component,
        variable: signal.variable,
        ...(signal.element === undefined ? {} : { element: signal.element }),
        firstAt,
      });
    }
  }
  unmatched.push(...others.keys());
  differences.sort((a, b) => a.firstAt - b.firstAt);
  return { divergedAt: differences[0]?.firstAt ?? null, differences, unmatched };
}

/** Where the cursor is and how it moves. Holds no DOM, so it can be tested. */
export class TimelineCursor {
  private current: number;
  private readonly index: TraceIndex;

  constructor(index: TraceIndex) {
    this.index = index;
    this.current = index.start;
  }

  get time(): number {
    return this.current;
  }

  /** Move to a tick, clamped to the run. Returns the tick reached. */
  seek(time: number): number {
    const whole = Number.isFinite(time) ? Math.round(time) : this.index.start;
    this.current = Math.min(this.index.end, Math.max(this.index.start, whole));
    return this.current;
  }

  /** Move to the next event, or stay. Returns the entry reached, if any. */
  toNextEvent(): TraceEntry | undefined {
    const entry = this.index.nextEvent(this.current);
    if (entry) this.current = entry.time;
    return entry;
  }

  toPreviousEvent(): TraceEntry | undefined {
    const entry = this.index.previousEvent(this.current);
    if (entry) this.current = entry.time;
    return entry;
  }

  /**
   * Advance by elapsed wall-clock time at a playback rate. Returns false once
   * the end is reached, so a player knows to stop.
   */
  advance(elapsedMilliseconds: number, rate: number): boolean {
    const ticks = (elapsedMilliseconds * 1e6 * rate) / this.index.trace.clock.nanosPerTick;
    this.seek(this.current + Math.max(1, ticks));
    return this.current < this.index.end;
  }
}

/** One line to show on a symbol: a variable and its value at the cursor. */
export interface SymbolValue {
  variable: string;
  text: string;
  /** The same variable in a compared run, when it holds something else. */
  compared?: string;
}

/**
 * What to write on each model element's symbol at a time: its variables and
 * their values, and beside each the compared run's value where the two differ.
 * A value is listed under its signal's own element and under its component's.
 * Signals the trace names no element for are left out; a symbol needs a key.
 */
export function symbolValues(index: TraceIndex, time: number, other?: TraceIndex | null): Map<string, SymbolValue[]> {
  const symbols = new Map<string, SymbolValue[]>();
  const components = new Map(index.trace.components.map((component) => [component.id, component.element]));
  for (const item of index.valuesAt(time)) {
    const { signal } = item;
    const line: SymbolValue = { variable: signal.variable, text: formatValue(item) };
    const match = other?.trace.signals.find(
      (candidate) => candidate.component === signal.component && candidate.variable === signal.variable,
    );
    const value = match && other?.valueAt(match.id, time);
    if (match && value !== undefined && value !== item.value) line.compared = formatValue({ signal: match, value });
    // A value belongs to its own element, such as an attribute, and to the
    // element its component stands for, such as the part. A diagram may draw
    // either, so it is offered on both.
    for (const key of new Set([signal.element, components.get(signal.component)])) {
      if (!key) continue;
      const lines = symbols.get(key);
      if (lines) lines.push(line);
      else symbols.set(key, [line]);
    }
  }
  return symbols;
}

/** A value as a person reads it, with its unit when one is declared. */
export function formatValue(item: SignalValue): string {
  const { value, signal } = item;
  const shown =
    typeof value === "number" && !Number.isInteger(value) ? String(Number(value.toPrecision(6))) : String(value);
  const unit = signal.unit?.label;
  return unit && unit !== "1" ? `${shown} ${unit}` : shown;
}
