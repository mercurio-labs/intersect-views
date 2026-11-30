import { TimelineCursor, TraceIndex, compareTraces, formatValue, symbolValues, validateTrace } from "./trace.ts";
import type { RunTrace, SignalValue, SymbolValue, TraceComparison, TraceEntry } from "./trace.ts";
import { TracePlot } from "./plot.ts";
import "./timeline.css";

/** What a diagram needs to show the run at the cursor, all by element key. */
export interface TimelineMarks {
  /** The elements behind the most recent event, such as the transition that fired. */
  fired: Set<string>;
  /** The lines to write on each element's symbol. */
  values: Map<string, SymbolValue[]>;
  /** The elements active in the compared run and not in this one. */
  comparedActive: Set<string>;
}

export interface TimelineCallbacks {
  /**
   * The cursor moved. `slice` holds the values at that time by model element,
   * for a view to look its own elements up in, and `active` the elements a
   * signal's current value names, such as the active state. `marks` holds
   * what else a diagram can draw.
   */
  time?(
    time: number,
    slice: Map<string, Map<string, SignalValue>>,
    active: Set<string>,
    marks: TimelineMarks,
  ): void;
  /** A model element was chosen, from a value row or from an event's cause. */
  element?(key: string): void;
  /**
   * A name to show for an element key. A trace carries durable keys, which are
   * not meant to be read; the host knows the model and can name them.
   */
  label?(key: string): string | undefined;
}

const rates = [1, 4, 8, 32];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * A time cursor over one run, and optionally a second run to compare with.
 * It knows nothing about any language: it shows the trace's own signals,
 * grouped by the model element each belongs to.
 */
export class Timeline {
  private readonly callbacks: TimelineCallbacks;
  private readonly title = element("strong", "timeline-title");
  private readonly readout = element("output", "timeline-readout");
  private readonly previous = element("button", "timeline-step", "Previous event");
  private readonly toggle = element("button", "timeline-play", "Play");
  private readonly next = element("button", "timeline-step", "Next event");
  private readonly rate = document.createElement("select");
  private readonly range = document.createElement("input");
  private readonly marks = element("div", "timeline-marks");
  private readonly note = element("div", "timeline-note");
  private readonly plot: TracePlot;
  private readonly values = element("table", "timeline-values");
  private readonly events = element("ol", "timeline-events");
  private index: TraceIndex | null = null;
  private other: TraceIndex | null = null;
  private comparison: TraceComparison | null = null;
  private cursor: TimelineCursor | null = null;
  private frame = 0;
  private last = 0;

  constructor(root: HTMLElement, callbacks: TimelineCallbacks = {}) {
    this.callbacks = callbacks;
    root.classList.add("timeline");
    const controls = element("div", "timeline-controls");
    this.rate.setAttribute("aria-label", "Playback speed");
    this.rate.replaceChildren(...rates.map((rate) => new Option(`${rate}×`, String(rate))));
    this.rate.value = "8";
    this.range.type = "range";
    this.range.className = "timeline-range";
    this.range.step = "1";
    this.range.setAttribute("aria-label", "Time");
    this.readout.setAttribute("aria-live", "off");
    this.note.setAttribute("role", "status");
    this.events.setAttribute("aria-label", "Events");
    controls.append(this.title, this.previous, this.toggle, this.next, this.rate, this.readout);
    const track = element("div", "timeline-track");
    track.append(this.marks, this.range);
    const panels = element("div", "timeline-panels");
    panels.append(this.values, this.events);
    const plots = element("div", "timeline-plot");
    this.plot = new TracePlot(plots, (time) => {
      this.pause();
      this.seek(time);
    });
    root.append(controls, track, this.note, plots, panels);

    this.range.oninput = () => this.seek(Number(this.range.value));
    this.toggle.onclick = () => (this.frame ? this.pause() : this.play());
    this.previous.onclick = () => {
      this.pause();
      if (this.cursor?.toPreviousEvent()) this.show();
    };
    this.next.onclick = () => {
      this.pause();
      if (this.cursor?.toNextEvent()) this.show();
    };
    this.disable(true);
  }

  /** Show a run. Throws if the trace is not a valid version 2 trace. */
  setTrace(trace: unknown) {
    this.pause();
    this.index = new TraceIndex(validateTrace(trace));
    this.cursor = new TimelineCursor(this.index);
    this.other = null;
    this.comparison = null;
    this.range.min = String(this.index.start);
    this.range.max = String(this.index.end);
    this.title.textContent = this.index.trace.plan?.name ?? "Run";
    this.disable(false);
    this.layout();
    this.show();
  }

  /** Compare the shown run with another, or pass null to stop comparing. */
  setComparison(trace: unknown | null) {
    if (!this.index) throw Error("Show a run before comparing it with another");
    this.other = trace === null ? null : new TraceIndex(validateTrace(trace as RunTrace));
    this.comparison = this.other ? compareTraces(this.index, this.other) : null;
    this.layout();
    this.show();
  }

  /**
   * Redraw with the host's current names. Call this when what the `label`
   * callback can name has changed, such as after a diagram has been drawn.
   */
  refresh() {
    if (!this.index) return;
    this.layout();
    this.show();
  }

  /** Move the cursor to a tick of the run's clock. */
  seek(time: number) {
    if (!this.cursor) return;
    this.cursor.seek(time);
    this.show();
  }

  play() {
    if (!this.cursor || !this.index || this.frame) return;
    if (this.cursor.time >= this.index.end) this.cursor.seek(this.index.start);
    this.toggle.textContent = "Pause";
    this.last = performance.now();
    const step = (now: number) => {
      const more = this.cursor?.advance(now - this.last, Number(this.rate.value)) ?? false;
      this.last = now;
      this.show();
      this.frame = more ? requestAnimationFrame(step) : 0;
      if (!more) this.toggle.textContent = "Play";
    };
    this.frame = requestAnimationFrame(step);
  }

  pause() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.toggle.textContent = "Play";
  }

  private disable(disabled: boolean) {
    for (const control of [this.previous, this.toggle, this.next, this.rate, this.range]) {
      control.disabled = disabled;
    }
  }

  private position(time: number): string {
    if (!this.index || this.index.end === this.index.start) return "0%";
    return `${((time - this.index.start) / (this.index.end - this.index.start)) * 100}%`;
  }

  private stamp(time: number): string {
    return `${(this.index?.seconds(time) ?? 0).toFixed(3)} s`;
  }

  private describe(entry: TraceEntry): string {
    const link = entry.kind === "event_emitted" ? "at" : "to";
    const target = entry.component ? ` ${link} ${entry.component}` : "";
    const outcome = entry.kind === "input_rejected" ? "rejected " : "";
    return `${this.stamp(entry.time)}  ${outcome}${entry.label ?? entry.kind}${target}`;
  }

  /** Rebuild what does not change as the cursor moves. */
  private layout() {
    const index = this.index;
    if (!index) return;
    const marks: HTMLElement[] = [];
    for (const entry of index.events) {
      const mark = element("button", "timeline-mark");
      mark.style.left = this.position(entry.time);
      mark.title = this.describe(entry);
      mark.setAttribute("aria-label", mark.title);
      mark.onclick = () => this.seek(entry.time);
      marks.push(mark);
    }
    // The compared run's events sit on the same track, drawn hollow.
    for (const entry of this.other?.events ?? []) {
      const mark = element("button", "timeline-mark timeline-compared");
      mark.style.left = this.position(entry.time);
      mark.title = `Compared run: ${this.describe(entry)}`;
      mark.setAttribute("aria-label", mark.title);
      mark.onclick = () => this.seek(entry.time);
      marks.push(mark);
    }
    const diverged = this.comparison?.divergedAt;
    if (diverged !== null && diverged !== undefined) {
      const mark = element("button", "timeline-mark timeline-diverged");
      mark.style.left = this.position(diverged);
      mark.title = `The runs first differ at ${this.stamp(diverged)}`;
      mark.setAttribute("aria-label", mark.title);
      mark.onclick = () => this.seek(diverged);
      marks.push(mark);
    }
    this.marks.replaceChildren(...marks);
    this.plot.set(index, this.other, [
      ...index.events.map((entry) => ({ time: entry.time, label: this.describe(entry), compared: false })),
      ...(this.other?.events ?? []).map((entry) => ({
        time: entry.time,
        label: `Compared run: ${this.describe(entry)}`,
        compared: true,
      })),
    ]);

    this.events.replaceChildren(
      ...index.events.map((entry) => {
        const item = element("li", "timeline-event");
        const jump = element("button", "timeline-event-time", this.describe(entry));
        jump.onclick = () => this.seek(entry.time);
        item.dataset.time = String(entry.time);
        item.append(jump);
        if (entry.cause?.rule) item.append(element("span", "timeline-cause", entry.cause.rule));
        const cause = entry.cause?.element;
        if (cause) {
          // A cause the host cannot name is shown by the engine's own name
          // for it, not as a key.
          const link = element(
            "button",
            "timeline-element",
            this.callbacks.label?.(cause) || entry.cause?.label || cause,
          );
          link.title = cause;
          link.onclick = () => this.callbacks.element?.(cause);
          item.append(link);
        }
        return item;
      }),
    );
    if (!index.events.length) this.events.append(element("li", "timeline-empty", "This run has no events."));
    for (const entry of this.other?.events ?? []) {
      const item = element("li", "timeline-event timeline-compared-event");
      const jump = element("button", "timeline-event-time", this.describe(entry));
      jump.onclick = () => this.seek(entry.time);
      item.dataset.time = String(entry.time);
      item.append(element("span", "timeline-cause", "Compared run"), jump);
      this.events.append(item);
    }

    if (!this.comparison) this.note.textContent = "";
    else if (this.comparison.divergedAt === null) this.note.textContent = "The two runs do not differ.";
    else {
      const count = this.comparison.differences.length;
      this.note.textContent = `The runs first differ at ${this.stamp(this.comparison.divergedAt)}, in ${count} signal${count === 1 ? "" : "s"}.`;
    }
  }

  /** Redraw what follows the cursor. */
  private show() {
    const { index, cursor } = this;
    if (!index || !cursor) return;
    const time = cursor.time;
    this.range.value = String(time);
    this.readout.textContent = `${this.stamp(time)} of ${this.stamp(index.end)}`;
    for (const item of this.events.children) {
      if (item instanceof HTMLElement) item.classList.toggle("current", item.dataset.time === String(time));
    }
    this.plot.show(time);
    const slice = index.byElement(time);
    const head = element("tr", "");
    const columns = ["Element", "Variable", "Value", ...(this.other ? ["Compared run"] : [])];
    head.append(...columns.map((name) => element("th", "", name)));
    const rows: HTMLElement[] = [head];
    for (const [key, group] of slice) {
      let first = true;
      for (const [variable, item] of group) {
        const row = element("tr", "");
        const name = element("td", "timeline-key");
        if (first && !key.startsWith("component:")) {
          // A key the host cannot name is shown as its component, not as a hash.
          const link = element("button", "timeline-element", this.callbacks.label?.(key) || item.signal.component);
          link.title = key;
          link.onclick = () => this.callbacks.element?.(key);
          name.append(link);
        } else if (first) name.textContent = item.signal.component;
        first = false;
        row.append(name, element("td", "", variable), element("td", "timeline-value", formatValue(item)));
        if (this.other) {
          const match = this.other.trace.signals.find(
            (signal) => signal.component === item.signal.component && signal.variable === variable,
          );
          const value = match && this.other.valueAt(match.id, time);
          const cell = element(
            "td",
            "timeline-value",
            match && value !== undefined ? formatValue({ signal: match, value }) : "not recorded",
          );
          if (value !== item.value) row.classList.add("differs");
          row.append(cell);
        }
        rows.push(row);
      }
    }
    this.values.replaceChildren(...rows);
    const active = index.activeElements(time);
    const comparedActive = new Set<string>();
    for (const key of this.other?.activeElements(time) ?? []) if (!active.has(key)) comparedActive.add(key);
    this.callbacks.time?.(time, slice, active, {
      fired: index.firedElements(time),
      values: symbolValues(index, time, this.other),
      comparedActive,
    });
  }
}
