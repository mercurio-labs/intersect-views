# What a project folder holds

A project is a folder of files. Which of those files belong to the project,
what kind each is, and the name the host knows each one by are decided in one
place: `intersect_view_host::project_files`. Every client asks; none decides.

## Asking

A client lists the folder, sends the listing as `workspace/files`, reads the
files the answer names and passes the sources to `workspace/analyze` under the
`uri` it was given.

```json
{"method": "workspace/files", "params": {"entries": [
  {"path": "model/vehicle.sysml", "bytes": 2210},
  {"path": ".views.json"},
  {"path": "node_modules/x/readme.md"}
]}}
```

The answer, abridged:

```json
{
  "files": [
    {"path": ".views.json", "uri": "file:///workspace/.views.json", "kind": "viewState"},
    {"path": "model/vehicle.sysml", "uri": "file:///workspace/model/vehicle.sysml", "kind": "source"}
  ],
  "ignoredFolders": [".git", "node_modules", "target", "dist"],
  "limits": {"entries": 4096, "sources": 256, "sourceBytes": 8388608},
  "rules": [{"kind": "source", "pattern": {"match": "extension", "value": "sysml"}, "budget": "source"}]
}
```

- **`path`** is relative to the project folder, with `/` between names.
- **`bytes`** is optional. A size is checked only when it is given.
- **A file that matches no rule, or sits in an ignored folder, is left out.**
  It is not an error.
- **`ignoredFolders`** lets a client that walks a disk skip those folders
  without listing them. Ask once with an empty listing to learn them.
- **A listing over a limit is refused whole,** with the same message whichever
  client asked.

## Names

A file's `uri` is `file:///workspace/` and its path, each segment encoded as
JavaScript's `encodeURIComponent` does. An element's durable key covers this
name, so two clients that name a file differently give one element two keys.
`project_files::workspace_uri` is the one implementation.

## Rules are data

`FileRules` holds a list of rules, the ignored folders and the limits. A rule
is a kind, a pattern (extension, suffix, name, or name in the project folder)
and the budget it counts against. The first rule that matches decides.

- The shared host builds its rules from the language definition's file
  extensions (kind `source`) and adds `viewState` (`.views.json` in the
  project folder) and `palette` (`*.palette.json`).
- A language host adds its own kinds by passing more rules to
  `FileRules::new`. Nothing else changes.

The numbers in `LIMITS` are the ones `workspace/analyze` enforces.
