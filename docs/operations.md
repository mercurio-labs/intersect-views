# Shared host operations

| Request | Effect | Stability | Needs | Summary |
| --- | --- | --- | --- | --- |
| `host/operations` | Read | Preview | Nothing | Lists the requests the host answers and describes their parameters and prerequisites. |
| `initialize` | Change | Preview | Language | Starts a protocol session and returns the language identity and host capabilities. |
| `intersect/inspect` | Read | Stable | Analysis | Returns an element’s class, stored values and source range. |
| `intersect/source` | Read | Stable | Analysis | Returns the text of the requested source URI. |
| `shutdown` | Change | Preview | Nothing | Clears the workspace and pending edits and returns a null acknowledgement. |
| `views/abortCommand` | Change | Preview | Nothing | Discards the pending edit if its token matches and acknowledges the request. |
| `views/catalog` | Read | Stable | Analysis | Lists the views available at the requested workspace revision. |
| `views/commitCommand` | Change | Preview | Analysis | Publishes the prepared edit after checking the buffer receipt and returns the new analysis. |
| `views/gridTargets` | Read | Preview | Analysis | Reports whether the selected grid tool can act on a cell or member. |
| `views/labelTargets` | Read | Preview | Analysis | Reports whether the selected label part can be edited. |
| `views/laneTargets` | Read | Preview | Analysis | Reports whether a step can be placed at the requested lane position. |
| `views/locate` | Read | Preview | Analysis | Finds the model element at a source position. |
| `views/notation` | Read | Preview | Language | Returns the active notation or null when none is defined. |
| `views/prepareCommand` | Change | Preview | Analysis | Returns a checked edit proposal and token or a command error. |
| `views/preparePresentation` | Change | Preview | Language | Installs a presentation on a freshly initialized host and returns its context and rule sets. |
| `views/rendering` | Read | Preview | Analysis | Returns the rendering selection for a view at the requested revision. |
| `views/ruleSets` | Read | Preview | Language | Lists the identifiers and labels of the language’s rule sets. |
| `views/scene` | Read | Stable | Analysis | Returns the scene for a view with the requested scope and palette. |
| `views/start` | Read | Preview | Analysis | Returns the scope a view starts with when its file names nothing: every named element for a table, the top-level ones for a graph. |
| `views/targets` | Read | Preview | Analysis | Lists the eligible target symbols for a tool in a view. |
| `workspace/analyze` | Change | Stable | Language | Analyzes the supplied buffers and returns diagnostics and project nodes for their revision. |
| `workspace/files` | Read | Stable | Language | Decides which files of a listed folder belong to the project, what kind each is and the name the host knows it by. |
