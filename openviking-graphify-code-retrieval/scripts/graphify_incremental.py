#!/usr/bin/env python3
"""Run Graphify's changed-path rebuild with fail-closed ID and parse isolation checks."""

from __future__ import annotations

import ast
import contextlib
import importlib
import io
import json
import os
import re
import sys
import tokenize
from datetime import datetime, timezone
from pathlib import Path


_TREE_SITTER_PARSERS: dict[str, object] = {}
_TREE_SITTER_GRAMMARS: dict[str, tuple[str, str]] = {
    ".ts": ("tree_sitter_typescript", "language_typescript"),
    ".mts": ("tree_sitter_typescript", "language_typescript"),
    ".cts": ("tree_sitter_typescript", "language_typescript"),
    ".tsx": ("tree_sitter_typescript", "language_tsx"),
    ".js": ("tree_sitter_javascript", "language"),
    ".jsx": ("tree_sitter_javascript", "language"),
    ".mjs": ("tree_sitter_javascript", "language"),
    ".cjs": ("tree_sitter_javascript", "language"),
    ".rs": ("tree_sitter_rust", "language"),
    ".go": ("tree_sitter_go", "language"),
    ".java": ("tree_sitter_java", "language"),
    ".cs": ("tree_sitter_c_sharp", "language"),
    ".kt": ("tree_sitter_kotlin", "language"),
    ".kts": ("tree_sitter_kotlin", "language"),
    ".php": ("tree_sitter_php", "language_php"),
    ".rb": ("tree_sitter_ruby", "language"),
    ".swift": ("tree_sitter_swift", "language"),
    ".scala": ("tree_sitter_scala", "language"),
    ".lua": ("tree_sitter_lua", "language"),
}
_CPP_EXTS = {".c", ".cc", ".cpp", ".cxx", ".h", ".hh", ".hpp", ".cu", ".cuh"}
_SFC_EXTS = {".vue", ".svelte"}
_SFC_SCRIPT_RE = re.compile(r"<script\b([^>]*)>([\s\S]*?)</script>", re.I)
_SFC_LANG_RE = re.compile(r"""lang\s*=\s*["']([^"']+)["']""", re.I)


def normalized(value: object) -> str:
    return str(value or "").replace("\\", "/").removeprefix("./")


def atomic_json(path: Path, value: object) -> None:
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def python_syntax_failures(repository: Path, changed: list[str]) -> dict[str, str]:
    """Preflight changed Python files because Graphify may recover invalid syntax."""
    failures: dict[str, str] = {}
    for item in changed:
        path = repository / item
        if path.suffix.lower() not in {".py", ".pyw"} or not path.is_file():
            continue
        try:
            with tokenize.open(path) as handle:
                ast.parse(handle.read(), filename=item)
        except (SyntaxError, UnicodeError) as error:
            line = getattr(error, "lineno", None)
            failures[item] = f"{type(error).__name__}: {error.msg if isinstance(error, SyntaxError) else error}" + (
                f" at line {line}" if line else ""
            )
    return failures


def _first_tree_sitter_error_line(root: object) -> int | None:
    stack = [root]
    while stack:
        node = stack.pop()
        if getattr(node, "type", None) == "ERROR" or getattr(node, "is_missing", False):
            point = getattr(node, "start_point", None)
            return int(point[0]) + 1 if point is not None else None
        if getattr(node, "has_error", False):
            children = getattr(node, "children", ())
            stack.extend(reversed(children))
    return None


def _get_tree_sitter_parser(ext: str):
    if ext in _TREE_SITTER_PARSERS:
        return _TREE_SITTER_PARSERS[ext]
    spec = _TREE_SITTER_GRAMMARS.get(ext)
    if spec is None:
        return None
    try:
        from tree_sitter import Language, Parser

        module = importlib.import_module(spec[0])
        lang_fn = getattr(module, spec[1], None) or getattr(module, "language", None)
        if lang_fn is None:
            _TREE_SITTER_PARSERS[ext] = None
            return None
        parser = Parser(Language(lang_fn()))
    except (ImportError, AttributeError, TypeError):
        _TREE_SITTER_PARSERS[ext] = None
        return None
    _TREE_SITTER_PARSERS[ext] = parser
    return parser


def _cpp_delimiter_failure(source: str) -> str | None:
    """Detect unclosed or mismatched brackets/parens/braces outside comments and literals."""
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {")": "(", "]": "[", "}": "{"}
    stack: list[tuple[str, int]] = []
    i = 0
    n = len(source)
    line = 1
    in_line_comment = False
    in_block_comment = False
    quote: str | None = None
    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""
        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
                line += 1
            i += 1
            continue
        if in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                i += 2
                continue
            if ch == "\n":
                line += 1
            i += 1
            continue
        if quote is not None:
            if ch == "\\":
                if nxt == "\n":
                    line += 1
                i += 2
                continue
            if ch == quote:
                quote = None
            elif ch == "\n":
                line += 1
            i += 1
            continue
        if ch == "/" and nxt == "/":
            in_line_comment = True
            i += 2
            continue
        if ch == "/" and nxt == "*":
            in_block_comment = True
            i += 2
            continue
        if ch in ('"', "'"):
            if ch == '"' and i >= 1 and source[i - 1] == "R":
                # C++ raw string literal: R"delim(...)delim"
                paren = source.find("(", i + 1)
                if paren != -1:
                    delim = source[i + 1 : paren]
                    if "\n" not in delim and ")" not in delim and len(delim) <= 16:
                        end_marker = ")" + delim + '"'
                        end_pos = source.find(end_marker, paren + 1)
                        if end_pos != -1:
                            line += source[i : end_pos + len(end_marker)].count("\n")
                            i = end_pos + len(end_marker)
                            continue
            quote = ch
            i += 1
            continue
        if ch == "\n":
            line += 1
        elif ch in pairs:
            stack.append((ch, line))
        elif ch in closing:
            if not stack:
                return f"CppDelimiterSyntaxError: unexpected '{ch}' at line {line}"
            top_ch, top_line = stack.pop()
            if top_ch != closing[ch]:
                return f"CppDelimiterSyntaxError: '{top_ch}' at line {top_line} closed by '{ch}' at line {line}"
        i += 1
    if stack:
        top_ch, top_line = stack[-1]
        return f"CppDelimiterSyntaxError: unclosed '{top_ch}' at line {top_line}"
    return None


def _mask_sfc_to_script(text: str) -> tuple[bytes, str] | None:
    """Blank everything outside Vue/Svelte <script> bodies while keeping newlines for exact line numbers."""
    matches = list(_SFC_SCRIPT_RE.finditer(text))
    if not matches:
        return None
    script_ext = ".js"
    chars = ["\n" if ch == "\n" else " " for ch in text]
    for match in matches:
        attrs = match.group(1) or ""
        lang_match = _SFC_LANG_RE.search(attrs)
        if lang_match:
            lang = lang_match.group(1).strip().lower()
            if lang == "tsx":
                script_ext = ".tsx"
            elif lang in {"ts", "typescript"} and script_ext != ".tsx":
                script_ext = ".ts"
        start, end = match.span(2)
        chars[start:end] = list(text[start:end])
    masked = "".join(chars).encode("utf-8", errors="replace").replace(b"\x00", b" ")
    return masked, script_ext


def tree_sitter_syntax_failures(repository: Path, changed: list[str]) -> dict[str, str]:
    """Preflight changed non-Python files via bundled tree-sitter grammars, SFC masking, or C/C++/CUDA delimiter balance."""
    failures: dict[str, str] = {}
    for item in changed:
        path = repository / item
        if not path.is_file():
            continue
        ext = path.suffix.lower()
        if ext in _TREE_SITTER_GRAMMARS:
            parser = _get_tree_sitter_parser(ext)
            if parser is None:
                continue
            raw = path.read_bytes().replace(b"\x00", b" ")
            tree = parser.parse(raw)
            if getattr(tree.root_node, "has_error", False):
                err_line = _first_tree_sitter_error_line(tree.root_node)
                if err_line is not None:
                    failures[item] = f"TreeSitterSyntaxError ({ext}) at line {err_line}"
        elif ext in _SFC_EXTS:
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError as error:
                failures[item] = f"ReadError: {error}"
                continue
            masked_pair = _mask_sfc_to_script(text)
            if masked_pair is None:
                continue
            masked_bytes, script_ext = masked_pair
            parser = _get_tree_sitter_parser(script_ext)
            if parser is None:
                continue
            tree = parser.parse(masked_bytes)
            if getattr(tree.root_node, "has_error", False):
                err_line = _first_tree_sitter_error_line(tree.root_node)
                if err_line is not None:
                    failures[item] = f"TreeSitterSyntaxError ({ext}:{script_ext}) at line {err_line}"
        elif ext in _CPP_EXTS:
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError as error:
                failures[item] = f"ReadError: {error}"
                continue
            delim_err = _cpp_delimiter_failure(text)
            if delim_err:
                failures[item] = delim_err
    return failures


def main() -> int:
    repository = Path(os.environ["OV_GRAPH_REPOSITORY"]).resolve()
    changed = [normalized(item) for item in json.loads(os.environ["OV_GRAPH_CHANGED_PATHS"])]
    if not changed or any(not item or item.startswith("/") or ".." in Path(item).parts for item in changed):
        raise ValueError("changed paths must be non-empty safe repository-relative paths")
    graph_path = repository / "graphify-out" / "graph.json"
    before = json.loads(graph_path.read_text(encoding="utf-8"))
    changed_set = set(changed)
    syntax_failures = python_syntax_failures(repository, changed)
    for item, reason in tree_sitter_syntax_failures(repository, changed).items():
        syntax_failures.setdefault(item, reason)
    unchanged_ids = {
        str(node.get("id"))
        for node in before.get("nodes", [])
        if node.get("id") and normalized(node.get("source_file")) not in changed_set
    }

    from graphify.watch import _rebuild_code

    stdout, stderr = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        ok = _rebuild_code(
            repository,
            changed_paths=[repository / item for item in changed],
            no_cluster=True,
            block_on_lock=True,
        )
    output = (stdout.getvalue() + stderr.getvalue()).strip()
    if output:
        print(output, file=sys.stderr)
    if not ok:
        print("OV_GRAPH_INCREMENTAL_RESULT=" + json.dumps({"ok": False, "reason": "GRAPHIFY_INCREMENTAL_FAILED"}))
        return 1

    after = json.loads(graph_path.read_text(encoding="utf-8"))
    after_ids = {str(node.get("id")) for node in after.get("nodes", []) if node.get("id")}
    lost_unchanged = sorted(unchanged_ids - after_ids)
    if lost_unchanged:
        atomic_json(graph_path, before)
        print("OV_GRAPH_INCREMENTAL_RESULT=" + json.dumps({
            "ok": False,
            "reason": "UNCHANGED_NODE_ID_STABILITY_VIOLATION",
            "lost_unchanged_ids": lost_unchanged[:20],
        }))
        return 1

    failed: list[str] = list(syntax_failures)
    for item in changed:
        escaped = re.escape(item)
        if re.search(escaped + r" \((?:first error at line \d+|syntax error), (?:no symbols extracted|\d+ symbol\(s\) extracted)\)", output, re.I):
            if item not in failed:
                failed.append(item)
    if failed:
        failed_set = set(failed)
        removed_ids = {
            str(node.get("id")) for node in after.get("nodes", [])
            if normalized(node.get("source_file")) in failed_set and node.get("id")
        }
        after["nodes"] = [
            node for node in after.get("nodes", [])
            if normalized(node.get("source_file")) not in failed_set
        ]
        after["links"] = [
            edge for edge in after.get("links", after.get("edges", []))
            if str(edge.get("source")) not in removed_ids
            and str(edge.get("target")) not in removed_ids
            and normalized(edge.get("source_file")) not in failed_set
        ]
        after.pop("edges", None)
        manifest_path = graph_path.with_name("manifest.json")
        if manifest_path.exists():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            for item in failed:
                manifest.pop(item, None)
            atomic_json(manifest_path, manifest)
        log_path = graph_path.with_name("update-errors.jsonl")
        with log_path.open("a", encoding="utf-8") as handle:
            for item in failed:
                failed_path = repository / item
                handle.write(json.dumps({
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "file": item,
                    "error": syntax_failures.get(item, "graphify_reported_parse_error"),
                    "action": "skipped_and_removed_from_query_graph",
                    "mtime_ms": failed_path.stat().st_mtime * 1000 if failed_path.exists() else None,
                }, ensure_ascii=False) + "\n")

    valid_ids = {str(node.get("id")) for node in after.get("nodes", []) if node.get("id")}
    links = after.get("links", after.get("edges", []))
    retained_links = [
        edge for edge in links
        if str(edge.get("source")) in valid_ids and str(edge.get("target")) in valid_ids
    ]
    dangling_links_pruned = len(links) - len(retained_links)
    if failed or dangling_links_pruned:
        after["links"] = retained_links
        after.pop("edges", None)
        atomic_json(graph_path, after)

    print("OV_GRAPH_INCREMENTAL_RESULT=" + json.dumps({
        "ok": True,
        "changed_paths": changed,
        "changed_count": len(changed),
        "failed_files": failed,
        "unchanged_ids_checked": len(unchanged_ids),
        "unchanged_ids_stable": len(unchanged_ids),
        "dangling_links_pruned": dangling_links_pruned,
        "error_log": "graphify-out/update-errors.jsonl" if failed else None,
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
