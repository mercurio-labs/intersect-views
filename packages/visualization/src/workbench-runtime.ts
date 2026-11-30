import workerUrl from "./workbench-host.worker?worker&url";
import { prepareRouting } from "../../../harness/web/m14-project.ts";
import { validateNotation } from "./notation.ts";
import {
  validateViewDocument,
  type Binding,
  type Presentation,
  type Scope,
  type View,
} from "./protocol.ts";
import { ViewSession, type Analysis, type BufferAdapter } from "./session.ts";
import { ViewCanvas } from "./view-canvas.ts";
import { WorkerHost } from "./worker-host.ts";

export { ViewCanvas, ViewSession };
export { validateScene, validateSceneResponse } from "./validation.ts";
export { defaultNotation } from "./protocol.ts";

let styleReady: Promise<void> | undefined;
export function loadStyles(): Promise<void> {
  const name = "workbench-views.css";
  return (styleReady ??= new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL(name, import.meta.url).href;
    link.onload = () => resolve();
    link.onerror = () => {
      styleReady = undefined;
      link.remove();
      reject(new Error("The Views stylesheet could not be loaded"));
    };
    document.head.append(link);
  }));
}

type ProjectProfile = "fmea" | "routing";
type ElementNode = { id: string; name: string; class: string };
type ProjectAnalysis = Analysis & {
  nodes?: ElementNode[];
  diagnostics?: unknown[];
};
type Source = { uri: string; text: string };
type Undo = { before: Source[]; after: Source[] };

interface WorkspaceOptions {
  profile: ProjectProfile;
  sources: Map<string, string>;
  onSourcesChanged(): void;
  onAnalysis(analysis: ProjectAnalysis): void;
  onSelect(binding: Binding, reveal: boolean): void;
  onStatus(message: string): void;
  onEditing(editing: boolean): void;
  save(): void;
}

export async function mountSourceViews(
  root: HTMLElement,
  options: WorkspaceOptions,
) {
  await loadStyles();
  const { profile, sources } = options;
  const runtimeName = profile === "fmea" ? "fmea" : "harness";
  const location = new URL(workerUrl, document.baseURI);
  location.searchParams.set("runtime", runtimeName);
  const host = new WorkerHost(new Worker(location, { type: "module" }));
  try {
    const identity = await host.request<{
      language: { namespace: string; fingerprint: string };
    }>("initialize", { protocolVersion: 2 });
    if (profile === "routing")
      await prepareRouting(host, identity.language, "nested");
  } catch (error) {
    host.destroy();
    throw error;
  }

  let revision = 1;
  let clock = revision;
  let analyzing = false;
  const undo: Undo[] = [];
  const redo: Undo[] = [];
  const customScopes = new Set<string>();
  const report = (error: unknown) =>
    options.onStatus(error instanceof Error ? error.message : String(error));
  const write = (docs: Source[]) => {
    for (const { uri, text } of docs) sources.set(uri, text);
    options.onSourcesChanged();
  };
  const unchanged = (docs: Source[]) =>
    docs.every(({ uri, text }) => sources.get(uri) === text);
  const sourceOffset = (text: string, p: { line: number; character: number }) =>
    text
      .split("\n")
      .slice(0, p.line)
      .reduce((n, line) => n + line.length + 1, 0) + p.character;
  const buffers: BufferAdapter = {
    read: (uri) => sources.get(uri),
    sources: () =>
      [...sources]
        .filter(([uri]) => uri !== ".views.json")
        .map(([uri, text]) => ({ uri, text })),
    revision: () => revision,
    reserveRevision: (next) => {
      clock = Math.max(clock, next);
    },
    publish: (analysis) => {
      revision = analysis.revision;
      clock = Math.max(clock, revision);
      options.onAnalysis(analysis);
    },
    apply(patches) {
      const before: Source[] = [];
      const after: Source[] = [];
      for (const patch of patches) {
        const text = sources.get(patch.uri);
        if (
          text === undefined ||
          !patch.uri.endsWith(profile === "fmea" ? ".fmea" : ".harness")
        ) {
          throw new Error("The view command cannot modify this resource");
        }
        const start = sourceOffset(text, patch.range.start);
        const end = sourceOffset(text, patch.range.end);
        if (text.slice(start, end) !== patch.original)
          throw new Error("Source changed before edit");
        before.push({ uri: patch.uri, text });
        after.push({
          uri: patch.uri,
          text: text.slice(0, start) + patch.replacement + text.slice(end),
        });
      }
      write(after);
      undo.push({ before, after });
      redo.length = 0;
    },
    undo() {
      const group = undo.at(-1);
      if (!group || !unchanged(group.after))
        throw new Error("Newer typing owns the source");
      write(group.before);
      undo.pop();
    },
  };
  const canvas = new ViewCanvas(root, {
    view(key) {
      session.selectedView = key;
      void session.refresh();
    },
    select: options.onSelect,
    async command(tool, owner, args) {
      options.onEditing(true);
      try {
        await session.command(tool.id, owner, args);
      } finally {
        options.onEditing(false);
      }
    },
    presentation(presentation) {
      sources.set(".views.json", JSON.stringify(presentation, null, 2) + "\n");
      options.onSourcesChanged();
    },
    save: options.save,
    palette() {},
    undo() {
      const group = undo.at(-1);
      if (!group) return;
      try {
        buffers.undo();
        redo.push(group);
        invalidate();
        void analyze();
      } catch (error) {
        report(error);
      }
    },
    redo() {
      const group = redo.at(-1);
      if (!group) return;
      if (!unchanged(group.before)) {
        report("Newer typing owns the source");
        return;
      }
      write(group.after);
      redo.pop();
      undo.push(group);
      invalidate();
      void analyze();
    },
    targets: (tool, source) => session.targets(tool.id, source),
    labelTargets: (tool, part) => session.labelTargets(tool.id, part),
    laneTargets: (tool, step, lane, before, end) =>
      session.laneTargets(tool.id, step, lane, before, end),
    gridTargets: (tool, row, column, member) =>
      session.gridTargets(tool.id, row, column, member),
    scope(op) {
      customScopes.add(session.selectedView);
      session.exploration().append(op);
      void session.refresh();
    },
    copy: (text) => navigator.clipboard.writeText(text),
  });
  // The generic session obtains source patches and candidates from the active
  // language worker. The canvas receives view state and never edits files.
  const session = new ViewSession(host, buffers, {
    views: (views, active) => canvas.views(views, active),
    requestView: (key) => canvas.requestView(key),
    setScene: (scene) => canvas.setScene(scene),
    setStale: () => canvas.setStale(),
    status: (message) => {
      canvas.status(message);
      options.onStatus(message);
    },
    highlight: (id) => canvas.highlight(id),
  });
  session.selectedView = profile === "fmea" ? "structure" : "m14.routing";
  const savedPresentation = sources.get(".views.json");
  try {
    if (savedPresentation)
      canvas.setPresentation(JSON.parse(savedPresentation) as Presentation);
  } catch (error) {
    report(error);
  }

  function invalidate() {
    revision = ++clock;
    session.invalidate();
  }

  async function defaultScope(
    view: View,
    analysis: ProjectAnalysis,
  ): Promise<Scope> {
    if (profile === "routing") {
      const owner =
        view.owners.find(({ label }) => label === "Alpha") ?? view.owners[0];
      return {
        schemaVersion: 1,
        ops: owner ? [{ op: "addSeed", element: owner.key }] : [],
      };
    }
    const classByView: Record<string, string> = {
      structure: "Analysis",
      failures: "FailureMode",
      actions: "Action",
    };
    const klass = classByView[view.key];
    const ops: Scope["ops"] = [];
    if (!klass) return { schemaVersion: 1, ops };
    for (const node of analysis.nodes ?? []) {
      if (!node.class.endsWith(klass)) continue;
      const inspected = await host.request<{
        resource: string;
        range: Binding["range"];
      }>("intersect/inspect", { revision: analysis.revision, id: node.id });
      const found = await host.request<{ key: string } | null>("views/locate", {
        revision: analysis.revision,
        uri: inspected.resource,
        position: inspected.range.start,
      });
      if (found) ops.push({ op: "addSeed", element: found.key });
    }
    return { schemaVersion: 1, ops };
  }

  async function analyze() {
    if (analyzing) return;
    analyzing = true;
    const requested = revision;
    session.invalidate();
    options.onStatus("Analyzing source…");
    try {
      const analysis = await host.request<ProjectAnalysis>(
        "workspace/analyze",
        { revision: requested, sources: buffers.sources() },
      );
      if (requested !== revision) return;
      session.setAnalysis(analysis);
      options.onAnalysis(analysis);
      if (!analysis.clean) return;
      const docs = new Map<string, Scope>();
      for (const [uri, text] of sources) {
        if (uri.endsWith(".view.json")) {
          const document: unknown = JSON.parse(text);
          validateViewDocument(document);
          docs.set(document.key, document.scope);
        }
        if (uri.endsWith(".notation.json")) {
          const notation: unknown = JSON.parse(text);
          validateNotation(notation);
          canvas.setNotation(notation);
        }
      }
      const catalog = await host.request<{ views: View[] }>("views/catalog", {
        revision: requested,
      });
      const scopes = new Map<string, Scope>();
      for (const view of catalog.views) {
        if (customScopes.has(view.key)) continue;
        const scope = docs.get(view.key);
        scopes.set(
          view.key,
          scope?.ops.length ? scope : await defaultScope(view, analysis),
        );
      }
      if (requested !== revision) return;
      const active = session.selectedView;
      for (const [key, scope] of scopes) {
        session.selectedView = key;
        session.setScope(scope);
      }
      session.selectedView = active;
      await session.refresh();
    } catch (error) {
      if (requested === revision) report(error);
    } finally {
      analyzing = false;
    }
  }

  return {
    analyze,
    invalidate,
    cursor: (uri: string, line: number, character: number) =>
      session.cursor(uri, line, character).catch(report),
    async revealNode(id: string) {
      const requested = revision;
      const inspected = await host.request<{
        resource: string;
        range: Binding["range"];
      }>("intersect/inspect", { revision: requested, id });
      if (requested !== revision) return;
      options.onSelect(
        {
          uri: inspected.resource,
          range: inspected.range,
          key: id,
          elementId: id,
          context: [],
          readOnly: false,
        },
        true,
      );
    },
    destroy() {
      canvas.destroy();
      host.destroy();
    },
  };
}
