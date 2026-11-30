import { Timeline } from "../../packages/visualization/src/timeline.ts";
import recorded from "../../fixtures/traces/battery-power.trace.json";
import lower from "../../fixtures/traces/battery-power-threshold-15.trace.json";
import "./style.css";

const chosen = document.querySelector<HTMLElement>("#chosen")!;
const timeline = new Timeline(document.querySelector<HTMLElement>("#timeline")!, {
  element: (key) => (chosen.textContent = `Chosen model element: ${key}`),
});
timeline.setTrace(recorded);
const compare = document.querySelector<HTMLInputElement>("#compare")!;
compare.onchange = () => timeline.setComparison(compare.checked ? lower : null);
// Start at the transition, which is what this run is about.
timeline.seek(43_000);
Object.assign(window, { timeline });
