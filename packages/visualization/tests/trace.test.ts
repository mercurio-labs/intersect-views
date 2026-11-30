import test from "node:test";
import assert from "node:assert/strict";
import {
  TimelineCursor,
  TraceIndex,
  compareTraces,
  formatValue,
  validateTrace,
} from "../src/trace.ts";
import type { RunTrace } from "../src/trace.ts";

/** The battery example, shortened: a load switch at 43 s after a low-charge event. */
function battery(threshold = 43_000): RunTrace {
  return {
    format: "intersect.run.trace.v2",
    plan: { name: "BatteryPower" },
    clock: { nanosPerTick: 1_000_000 },
    components: [
      { id: "battery", kind: "fmi.cs@2" },
      { id: "manager", kind: "intersect.state-machine@1", element: "BatteryDemo::PowerManager" },
    ],
    signals: [
      { id: 0, component: "battery", variable: "charge", type: "real" },
      { id: 1, component: "battery", variable: "loadPower", type: "real", unit: { label: "W" } },
      {
        id: 2,
        component: "manager",
        variable: "state",
        type: { enum: ["Normal", "LowPower"] },
        element: "BatteryDemo::PowerManager",
        elements: { Normal: "BatteryDemo::PowerManager::Normal", LowPower: "BatteryDemo::PowerManager::LowPower" },
      },
    ],
    entries: [
      { seq: 0, time: 0, kind: "run_start", values: { "0": 0.285, "1": 40, "2": "Normal" } },
      { seq: 1, time: 1000, kind: "sample", values: { "0": 0.283 } },
      { seq: 2, time: threshold - 1000, kind: "sample", values: { "0": 0.201 } },
      {
        seq: 3,
        time: threshold,
        kind: "event_delivered",
        component: "manager",
        label: "BatteryLow",
        cause: { element: "BatteryDemo::PowerManager::conserve", rule: "BatteryPower.bind:6-7" },
      },
      { seq: 4, time: threshold, kind: "sample", values: { "0": 0.199, "1": 10, "2": "LowPower" } },
      { seq: 5, time: 70_000, kind: "sample", values: { "0": 0.1855 } },
      { seq: 6, time: 70_000, kind: "run_end", label: "end" },
    ],
  };
}

test("a value at a time is its last recorded value at or before that time", () => {
  const index = new TraceIndex(validateTrace(battery()));
  assert.deepEqual([index.start, index.end, index.seconds(index.end)], [0, 70_000, 70]);
  assert.equal(index.valueAt(0, 0), 0.285);
  assert.equal(index.valueAt(0, 999), 0.285);
  assert.equal(index.valueAt(0, 1000), 0.283);
  assert.equal(index.valueAt(2, 42_999), "Normal");
  assert.equal(index.valueAt(2, 43_000), "LowPower");
  assert.equal(index.valueAt(1, 60_000), 10);
  assert.equal(index.valueAt(0, 99_999), 0.1855);
  assert.deepEqual(index.series(1), [
    { time: 0, value: 40 },
    { time: 43_000, value: 10 },
  ]);
});

test("the slice groups values by model element and hides nothing without one", () => {
  const slice = new TraceIndex(battery()).byElement(43_000);
  assert.deepEqual([...slice.keys()], ["component:battery", "BatteryDemo::PowerManager"]);
  assert.equal(slice.get("BatteryDemo::PowerManager")?.get("state")?.value, "LowPower");
  const load = slice.get("component:battery")?.get("loadPower");
  assert.equal(load && formatValue(load), "10 W");
  const charge = slice.get("component:battery")?.get("charge");
  assert.equal(charge && formatValue(charge), "0.199");
});

test("the cursor seeks within the run and steps between events", () => {
  const index = new TraceIndex(battery());
  const cursor = new TimelineCursor(index);
  assert.equal(cursor.time, 0);
  assert.equal(cursor.toPreviousEvent(), undefined);
  assert.equal(cursor.toNextEvent()?.label, "BatteryLow");
  assert.equal(cursor.time, 43_000);
  assert.equal(cursor.toNextEvent(), undefined);
  assert.equal(cursor.seek(1e9), 70_000);
  assert.equal(cursor.toPreviousEvent()?.cause?.rule, "BatteryPower.bind:6-7");
  assert.equal(cursor.seek(-5), 0);
  assert.equal(cursor.seek(Number.NaN), 0);
  // Two seconds of wall time at 8x is sixteen seconds of the run.
  assert.equal(cursor.advance(2000, 8), true);
  assert.equal(cursor.time, 16_000);
  assert.equal(cursor.advance(60_000, 8), false);
  assert.equal(cursor.time, 70_000);
});

test("two runs are compared by signal, and the first divergence is found", () => {
  const before = new TraceIndex(battery());
  assert.deepEqual(compareTraces(before, new TraceIndex(battery())), {
    divergedAt: null,
    differences: [],
    unmatched: [],
  });
  // A lower threshold moves the transition later.
  const comparison = compareTraces(before, new TraceIndex(battery(51_000)));
  assert.equal(comparison.divergedAt, 42_000);
  assert.deepEqual(
    comparison.differences.map((item) => [`${item.component}.${item.variable}`, item.firstAt, item.element]),
    [
      ["battery.charge", 42_000, undefined],
      ["battery.loadPower", 43_000, undefined],
      ["manager.state", 43_000, "BatteryDemo::PowerManager"],
    ],
  );
  const fewer = battery();
  fewer.signals.pop();
  for (const entry of fewer.entries) delete entry.values?.["2"];
  assert.deepEqual(compareTraces(before, new TraceIndex(fewer)).unmatched, ["manager.state"]);
});

test("a malformed trace is refused before anything reads it", () => {
  const broken = (change: (trace: any) => void, message: RegExp) => {
    const trace = battery();
    change(trace);
    assert.throws(() => validateTrace(trace), message);
  };
  broken((trace) => (trace.format = "intersect.run.trace.v1"), /Expected a intersect.run.trace.v2/);
  broken((trace) => (trace.clock.nanosPerTick = 0), /positive/);
  broken((trace) => (trace.entries[1].time = 80_000), /goes back in time/);
  broken((trace) => (trace.entries[1].values = { "9": 1 }), /unknown signal 9/);
  broken((trace) => (trace.entries[1].values = { "0": [1] }), /not a scalar/);
  broken((trace) => (trace.entries[1].kind = "paused"), /unknown kind/);
  broken((trace) => (trace.signals[0].component = "charger"), /unknown component/);
  broken((trace) => trace.signals.push({ ...trace.signals[0] }), /declared twice/);
  assert.throws(() => validateTrace(null), /must be an object/);
});

test("the active elements are the ones a signal's current value names", () => {
  const index = new TraceIndex(battery());
  assert.deepEqual([...index.activeElements(0)], ["BatteryDemo::PowerManager::Normal"]);
  assert.deepEqual([...index.activeElements(42_999)], ["BatteryDemo::PowerManager::Normal"]);
  assert.deepEqual([...index.activeElements(43_000)], ["BatteryDemo::PowerManager::LowPower"]);
  // A value with no element, and a signal that names none, mark nothing.
  const partial = battery();
  partial.signals[2].elements = { Normal: "BatteryDemo::PowerManager::Normal" };
  assert.equal(new TraceIndex(partial).activeElements(50_000).size, 0);
  delete partial.signals[2].elements;
  assert.equal(new TraceIndex(partial).activeElements(0).size, 0);
});
