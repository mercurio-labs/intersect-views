import { serveWasmHost } from "./wasm-worker.ts";

// The page names the language's host module, which comes from the same site
// as the page: a host reads and rewrites the project's sources.
const named = new URL(location.href).searchParams.get("host");
if (!named) throw new Error("No language host was named");
const host = new URL(named, location.href);
if (host.origin !== location.origin)
  throw new Error("A language host must come from this site");
serveWasmHost(host.href);
