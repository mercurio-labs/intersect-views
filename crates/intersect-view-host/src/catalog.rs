//! Operation descriptions shared by language hosts and their clients.
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Effect {
    Read,
    Change,
    Stream,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stability {
    Stable,
    Preview,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Needs {
    Nothing,
    Language,
    Analysis,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Operation {
    pub name: &'static str,
    pub effect: Effect,
    pub stability: Stability,
    pub summary: &'static str,
    pub needs: Needs,
    pub params_schema: Option<&'static str>,
    pub feature: Option<&'static str>,
}

const INTERSECT_INSPECT: &str = r#"{
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "id"
  ]
}"#;

const INTERSECT_SOURCE: &str = r#"{
  "type": "object",
  "properties": {
    "uri": {
      "type": "string"
    },
    "revision": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "uri"
  ]
}"#;

const VIEWS_CATALOG: &str = r#"{
  "type": "object",
  "properties": {
    "revision": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "presentationFingerprint": {
      "type": "string"
    }
  },
  "required": [
    "revision"
  ]
}"#;

const VIEWS_SCENE: &str = r#"{
  "type": "object",
  "properties": {
    "revision": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "viewKey": {
      "type": "string"
    },
    "scope": {
      "type": [
        "object",
        "null"
      ],
      "required": [
        "schemaVersion",
        "ops"
      ],
      "properties": {
        "schemaVersion": {
          "type": "integer"
        },
        "ops": {
          "type": "array"
        }
      }
    },
    "palette": {
      "type": [
        "object",
        "null"
      ],
      "required": [
        "schemaVersion",
        "id",
        "label",
        "groups"
      ],
      "properties": {
        "schemaVersion": {
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "label": {
          "type": "string"
        },
        "groups": {
          "type": "array"
        }
      }
    },
    "presentationFingerprint": {
      "type": "string"
    }
  },
  "required": [
    "revision",
    "viewKey"
  ],
  "additionalProperties": false
}"#;

const WORKSPACE_ANALYZE: &str = r#"{
  "type": "object",
  "properties": {
    "revision": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "sources": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "uri": {
            "type": "string"
          },
          "text": {
            "type": "string"
          }
        },
        "required": [
          "uri",
          "text"
        ]
      }
    },
    "projectNodesOnly": {
      "type": "boolean",
      "default": false
    },
    "presentationFingerprint": {
      "type": "string"
    }
  },
  "required": [
    "revision",
    "sources"
  ],
  "additionalProperties": false
}"#;

// Each entry supplies both the public description and a case for exhaustive dispatch.
macro_rules! shared_requests {
    ($( $case:ident, $name:literal, $effect:ident, $needs:ident, $summary:literal, $schema:expr; )*) => {
        pub(super) enum Method { $( $case, )* }
        impl Method {
            pub(super) fn named(name: &str) -> Result<Self, String> {
                match name {
                    $( $name => Ok(Self::$case), )*
                    _ => Err(format!("Unsupported language method: {name}")),
                }
            }
        }

        pub fn operations() -> &'static [Operation] {
            &[$( Operation {
                name: $name, effect: Effect::$effect, stability: Stability::Stable,
                summary: $summary, needs: Needs::$needs, params_schema: $schema, feature: None,
            }, )*]
        }
    };
}

shared_requests! {
    HostOperations, "host/operations", Read, Nothing,
        "Lists the requests the host answers and describes their parameters and prerequisites.", None;
    Initialize, "initialize", Change, Language,
        "Starts a protocol session and returns the language identity and host capabilities.", None;
    IntersectInspect, "intersect/inspect", Read, Analysis,
        "Returns an element’s class, stored values and source range.", Some(INTERSECT_INSPECT);
    IntersectSource, "intersect/source", Read, Analysis,
        "Returns the text of the requested source URI.", Some(INTERSECT_SOURCE);
    Shutdown, "shutdown", Change, Nothing,
        "Clears the workspace and pending edits and returns a null acknowledgement.", None;
    ViewsAbortCommand, "views/abortCommand", Change, Nothing,
        "Discards the pending edit if its token matches and acknowledges the request.", None;
    ViewsCatalog, "views/catalog", Read, Analysis,
        "Lists the views available at the requested workspace revision.", Some(VIEWS_CATALOG);
    ViewsCommitCommand, "views/commitCommand", Change, Analysis,
        "Publishes the prepared edit after checking the buffer receipt and returns the new analysis.", None;
    ViewsGridTargets, "views/gridTargets", Read, Analysis,
        "Reports whether the selected grid tool can act on a cell or member.", None;
    ViewsLabelTargets, "views/labelTargets", Read, Analysis,
        "Reports whether the selected label part can be edited.", None;
    ViewsLaneTargets, "views/laneTargets", Read, Analysis,
        "Reports whether a step can be placed at the requested lane position.", None;
    ViewsLocate, "views/locate", Read, Analysis,
        "Finds the model element at a source position.", None;
    ViewsNotation, "views/notation", Read, Language,
        "Returns the active notation or null when none is defined.", None;
    ViewsPrepareCommand, "views/prepareCommand", Change, Analysis,
        "Returns a checked edit proposal and token or a command error.", None;
    ViewsPreparePresentation, "views/preparePresentation", Change, Language,
        "Installs a presentation on a freshly initialized host and returns its context and rule sets.", None;
    ViewsRendering, "views/rendering", Read, Analysis,
        "Returns the rendering selection for a view at the requested revision.", None;
    ViewsRuleSets, "views/ruleSets", Read, Language,
        "Lists the identifiers and labels of the language’s rule sets.", None;
    ViewsScene, "views/scene", Read, Analysis,
        "Returns the scene for a view with the requested scope and palette.", Some(VIEWS_SCENE);
    ViewsTargets, "views/targets", Read, Analysis,
        "Lists the eligible target symbols for a tool in a view.", None;
    WorkspaceAnalyze, "workspace/analyze", Change, Language,
        "Analyzes the supplied buffers and returns diagnostics and project nodes for their revision.", Some(WORKSPACE_ANALYZE);
}

/// Later layers override earlier entries of the same name.
pub fn merged(layers: &[&'static [Operation]]) -> Vec<&'static Operation> {
    let mut by_name = BTreeMap::new();
    for layer in layers {
        for entry in *layer {
            by_name.insert(entry.name, entry);
        }
    }
    by_name.into_values().collect()
}

pub fn to_json(operations: &[&Operation]) -> Value {
    json!(operations)
}
