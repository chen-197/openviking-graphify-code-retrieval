#!/usr/bin/env python3
"""Tree-sitter-first bounded structural navigation (with zero-dependency lexical fallback)."""

from __future__ import annotations

import argparse
import importlib
import json
from pathlib import Path
import re
import stat as stat_module
import subprocess
import time


EXTENSIONS = {
    ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".ts": "typescript", ".tsx": "typescript", ".mts": "typescript", ".cts": "typescript",
    ".rs": "rust", ".go": "go", ".java": "java", ".kt": "kotlin", ".kts": "kotlin",
    ".cs": "csharp", ".php": "php", ".rb": "ruby", ".swift": "swift",
    ".scala": "scala", ".lua": "lua", ".vue": "vue", ".svelte": "svelte",
    ".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp",
    ".hh": "cpp", ".hpp": "cpp", ".cu": "cuda", ".cuh": "cuda",
    ".proto": "protobuf", ".sql": "sql", ".graphql": "graphql", ".gql": "graphql",
    ".sh": "shell", ".bash": "shell", ".ps1": "powershell", ".tf": "terraform",
}

_TS_GRAMMARS: dict[str, tuple[str, str]] = {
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
    ".c": ("tree_sitter_c", "language"),
    ".h": ("tree_sitter_cpp", "language"),
    ".cc": ("tree_sitter_cpp", "language"),
    ".cpp": ("tree_sitter_cpp", "language"),
    ".cxx": ("tree_sitter_cpp", "language"),
    ".hh": ("tree_sitter_cpp", "language"),
    ".hpp": ("tree_sitter_cpp", "language"),
    ".cu": ("tree_sitter_cpp", "language"),
    ".cuh": ("tree_sitter_cpp", "language"),
}

_TS_PARSERS: dict[str, object] = {}
_TS_RUNTIME: tuple[object, object] | None | bool = False
_SFC_EXTS = {".vue", ".svelte"}
_CPP_FAMILY_EXTS = {".c", ".h", ".cc", ".cpp", ".cxx", ".hh", ".hpp", ".cu", ".cuh"}
_SFC_SCRIPT_RE = re.compile(r"<script\b([^>]*)>([\s\S]*?)</script>", re.I)
_SFC_LANG_RE = re.compile(r"""lang\s*=\s*["']([^"']+)["']""", re.I)

MAX_FILES = 300
MAX_FILE_BYTES = 500_000
MAX_TOTAL_BYTES = 8_000_000

DEFINITION_PATTERNS = [
    re.compile(r"^\s*(?:(?:export|default|public|private|protected|internal|open|sealed|data|final|abstract|static|partial|readonly|indirect|actual|expect|pub(?:\([^)]*\))?)\s+)*(?:class|interface|type|typealias|enum(?:\s+class)?|struct|trait|protocol|record|delegate|union|object|module|message|service|input|scalar)\s+([A-Za-z_$][\w$]*)"),
    re.compile(r"^\s*(?:(?:export|public|private|protected|internal|static|async|local|pub(?:\([^)]*\))?)\s+)*(?:function|fn|fun|def)\s+([A-Za-z_$][\w$-]*)"),
    re.compile(r"^\s*(?:rpc)\s+([A-Za-z_$][\w$]*)\s*\("),
    re.compile(r"^\s*(?:CREATE(?:\s+OR\s+REPLACE)?(?:\s+TEMP(?:ORARY)?)?\s+(?:TABLE|VIEW|MATERIALIZED\s+VIEW|FUNCTION|PROCEDURE|INDEX|TYPE|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?)(?:[A-Za-z_][\w]*\.)?([A-Za-z_][\w$]*)"),
    re.compile(r"^\s*(?:resource|data)\s+\"[^\"]+\"\s+\"([A-Za-z_][\w-]*)\""),
    re.compile(r"^\s*(?:module|variable|output)\s+\"([A-Za-z_][\w-]*)\""),
    re.compile(r"^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[=:]"),
    re.compile(r"^\s*(?:public|private|protected|static|final|abstract|synchronized|native|inline|extern|constexpr|virtual|override|suspend|fun|data\s+)*\s*(?:[\w:<>,?*&\[\]]+\s+)+(?:[A-Za-z_$][\w$]*::)*([A-Za-z_$~][\w$]*)\s*\("),
    re.compile(r"^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)\s*\("),
]
IMPORT_PATTERN = re.compile(r"^\s*(?:import\b|export\s+.+\s+from\b|use\b|#\s*include\b|package\b|require\s*\(|source\s*=)")
TEST_PATH = re.compile(r"(?:^|/)(?:tests?|specs?|unit_tests)(?:/|$)|(?:^|[_.-])(?:test|spec)(?:[_.-]|$)", re.I)
INTEGRATION_PATH = re.compile(r"(?:^|/)(?:integration|e2e|system)(?:[_-]?tests?)?(?:/|$)", re.I)
UNIT_PATH = re.compile(r"(?:^|/)(?:unit|unit_tests)(?:/|$)", re.I)

_CONTAINER_NODE_TYPES = {
    "class_declaration", "class_definition", "class_specifier", "class",
    "struct_item", "struct_specifier", "interface_declaration", "trait_item",
    "enum_item", "enum_declaration", "enum_specifier", "protocol_declaration",
    "object_definition", "object_declaration", "module", "namespace_definition",
    "namespace_declaration", "impl_item",
}
_DEFINITION_NODE_TYPES = _CONTAINER_NODE_TYPES | {
    "function_declaration", "function_definition", "function_item",
    "method_definition", "method_declaration", "function_signature_item",
    "type_alias_declaration", "type_item", "type_spec",
    "delegate_declaration", "record_declaration", "method", "singleton_method",
    "function_statement",
}
_FUNCTION_VALUE_TYPES = {"arrow_function", "function_expression", "function", "generator_function"}
_IMPORT_NODE_TYPES = {
    "import_statement", "import_declaration", "use_declaration",
    "preproc_include", "using_directive", "namespace_use_declaration", "import",
}
_SKIP_TEXT_NODE_TYPES = {
    "comment", "line_comment", "block_comment", "string", "string_literal",
    "interpreted_string_literal", "raw_string_literal", "char_literal",
    "template_string", "string_fragment", "string_content", "heredoc_body",
}
_IDENT_NODE_TYPES = {
    "identifier", "type_identifier", "field_identifier", "property_identifier",
    "shorthand_property_identifier", "shorthand_property_identifier_pattern",
    "simple_identifier", "constant", "name", "namespace_identifier",
}
_WRAPPER_DECLARATOR_TYPES = {
    "pointer_declarator", "reference_declarator", "function_declarator",
    "parenthesized_declarator", "array_declarator", "attributed_declarator",
}


def git_files(repo: Path) -> tuple[list[str], set[str]]:
    common = ["git", "-C", str(repo), "ls-files", "-z"]
    tracked = subprocess.run(common + ["--cached"], check=True, capture_output=True).stdout.decode().split("\0")
    untracked = subprocess.run(common + ["--others", "--exclude-standard"], check=True, capture_output=True).stdout.decode().split("\0")
    files = sorted({value for value in tracked + untracked if Path(value).suffix.lower() in EXTENSIONS})
    return files, set(untracked)


def in_scope(value: str, scopes: list[str]) -> bool:
    if not scopes or scopes == ["."]:
        return True
    normalized = value.replace("\\", "/")
    return any(normalized == scope.rstrip("/") or normalized.startswith(scope.rstrip("/") + "/") for scope in scopes)


def common_prefix(left: str, right: str) -> int:
    a, b = left.lower().split("/"), right.lower().split("/")
    count = 0
    while count < len(a) and count < len(b) and a[count] == b[count]:
        count += 1
    return count


def source_stem(value: str) -> str:
    name = Path(value).name.lower()
    name = re.sub(r"\.(?:test|spec)(?=\.)", "", name)
    name = re.sub(r"^test[_-]?", "", name)
    return name.split(".", 1)[0]


def definition_name(line: str) -> str | None:
    for pattern in DEFINITION_PATTERNS:
        match = pattern.search(line)
        if match:
            return match.group(1)
    return None


def _get_ts_parser(ext: str):
    global _TS_RUNTIME
    if ext in _TS_PARSERS:
        return _TS_PARSERS[ext]
    spec = _TS_GRAMMARS.get(ext)
    if spec is None:
        return None
    if _TS_RUNTIME is False:
        try:
            from tree_sitter import Language, Parser

            _TS_RUNTIME = (Language, Parser)
        except ImportError:
            _TS_RUNTIME = None
    if _TS_RUNTIME is None:
        _TS_PARSERS[ext] = None
        return None
    Language, Parser = _TS_RUNTIME  # type: ignore[misc]
    try:
        mod = importlib.import_module(spec[0])
        lang_fn = getattr(mod, spec[1], None) or getattr(mod, "language", None)
        if lang_fn is None:
            _TS_PARSERS[ext] = None
            return None
        parser = Parser(Language(lang_fn()))
    except (ImportError, AttributeError, TypeError):
        _TS_PARSERS[ext] = None
        return None
    _TS_PARSERS[ext] = parser
    return parser


def _mask_sfc_to_script(text: str) -> tuple[bytes, str] | None:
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
    return "".join(chars).encode("utf-8", errors="replace").replace(b"\x00", b" "), script_ext


def _node_text(node, source_bytes: bytes) -> str:
    return source_bytes[node.start_byte:node.end_byte].decode("utf-8", errors="replace")


def _extract_leaf_name(node, source_bytes: bytes) -> str | None:
    if node is None:
        return None
    if node.type in _IDENT_NODE_TYPES:
        return _node_text(node, source_bytes).strip()
    if node.type == "qualified_identifier":
        # Take the rightmost declared name (`Cls::work` -> `work`).
        for child in reversed(node.children):
            name = _extract_leaf_name(child, source_bytes)
            if name:
                return name
        return None
    if node.type in _WRAPPER_DECLARATOR_TYPES or node.type in {"scope_resolution", "scoped_identifier", "scoped_type_identifier", "generic_type", "user_type"}:
        decl = node.child_by_field_name("declarator") or node.child_by_field_name("name")
        if decl is not None:
            return _extract_leaf_name(decl, source_bytes)
        for child in node.children:
            if child.type in _IDENT_NODE_TYPES or child.type in _WRAPPER_DECLARATOR_TYPES or child.type == "qualified_identifier":
                name = _extract_leaf_name(child, source_bytes)
                if name:
                    return name
    return None


def _extract_declared_name(node, source_bytes: bytes) -> str | None:
    ntype = node.type
    if ntype == "impl_item":
        target = node.child_by_field_name("type")
        if target is not None:
            return _extract_leaf_name(target, source_bytes)
    if ntype == "variable_declarator":
        name_node = node.child_by_field_name("name")
        val_node = node.child_by_field_name("value")
        if name_node is not None and val_node is not None and val_node.type in _FUNCTION_VALUE_TYPES:
            return _extract_leaf_name(name_node, source_bytes)
        return None
    name_node = node.child_by_field_name("name")
    if name_node is not None:
        name = _extract_leaf_name(name_node, source_bytes)
        if name:
            return name
    decl_node = node.child_by_field_name("declarator")
    if decl_node is not None:
        name = _extract_leaf_name(decl_node, source_bytes)
        if name:
            return name
    if ntype in _DEFINITION_NODE_TYPES:
        for child in node.children:
            if child.type in _IDENT_NODE_TYPES:
                return _node_text(child, source_bytes).strip()
    return None


def _is_import_node(node) -> bool:
    if node.type in _IMPORT_NODE_TYPES:
        return True
    return node.type == "export_statement" and node.child_by_field_name("source") is not None


def _extract_ast_candidates(
    parser,
    source_bytes: bytes,
    lines: list[str],
    relative: str,
    ext: str,
    language: str,
    is_test: bool,
    source_kind: str,
    symbol_set: set[str],
    results: dict[str, dict[str, list[dict]]],
    limit: int,
) -> None:
    tree = parser.parse(source_bytes)
    seen_defs: set[tuple[str, int]] = set()
    seen_imports: set[tuple[str, int]] = set()
    seen_refs: set[tuple[str, int]] = set()
    error_lines: set[int] = set()
    containers: list[str] = []

    def emit(symbol: str, group: str, line_no: int, end_line: int | None, node_kind: str | None, parse_mode: str) -> None:
        rows = results[symbol][group]
        if len(rows) >= limit * 4:
            return
        line_text = lines[line_no - 1].strip()[:240] if 1 <= line_no <= len(lines) else ""
        entry = {
            "path": relative,
            "line": line_no,
            "content": line_text,
            "language": language,
            "source": source_kind,
            "candidate_type": f"structural-{group.rstrip('s')}",
            "parse_mode": parse_mode,
        }
        if end_line is not None and end_line >= line_no:
            entry["end_line"] = end_line
        if node_kind:
            entry["node_kind"] = node_kind
        if containers:
            entry["container"] = "::".join(containers)
        rows.append(entry)

    def walk(node, inside_import: bool = False) -> None:
        ntype = node.type
        if ntype in _SKIP_TEXT_NODE_TYPES:
            return
        if ntype == "ERROR":
            for ln in range(node.start_point[0] + 1, node.end_point[0] + 2):
                error_lines.add(ln)

        now_import = inside_import or _is_import_node(node)
        pushed_container = False

        if ntype in _DEFINITION_NODE_TYPES or ntype == "variable_declarator":
            declared = _extract_declared_name(node, source_bytes)
            if declared:
                line_no = node.start_point[0] + 1
                end_no = node.end_point[0] + 1
                if declared in symbol_set and (declared, line_no) not in seen_defs:
                    seen_defs.add((declared, line_no))
                    emit(declared, "definitions", line_no, end_no, ntype, "tree-sitter-ast")
                if ntype in _CONTAINER_NODE_TYPES:
                    containers.append(declared)
                    pushed_container = True

        if ntype in _IDENT_NODE_TYPES:
            ident = _node_text(node, source_bytes).strip()
            if ident in symbol_set:
                line_no = node.start_point[0] + 1
                if (ident, line_no) not in seen_defs:
                    if now_import:
                        if (ident, line_no) not in seen_imports:
                            seen_imports.add((ident, line_no))
                            emit(ident, "imports", line_no, line_no, ntype, "tree-sitter-ast")
                    elif (ident, line_no) not in seen_refs and (ident, line_no) not in seen_imports:
                        seen_refs.add((ident, line_no))
                        group = "test_references" if is_test else "references"
                        emit(ident, group, line_no, line_no, ntype, "tree-sitter-ast")

        for child in node.children:
            walk(child, now_import)

        if pushed_container:
            containers.pop()

    walk(tree.root_node, False)

    # C/C++/CUDA macro-decorated declarations inside ERROR spans fall back safely to line regexes.
    if ext in _CPP_FAMILY_EXTS and error_lines:
        for line_no in sorted(error_lines):
            if not (1 <= line_no <= len(lines)):
                continue
            line_text = lines[line_no - 1]
            declared = definition_name(line_text)
            if declared and declared in symbol_set and (declared, line_no) not in seen_defs:
                seen_defs.add((declared, line_no))
                emit(declared, "definitions", line_no, line_no, None, "lexical-fallback")
                rows_ref = results[declared]["test_references" if is_test else "references"]
                rows_ref[:] = [r for r in rows_ref if not (r["path"] == relative and r["line"] == line_no)]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True)
    parser.add_argument("--symbol", action="append", required=True)
    parser.add_argument("--path", action="append", default=[])
    parser.add_argument("--limit", type=int, default=5)
    args = parser.parse_args()

    started = time.perf_counter()
    repo = Path(args.repo).resolve()
    symbols = list(dict.fromkeys(value.strip() for value in args.symbol if value.strip()))
    symbol_set = set(symbols)
    symbol_patterns = [re.compile(rf"(?<![\w$]){re.escape(symbol)}(?![\w$])") for symbol in symbols]
    scopes = list(dict.fromkeys(value.replace("\\", "/").removeprefix("./") or "." for value in args.path)) or ["."]
    limit = max(1, min(args.limit, 8))
    files, untracked = git_files(repo)
    files = [value for value in files if in_scope(value, scopes)]
    selected = files[:MAX_FILES]
    skipped = [{"path": value, "reason": f"{MAX_FILES}-file limit reached"} for value in files[MAX_FILES:MAX_FILES + 20]]
    results = {
        symbol: {"definitions": [], "imports": [], "references": [], "test_references": []}
        for symbol in symbols
    }
    language_files: dict[str, int] = {}
    parsed_files = 0
    ast_files_parsed = 0
    lexical_files_parsed = 0
    parsed_bytes = 0
    parse_errors = []

    for relative in selected:
        target = (repo / relative).resolve()
        if repo != target and repo not in target.parents:
            skipped.append({"path": relative, "reason": "path escapes repository"})
            continue
        try:
            info = target.lstat()
            if not stat_module.S_ISREG(info.st_mode):
                skipped.append({"path": relative, "reason": "not a regular non-symlink file"})
                continue
            if info.st_size > MAX_FILE_BYTES:
                skipped.append({"path": relative, "reason": f"{MAX_FILE_BYTES}-byte file limit exceeded"})
                continue
            if parsed_bytes + info.st_size > MAX_TOTAL_BYTES:
                skipped.append({"path": relative, "reason": f"{MAX_TOTAL_BYTES}-byte total limit exceeded"})
                continue
            text = target.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError) as error:
            if len(parse_errors) < 20:
                parse_errors.append({"path": relative, "error": f"{type(error).__name__}: {error}"})
            continue

        ext = target.suffix.lower()
        language = EXTENSIONS[ext]
        language_files[language] = language_files.get(language, 0) + 1
        parsed_files += 1
        parsed_bytes += info.st_size
        source_kind = "untracked" if relative in untracked else "tracked"
        is_test = bool(TEST_PATH.search(relative.replace("\\", "/")))

        ts_parser = None
        ast_bytes = None
        if ext in _SFC_EXTS:
            masked = _mask_sfc_to_script(text)
            if masked is not None:
                ast_bytes, script_ext = masked
                ts_parser = _get_ts_parser(script_ext)
        elif ext in _TS_GRAMMARS:
            ts_parser = _get_ts_parser(ext)
            if ts_parser is not None:
                ast_bytes = text.encode("utf-8", errors="replace").replace(b"\x00", b" ")

        if ts_parser is not None:
            ast_files_parsed += 1
        else:
            lexical_files_parsed += 1

        # Skip expensive AST parsing or line regex scanning if none of the symbols occur in text.
        if not any(sym in text for sym in symbols):
            continue

        lines = text.splitlines()
        if ts_parser is not None and ast_bytes is not None:
            _extract_ast_candidates(
                ts_parser, ast_bytes, lines, relative, ext, language,
                is_test, source_kind, symbol_set, results, limit,
            )
            continue

        for line_number, line in enumerate(lines, 1):
            matched_symbols = [
                symbol for symbol, pat in zip(symbols, symbol_patterns)
                if pat.search(line)
            ]
            if not matched_symbols:
                continue
            declared = definition_name(line)
            is_import = bool(IMPORT_PATTERN.search(line))
            for symbol in matched_symbols:
                group = "definitions" if declared == symbol else "imports" if is_import else "test_references" if is_test else "references"
                rows = results[symbol][group]
                if len(rows) >= limit * 4:
                    continue
                rows.append({
                    "path": relative,
                    "line": line_number,
                    "content": line.strip()[:240],
                    "language": language,
                    "source": source_kind,
                    "candidate_type": f"structural-{group.rstrip('s')}",
                    "parse_mode": "lexical-fallback",
                })

    for symbol, groups in results.items():
        definition_paths = [row["path"] for row in groups["definitions"]]
        for row in groups["test_references"]:
            nearest = sorted(definition_paths, key=lambda value: (-common_prefix(row["path"], value), value))[:1]
            direct_call = bool(re.search(rf"(?:\b{re.escape(symbol)}\s*\(|\.{re.escape(symbol)}\s*\()", row["content"]))
            score = 100 + (35 if direct_call else 0)
            if nearest:
                score += 35 if source_stem(nearest[0]) == source_stem(row["path"]) else 0
                score += min(20, common_prefix(row["path"], nearest[0]) * 4)
            score += 15 if UNIT_PATH.search(row["path"]) else 0
            score -= 20 if INTEGRATION_PATH.search(row["path"]) else 0
            row["direct_test_score"] = score
            row["directness"] = "direct-call" if direct_call else "symbol-reference"
            row["nearest_definition"] = nearest[0] if nearest else None
        groups["test_references"].sort(key=lambda row: (-row["direct_test_score"], row["path"], row["line"]))
        for key in groups:
            groups[key] = groups[key][:limit]

    parser_kind = (
        "bounded-structural-ast"
        if ast_files_parsed > 0 and lexical_files_parsed == 0
        else "bounded-structural-ast-hybrid"
        if ast_files_parsed > 0
        else "bounded-structural-lexical"
    )
    print(json.dumps({
        "parser_kind": parser_kind,
        "ast_files_parsed": ast_files_parsed,
        "lexical_files_parsed": lexical_files_parsed,
        "symbols": [{"symbol": symbol, **results[symbol]} for symbol in symbols],
        "scope": scopes,
        "languages": language_files,
        "source_files_discovered": len(files),
        "source_files_parsed": parsed_files,
        "source_bytes_parsed": parsed_bytes,
        "elapsed_ms": round((time.perf_counter() - started) * 1000, 1),
        "limits": {"files": MAX_FILES, "file_bytes": MAX_FILE_BYTES, "total_bytes": MAX_TOTAL_BYTES},
        "parse_errors": parse_errors,
        "skipped": skipped[:20],
        "scope_complete": not skipped and not parse_errors,
        "evidence_boundary": "Structural rows are syntax-shaped AST or lexical candidates, not a resolved call graph. Verify material relationships with OpenViking source windows.",
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
