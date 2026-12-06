# Native OpenCode Search

Read this for native path handoff, unexpected search scope, glob patterns or special filenames.

## Resolve The Source Location

`repository_path` is relative to the repository worktree used for retrieval. Join those two once. It is not relative to the directory containing several repositories or the installed skill. Keep an already known local absolute source location intact. A `viking://` index URI or a language module/namespace is not a native filesystem path. If the current tool directory differs from the worktree, use absolute locations for the tool arguments below rather than guessing a relative prefix.

For example, with worktree `/work/orbit` and returned `repository_path="orbit/worker.py"`, the source is `/work/orbit/orbit/worker.py`. Repeated directory names here are valid: do not deduplicate names or add another `orbit/` prefix. The same resolution rule applies with a Windows worktree and its native path separator.

## Choose The Native Arguments

| Operation | Arguments for that source file | Boundary |
| --- | --- | --- |
| `read` | `filePath="/work/orbit/orbit/worker.py"` | The complete file location, with offset/limit when needed. |
| `grep` | `path="/work/orbit/orbit", include="/worker.py"` | An existing directory plus a separate file glob; the complete file location is not the directory argument. |

For a directory-wide search, set `grep.path` to the intended existing directory and choose or omit `include` according to the requested scope. On Windows, use native directory paths for `path` and keep `/worker.py` as the anchored include glob.

## Preserve The Search Boundary

For native source search, use relevant implementation paths when known. At repository root, exclude retrieval-generated `graphify-out/` and `.knowledge-graph/` artifacts unless the task concerns those artifacts: their JSON/cache can duplicate source symbols and contain oversized single-line records. This needs no index inspection and does not exclude actual source from the declared search scope.

OpenCode native `grep.path` is a directory; a file-valued path may silently search its parent. For exactly `src/worker.ts`, use `path="src", include="/worker.ts"`: the leading `/` anchors this glob to the search directory, not the filesystem root. Bare `include="worker.ts"` also matches nested same-name files. For glob-special filenames, prefer native read or shell `rg` with the explicit file argument. Check returned paths when the boundary matters. `grep.include` is one glob string: use `*.{ts,tsx}`, not `*.ts,*.tsx`, for several extensions.

The relative `path="src"` example assumes the tool is already in the repository worktree. A nonexistent path can also fall back to its parent: a nonexistent module-like path at the root can search the whole repository, while a nonexistent parent directory can produce an execution error. A successful tool status therefore does not establish the intended scope. If a search errors or returns unexpected paths, reuse a known source location or inspect the directory boundary before retrying a different pattern. An empty result supports absence only within a confirmed, successfully searched scope.
