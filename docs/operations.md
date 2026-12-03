# Shared host operations

| Request | Effect | Needs | Summary |
| --- | --- | --- | --- |
| `host/operations` | Read | Nothing | Lists the requests the host answers and describes their parameters and prerequisites. |
| `initialize` | Change | Language | Starts a protocol session and returns the language identity and host capabilities. |
| `intersect/inspect` | Read | Analysis | Returns an element’s class, stored values and source range. |
| `intersect/source` | Read | Analysis | Returns the text of the requested source URI. |
| `shutdown` | Change | Nothing | Clears the workspace and pending edits and returns a null acknowledgement. |
| `views/abortCommand` | Change | Nothing | Discards the pending edit if its token matches and acknowledges the request. |
| `views/catalog` | Read | Analysis | Lists the views available at the requested workspace revision. |
| `views/commitCommand` | Change | Analysis | Publishes the prepared edit after checking the buffer receipt and returns the new analysis. |
| `views/gridTargets` | Read | Analysis | Reports whether the selected grid tool can act on a cell or member. |
| `views/labelTargets` | Read | Analysis | Reports whether the selected label part can be edited. |
| `views/laneTargets` | Read | Analysis | Reports whether a step can be placed at the requested lane position. |
| `views/locate` | Read | Analysis | Finds the model element at a source position. |
| `views/notation` | Read | Language | Returns the active notation or null when none is defined. |
| `views/prepareCommand` | Change | Analysis | Returns a checked edit proposal and token or a command error. |
| `views/preparePresentation` | Change | Language | Installs a presentation on a freshly initialized host and returns its context and rule sets. |
| `views/rendering` | Read | Analysis | Returns the rendering selection for a view at the requested revision. |
| `views/ruleSets` | Read | Language | Lists the identifiers and labels of the language’s rule sets. |
| `views/scene` | Read | Analysis | Returns the scene for a view with the requested scope and palette. |
| `views/targets` | Read | Analysis | Lists the eligible target symbols for a tool in a view. |
| `workspace/analyze` | Change | Language | Analyzes the supplied buffers and returns diagnostics and project nodes for their revision. |
