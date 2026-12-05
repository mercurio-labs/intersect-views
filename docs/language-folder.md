# Language folders

A language folder is everything a page needs to offer one language, in a fixed
layout. Shared code is handed the folder and asks the language's host for
everything else, so shared code holds no table of languages: adding a language
to a Workbench is adding a folder.

```text
<id>/language.json   display text
<id>/host.wasm       the language's host, when it has one
<id>/starter/        the files of its starter project
<id>/tool.js         its tool, when it has one
```

## What is in the folder, and what the host answers

Facts about the language are the host's answers. Facts about one build of it,
which a page needs before any host is running, are in the folder.

| A page wants to know | Where it is |
| --- | --- |
| The language's id, name, namespace and fingerprint | The host's answer to `initialize` |
| Which files are the language's sources | `fileExtensions` in the answer to `initialize`; `workspace/files` for a listed folder |
| Which views a project has | `views/catalog` |
| What a view shows when its file names nothing | `views/start` |
| Which files a view command may change | The language's sources, as above |
| The card a catalog shows for the language | `language.json` |
| Whether the language has a tool, and what it is called | `tool` in `language.json` |
| The starter project | `starter/` |
| Which view a project opens with | `view` in `language.json`; the first in the catalog without it |

The folder's name is the language's id, and a host answers `initialize` with the
same id.

## `language.json`

```json
{
  "schema": 1,
  "name": "FMEA",
  "language": "FMEA",
  "description": "Edit risk ratings from the diagram and inspect the failure and action worksheets.",
  "starter": "FMEA Pump",
  "view": "structure"
}
```

- `schema` is 1.
- `name` is the title of the language's card, `language` what the language is
  called, and `description` one sentence about it.
- `starter` is the starter project's name.
- `view`, optional, is the key of the view a project opens with when it has one
  by that key.
- `tool`, present exactly when the folder has a `tool.js`, is the name a page
  puts on the control that opens the tool. It is here so that a page knows of
  the tool before loading it.
- `extensions`, for a language with no host only, lists the extensions of its
  source files. A language with a host leaves that to the host.

## `host.wasm`

A host built with `intersect_view_host::export_host!`. A folder that has one is
shown with views, through `mountSourceViews` in the Workbench bundle
(`npm run build:workbench`), which is given the host's address:

```ts
import { mountSourceViews } from "./workbench-views.js";

await mountSourceViews(place, {
  host: new URL("host.wasm", folder).href,
  view: manifest.view,
  sources,
  // ...the page's callbacks for source changes, analysis, selection and saving
});
```

The host module comes from the same site as the page: a host reads and rewrites
the project's sources.

A folder without a host is shown as source files beside its tool.

## `starter/`

Copied into a new project, file by file.

## `tool.js`

An ES module exporting `mount(place, context)`. `place` is the element to fill.
`context` has `getDocuments()`, giving `{ uri, path, text }` for each open
buffer, and `openDocument(uri, range)`. `mount` returns `refresh()`,
`invalidate()` and `dispose()`, which the page calls when the files change, when
their text changes, and when the tool is closed. A tool finds what it needs by
address from `import.meta.url`, and may use files beside the folders in the same
site.

## Where folders are built

This repository builds none. The example languages' folders, FMEA among them,
are built in
[intersect-lang-examples](https://github.com/mercurio-labs/intersect-lang-examples/blob/develop/web/languages/README.md).
