/**
 * The shape of a run over time: one small chart per signal, on a shared time
 * axis, with a compared run's curve laid over the first.
 *
 * `plotSeries` works out what to draw and holds no DOM, so it can be tested.
 * `TracePlot` draws it. Each signal has its own value axis; two signals never
 * share one.
 */
import { formatValue } from "./trace.ts";
import type { TraceIndex, TraceSignal, TraceValue } from "./trace.ts";

export interface PlotPoint {
  time: number;
  /** A number, or for a categorical signal the index of its category. */
  value: number;
}

export interface PlotSeries {
  signal: TraceSignal;
  /** `component.variable`, which is also how two runs' signals are matched. */
  name: string;
  /** The categories of a signal that is not a number, lowest first. */
  categories?: string[];
  /** The value range the chart covers, over both runs. */
  low: number;
  high: number;
  points: PlotPoint[];
  /** The same signal in the compared run, when it records one. */
  compared?: PlotPoint[];
  comparedSignal?: TraceSignal;
}

/** The usual gap between recordings, used to tell a held value from a moving one. */
function recordingStep(index: TraceIndex): number {
  const gaps = new Map<number, number>();
  let previous: number | undefined;
  for (const entry of index.trace.entries) {
    if (previous !== undefined && entry.time > previous) {
      gaps.set(entry.time - previous, (gaps.get(entry.time - previous) ?? 0) + 1);
    }
    previous = entry.time;
  }
  let step = 0;
  let most = 0;
  for (const [gap, count] of gaps) {
    if (count > most || (count === most && gap > step)) [step, most] = [gap, count];
  }
  return step;
}

/**
 * A trace records a signal only when it changes. A value that was not
 * recorded for longer than the recording step was being held, so the line
 * stays level until the change. Changes at consecutive recordings are joined.
 */
function curve(
  index: TraceIndex,
  signal: TraceSignal,
  numeric: boolean,
  category: (value: TraceValue) => number,
): PlotPoint[] {
  const step = recordingStep(index);
  const points: PlotPoint[] = [];
  for (const change of index.series(signal.id)) {
    const value = numeric ? Number(change.value) : category(change.value);
    if (!Number.isFinite(value)) continue;
    const last = points.at(-1);
    if (last && (!numeric || change.time - last.time > step) && last.value !== value) {
      points.push({ time: change.time, value: last.value });
    }
    points.push({ time: change.time, value });
  }
  const last = points.at(-1);
  if (last && last.time < index.end) points.push({ time: index.end, value: last.value });
  return points;
}

/** What to draw for a run, and for a second run compared with it. */
export function plotSeries(index: TraceIndex, other?: TraceIndex | null): PlotSeries[] {
  const name = (signal: TraceSignal) => `${signal.component}.${signal.variable}`;
  const result: PlotSeries[] = [];
  for (const signal of index.trace.signals) {
    const comparedSignal = other?.trace.signals.find((candidate) => name(candidate) === name(signal));
    const numeric = signal.type === "real" || signal.type === "int";
    let categories: string[] | undefined;
    if (!numeric) {
      categories =
        typeof signal.type === "object"
          ? [...signal.type.enum]
          : signal.type === "bool"
            ? ["false", "true"]
            : [];
      // A category the declaration does not list still gets a level.
      for (const run of [index, other]) {
        const match = run === index ? signal : comparedSignal;
        if (!run || !match) continue;
        for (const change of run.series(match.id)) {
          if (!categories.includes(String(change.value))) categories.push(String(change.value));
        }
      }
    }
    const category = (value: TraceValue) => categories?.indexOf(String(value)) ?? Number.NaN;
    const points = curve(index, signal, numeric, category);
    if (!points.length) continue;
    const compared = other && comparedSignal ? curve(other, comparedSignal, numeric, category) : undefined;
    let low = Infinity;
    let high = -Infinity;
    for (const point of [...points, ...(compared ?? [])]) {
      low = Math.min(low, point.value);
      high = Math.max(high, point.value);
    }
    if (categories) [low, high] = [0, Math.max(1, categories.length - 1)];
    else if (low === high) [low, high] = [low - 1, high + 1];
    result.push({
      signal,
      name: name(signal),
      ...(categories ? { categories } : {}),
      low,
      high,
      points,
      ...(compared?.length ? { compared, comparedSignal } : {}),
    });
  }
  return result;
}

const svg = "http://www.w3.org/2000/svg";
const width = 1000;
const height = 56;
const inset = 4;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

function shape(tag: string, attributes: Record<string, string>) {
  const element = document.createElementNS(svg, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

export interface PlotMark {
  time: number;
  label: string;
  compared: boolean;
}

/** Draws the series of one run, and of a compared run, under a time cursor. */
export class TracePlot {
  private readonly root: HTMLElement;
  private readonly seek: (time: number) => void;
  private readonly rows = node("div", "plot-rows");
  private readonly cursor = node("div", "plot-cursor");
  private readonly hover = node("div", "plot-hover");
  private readonly legend = node("div", "plot-legend");
  private index: TraceIndex | null = null;
  private other: TraceIndex | null = null;
  private readouts: { series: PlotSeries; element: HTMLElement }[] = [];
  private time = 0;
  private hovered: number | null = null;

  constructor(root: HTMLElement, seek: (time: number) => void) {
    this.root = root;
    this.seek = seek;
    root.classList.add("plot");
    this.hover.hidden = true;
    const area = node("div", "plot-area");
    area.append(this.rows, this.hover, this.cursor);
    root.append(this.legend, area);
    const at = (event: PointerEvent) => {
      const index = this.index;
      const box = this.rows.getBoundingClientRect();
      if (!index || box.width === 0) return null;
      const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      return Math.round(index.start + share * (index.end - index.start));
    };
    area.onpointerdown = (event) => {
      const time = at(event);
      if (time === null) return;
      area.setPointerCapture(event.pointerId);
      this.seek(time);
    };
    area.onpointermove = (event) => {
      const time = at(event);
      if (time === null) return;
      if (event.buttons & 1) this.seek(time);
      this.hovered = time;
      this.hover.hidden = false;
      this.hover.style.left = this.position(time);
      this.readout();
    };
    area.onpointerleave = () => {
      this.hovered = null;
      this.hover.hidden = true;
      this.readout();
    };
  }

  private position(time: number): string {
    const index = this.index;
    if (!index || index.end === index.start) return "0%";
    return `${((time - index.start) / (index.end - index.start)) * 100}%`;
  }

  /** Draw a run, a compared run if there is one, and the events of both. */
  set(index: TraceIndex | null, other: TraceIndex | null, marks: readonly PlotMark[]) {
    this.index = index;
    this.other = other;
    this.readouts = [];
    this.root.hidden = !index;
    if (!index) return;
    const span = Math.max(1, index.end - index.start);
    const x = (time: number) => ((time - index.start) / span) * width;
    const rows: HTMLElement[] = [];
    for (const series of plotSeries(index, other)) {
      const y = (value: number) =>
        height - inset - ((value - series.low) / (series.high - series.low)) * (height - 2 * inset);
      const path = (points: PlotPoint[]) =>
        points.map((point, at) => `${at ? "L" : "M"}${x(point.time).toFixed(1)} ${y(point.value).toFixed(1)}`).join("");
      const chart = shape("svg", {
        viewBox: `0 0 ${width} ${height}`,
        preserveAspectRatio: "none",
        class: "plot-chart",
        role: "img",
        "aria-label": `${series.name} over time`,
      });
      chart.append(shape("line", { class: "plot-base", x1: "0", x2: String(width), y1: String(height - 0.5), y2: String(height - 0.5) }));
      for (const mark of marks) {
        const line = shape("line", {
          class: mark.compared ? "plot-event plot-compared" : "plot-event",
          x1: String(x(mark.time)),
          x2: String(x(mark.time)),
          y1: "0",
          y2: String(height),
        });
        const title = document.createElementNS(svg, "title");
        title.textContent = mark.label;
        line.append(title);
        chart.append(line);
      }
      // The compared run goes under the run on show, dashed, so the two are
      // told apart by more than colour.
      if (series.compared) chart.append(shape("path", { class: "plot-line plot-compared", d: path(series.compared) }));
      chart.append(shape("path", { class: "plot-line", d: path(series.points) }));

      const row = node("div", "plot-row");
      row.dataset.signal = series.name;
      const head = node("div", "plot-head");
      const unit = series.signal.unit?.label;
      head.append(node("span", "plot-name", series.name + (unit && unit !== "1" ? ` (${unit})` : "")));
      const value = node("span", "plot-value");
      head.append(value);
      this.readouts.push({ series, element: value });
      // The value axis is stated in words, bottom to top, so no tick label
      // sits on the curve.
      const label = (value: number) =>
        series.categories ? (series.categories[value] ?? "") : String(Number(value.toPrecision(4)));
      const scale = node("span", "plot-scale", `${label(series.low)} to ${label(series.high)}`);
      scale.title = "The chart's value range, bottom to top";
      head.insertBefore(scale, value);
      row.append(head, chart);
      rows.push(row);
    }
    this.rows.replaceChildren(...rows);
    this.legend.replaceChildren();
    if (other) {
      const key = (className: string, text: string) => {
        const item = node("span", "plot-key");
        item.append(node("span", `plot-swatch ${className}`), text);
        return item;
      };
      this.legend.append(key("", "This run"), key("plot-compared", "Compared run"));
    }
    this.show(this.time);
  }

  /** Move the cursor line. Values follow it unless the pointer is over the plot. */
  show(time: number) {
    this.time = time;
    this.cursor.style.left = this.position(time);
    this.readout();
  }

  private readout() {
    const index = this.index;
    if (!index) return;
    const time = this.hovered ?? this.time;
    for (const { series, element } of this.readouts) {
      const value = index.valueAt(series.signal.id, time);
      const parts = [value === undefined ? "" : formatValue({ signal: series.signal, value })];
      if (this.other && series.comparedSignal) {
        const compared = this.other.valueAt(series.comparedSignal.id, time);
        element.classList.toggle("differs", compared !== undefined && compared !== value);
        if (compared !== undefined && compared !== value) {
          parts.push(formatValue({ signal: series.comparedSignal, value: compared }));
        }
      } else element.classList.remove("differs");
      const stamp = this.hovered === null ? "" : `${index.seconds(time).toFixed(3)} s: `;
      element.replaceChildren(stamp + parts[0]);
      if (parts[1]) element.append(node("span", "plot-other", ` ${parts[1]}`));
    }
  }
}
