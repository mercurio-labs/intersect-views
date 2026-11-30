import { DiagramCanvas } from "../../packages/visualization/src/canvas.ts";
import { Timeline } from "../../packages/visualization/src/timeline.ts";
import { labelText } from "../../packages/visualization/src/protocol.ts";
import type { GraphSceneResponse, Label } from "../../packages/visualization/src/protocol.ts";
import scene from "../../fixtures/traces/battery-manager.scene.json";
import recorded from "../../fixtures/traces/battery-manager.trace.json";
import lower from "../../fixtures/traces/battery-power-threshold-15.trace.json";
import "./style.css";

// A state diagram of the power manager, as the SysML host produced it. The
// trace beside it was recorded from the same model, so they share element keys.
const response = scene as unknown as GraphSceneResponse;
const canvas = new DiagramCanvas(document.querySelector<HTMLElement>("#diagram")!, {
  view() {},
  select() {},
  async command() {},
  presentation() {},
  save() {},
  palette() {},
  undo() {},
});
canvas.views([response.scene.view], response.scene.view.key);
canvas.setScene(response);

// Names for element keys, read from the scene: every bound symbol and edge.
const names = new Map<string, string>();
const collect = (value: unknown) => {
  if (Array.isArray(value)) return value.forEach(collect);
  if (typeof value !== "object" || value === null) return;
  const item = value as { binding?: { key?: string }; title?: Label; label?: Label };
  const label = item.title ?? item.label;
  if (item.binding?.key && label && !names.has(item.binding.key)) {
    const text = labelText(label);
    if (text) names.set(item.binding.key, text);
  }
  Object.values(value).forEach(collect);
};
collect(response.scene);

const chosen = document.querySelector<HTMLElement>("#chosen")!;
const timeline = new Timeline(document.querySelector<HTMLElement>("#timeline")!, {
  // The canvas knows nothing about batteries or state machines: it marks
  // whichever of its symbols the trace says are active.
  time: (_time, _slice, active, marks) => {
    canvas.setActiveElements(active);
    canvas.setFiredElements(marks.fired);
    canvas.setComparedElements(marks.comparedActive);
    canvas.setElementValues(marks.values);
  },
  element: (key) => (chosen.textContent = `Chosen model element: ${names.get(key) ?? key}`),
  label: (key) => names.get(key),
});
timeline.setTrace(recorded);
const compare = document.querySelector<HTMLInputElement>("#compare")!;
compare.onchange = () => timeline.setComparison(compare.checked ? lower : null);
Object.assign(window, { timeline, canvas });
