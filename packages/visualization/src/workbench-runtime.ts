import workerUrl from "./workbench-host.worker?worker&url";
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

type ElementNode = { id: string; name: string; class: string };
type ProjectAnalysis = Analysis & {
  nodes?: ElementNode[];
  diagnostics?: unknown[];
};
type Source = { uri: string; text: string };
type Undo = { before: Source[]; after: Source[] };

interface WorkspaceOptions {
  /** The address of the language's host module, from its language folder. */
  host: string;
  /** The key of the view to open with, when the project has one by that key. */
  view?: string;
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
  const { sources } = options;
  const location = new URL(workerUrl, document.baseURI);
  location.searchParams.set(
    "host",
    new URL(options.host, document.baseURI).href,
  );
  const host = new WorkerHost(new Worker(location, { type: "module" }));
  // The host says which files are the language's sources; a view command may
  // change those and no others.
  let extensions: string[];
  try {
    const identity = await host.request<{
      language: { fileExtensions: string[] };
    }>("initialize", { protocolVersion: 2 });
    extensions = identity.language.fileExtensions.map(
      (extension) => `.${extension.replace(/^\./, "").toLowerCase()}`,
    );
  } catch (error) {
    host.destroy();
    throw error;
  }
  const isSource = (uri: string) =>
    extensions.some((extension) => uri.toLowerCase().endsWith(extension));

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
        if (text === undefined || !isSource(patch.uri)) {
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
  session.selectedView = options.view ?? "";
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

  // What a view shows when its file names nothing is the host's answer.
  const startScope = (view: View, analysis: ProjectAnalysis) =>
    host.request<Scope>("views/start", {
      revision: analysis.revision,
      viewKey: view.key,
    });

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
          scope?.ops.length ? scope : await startScope(view, analysis),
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
    /** Whether a file is one of the language's sources, as its host says. */
    isSource,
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
