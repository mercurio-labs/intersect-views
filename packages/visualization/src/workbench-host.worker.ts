import { serveWasmHost } from "./wasm-worker.ts";

const runtime = new URL(location.href).searchParams.get("runtime");
if (runtime !== "fmea" && runtime !== "harness") {
  throw new Error("Unknown Workbench view runtime");
}
serveWasmHost(new URL(`../${runtime}.wasm`, location.href).href);
