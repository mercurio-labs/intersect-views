import {
  PRESENTATION_CAPABILITIES,
  sha256,
  type PresentationInput,
} from "../../packages/visualization/src/presentation-package.ts";
import type { HostClient } from "../../packages/visualization/src/session.ts";
import markerDefinition from "../views/symbols/marker-caption.definition.json?raw";
import nestedLibrary from "../views/symbols/containers.symbols.json?raw";
import treeLibrary from "../views/symbols/classic.symbols.json?raw";
import nestedRules from "../views/symbols/containers.viewrules.json?raw";
import palette from "../views/symbols/symbols.palette.json?raw";

type Language = { namespace: string; fingerprint: string };

/** Prepare the same checked symbol and routing packages in either host UI. */
export async function prepareRouting(
  host: HostClient,
  language: Language,
  kind: string,
) {
  const library = JSON.parse(kind === "tree" ? treeLibrary : nestedLibrary);
  const rules = JSON.parse(nestedRules);
  rules.id = "m14.routing";
  rules.symbols[0].children = { select: "boxParts" };

  if (kind === "tree") {
    delete rules.symbols[0].regions;
    rules.projection = {
      kind: "containmentTree",
      edgeRole: "children",
      edgeNotation: "containment",
    };
    rules.routing.trunks = "siblings";
    delete rules.symbols[0].graphic.slots.children;
    delete rules.symbols[0].graphic.slots.regions;
  }
  if (kind === "markers") {
    library.definitions.push(JSON.parse(markerDefinition));
    for (const edge of rules.edges) {
      const marker = {
        definition: "example.containers/captionMarker",
        parameters: {},
        slots: { caption: { kind: "label" } },
        text: {},
      };
      edge.startMarker = structuredClone(marker);
      edge.endMarker = marker;
    }
  }
  for (const definition of library.definitions) {
    if (definition.role === "port" && definition.parameters.angle)
      definition.parameters.angle.default = 45;
  }
  const packageDefinition = (name: string) =>
    name.replace("harness.symbols/", `${library.id}/`);
  for (const symbol of rules.symbols) {
    if (symbol.graphic)
      symbol.graphic.definition = packageDefinition(symbol.graphic.definition);
  }
  for (const edge of rules.edges) {
    for (const marker of [edge.startMarker, edge.endMarker]) {
      if (marker) marker.definition = packageDefinition(marker.definition);
    }
  }
  const candidatePalette = JSON.parse(palette);
  candidatePalette.groups[0].entries.push({
    id: "layout",
    label: "Arrange",
    icon: "layout",
    gesture: "action",
    command: "presentation.layout",
    parameters: {},
    inputs: [],
  });
  const resources = [
    { id: "symbols", content: JSON.stringify(library) },
    { id: "rules", content: JSON.stringify(rules) },
    { id: "palette", content: JSON.stringify(candidatePalette) },
  ];
  const kinds = ["symbolLibrary", "ruleSet", "palette"] as const;
  const input: PresentationInput = {
    root: "m14.routing@1",
    manifests: [
      {
        schemaVersion: 1,
        id: "m14.routing",
        version: "1",
        language: language.namespace,
        languageFingerprint: language.fingerprint,
        requires: PRESENTATION_CAPABILITIES,
        dependencies: [],
        resources: await Promise.all(
          resources.map(async (resource, i) => ({
            id: resource.id,
            kind: kinds[i],
            sha256: await sha256(resource.content),
          })),
        ),
      },
    ],
    resources,
  };
  await host.request("views/preparePresentation", input);
}
