#!/usr/bin/env python3
"""Bounded Python AST symbol navigation for OpenViking-selected identifiers."""

import argparse
import ast
import json
import os
from pathlib import Path
import stat as stat_module
import subprocess
import sys

MAX_FILES = 10000
MAX_FILE_BYTES = 1_000_000
MAX_TOTAL_BYTES = 50_000_000


def git_files(repo: Path, extra: list[str]) -> tuple[list[str], set[str]]:
    common = ["git", "-C", str(repo), "ls-files", "-z"]
    tracked = subprocess.run(common + ["--cached"], check=True, capture_output=True).stdout.decode().split("\0")
    untracked = subprocess.run(
        common + ["--others", "--exclude-standard"], check=True, capture_output=True
    ).stdout.decode().split("\0")
    ignored = tuple(value for value in extra if value)
    files = sorted(
        {
            value
            for value in tracked + untracked
            if value.endswith(".py") and not any(value == prefix.rstrip("/") or value.startswith(prefix) for prefix in ignored)
        }
    )
    return files, set(untracked)


def in_scope(value: str, scopes: list[str]) -> bool:
    if not scopes or scopes == ["."]:
        return True
    normalized = value.replace("\\", "/")
    return any(normalized == scope.rstrip("/") or normalized.startswith(scope.rstrip("/") + "/") for scope in scopes)


def call_name(node: ast.AST) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return node.attr
    return None


def attribute_parts(node: ast.AST) -> list[str]:
    if isinstance(node, ast.Name):
        return [node.id]
    if isinstance(node, ast.Attribute):
        return [*attribute_parts(node.value), node.attr]
    return []


class SymbolVisitor(ast.NodeVisitor):
    def __init__(self, symbols: set[str], owners: set[str], path: str, source: str, lines: list[str], limit: int):
        self.symbols = symbols
        self.owners = owners
        self.path = path
        self.source = source
        self.lines = lines
        self.limit = limit
        self.stack: list[str] = []
        self.class_stack: list[str] = []
        self.alias_scopes: list[dict[str, tuple[str, str]]] = [{}]
        self.result = {
            name: {
                "definitions": [],
                "imports": [],
                "inheritance_candidates": [],
                "override_candidates": [],
                "call_candidates": [],
            }
            for name in symbols
        }

    def alias_target(self, name: str) -> tuple[str, str] | None:
        for scope in reversed(self.alias_scopes):
            if name in scope:
                return scope[name]
        return None

    def resolve_static(self, node: ast.AST) -> tuple[str | None, str | None]:
        parts = attribute_parts(node)
        if not parts:
            return None, None
        imported = self.alias_target(parts[0])
        if imported:
            target, resolution = imported
            if not target:
                return None, resolution
            return ".".join([target, *parts[1:]]), resolution
        if len(parts) == 1:
            return parts[0], "local-name"
        return None, None

    def add(self, symbol: str, group: str, node: ast.AST, **values) -> None:
        rows = self.result[symbol][group]
        if len(rows) >= self.limit:
            return
        line = int(getattr(node, "lineno", 0))
        rows.append(
            {
                "path": self.path,
                "line": line,
                "end_line": int(getattr(node, "end_lineno", line)),
                "content": self.lines[line - 1][:240] if 0 < line <= len(self.lines) else "",
                "source": self.source,
                **values,
            }
        )

    def definition(self, node: ast.AST, name: str, kind: str) -> None:
        direct_method = bool(self.class_stack and self.stack and self.stack[-1] == self.class_stack[-1])
        owner_allowed = not self.owners or not direct_method or self.class_stack[-1] in self.owners
        if name in self.symbols and owner_allowed:
            qualified = ".".join([*self.stack, name])
            self.add(name, "definitions", node, kind=kind, qualified_name=qualified, evidence_type="parser-definition")
        self.stack.append(name)
        local_scope: dict[str, tuple[str, str]] = {}
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            arguments = [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]
            for argument in arguments:
                local_scope[argument.arg] = ("", "shadowed-parameter")
            if node.args.vararg:
                local_scope[node.args.vararg.arg] = ("", "shadowed-parameter")
            if node.args.kwarg:
                local_scope[node.args.kwarg.arg] = ("", "shadowed-parameter")
        self.alias_scopes.append(local_scope)
        self.generic_visit(node)
        self.alias_scopes.pop()
        self.stack.pop()

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        bases = []
        for base in node.bases:
            name = call_name(base)
            static_target, static_resolution = self.resolve_static(base)
            try:
                expression = ast.unparse(base)
            except Exception:
                expression = name or ""
            bases.append(
                {
                    "expression": expression,
                    "static_target": static_target,
                    "static_resolution": static_resolution,
                }
            )
            matched = {
                symbol
                for symbol in self.symbols
                if name == symbol or (static_target and static_target.rsplit(".", 1)[-1] == symbol)
            }
            for symbol in matched:
                if self.owners and node.name not in self.owners:
                    continue
                self.add(
                    symbol,
                    "inheritance_candidates",
                    node,
                    derived=node.name,
                    base_expression=expression,
                    static_target=static_target,
                    static_resolution=static_resolution,
                    relation="inherits",
                    evidence_type="parser-inheritance",
                    static_target_resolved=bool(static_target),
                    runtime_target_resolved=False,
                )
        if bases and (not self.owners or node.name in self.owners):
            for child in node.body:
                if not isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)) or child.name not in self.symbols:
                    continue
                self.add(
                    child.name,
                    "override_candidates",
                    child,
                    derived_class=node.name,
                    method=child.name,
                    bases=bases,
                    evidence_type="parser-override-candidate",
                    static_override_confirmed=False,
                    runtime_dispatch_resolved=False,
                )
        self.class_stack.append(node.name)
        self.definition(node, node.name, "class")
        self.class_stack.pop()

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self.definition(node, node.name, "function")

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self.definition(node, node.name, "async-function")

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            local_name = alias.asname or alias.name.split(".", 1)[0]
            self.alias_scopes[-1][local_name] = (alias.name, "module-alias")
            candidates = {alias.name.rsplit(".", 1)[-1], local_name}
            for symbol in self.symbols.intersection(candidates):
                self.add(
                    symbol,
                    "imports",
                    node,
                    module=alias.name,
                    imported=alias.name,
                    local_name=local_name,
                    evidence_type="parser-import",
                )
        self.generic_visit(node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        for alias in node.names:
            local_name = alias.asname or alias.name
            target = ".".join(value for value in [node.module or "", alias.name] if value)
            self.alias_scopes[-1][local_name] = (target, "import-alias")
            candidates = {alias.name, local_name}
            for symbol in self.symbols.intersection(candidates):
                self.add(
                    symbol,
                    "imports",
                    node,
                    module=node.module or "",
                    imported=alias.name,
                    local_name=local_name,
                    evidence_type="parser-import",
                )
        self.generic_visit(node)

    def bind_assignment(self, target: ast.AST, value: ast.AST) -> None:
        if not isinstance(target, ast.Name):
            return
        static_target, _resolution = self.resolve_static(value)
        if static_target:
            self.alias_scopes[-1][target.id] = (static_target, "assignment-alias")
        else:
            self.alias_scopes[-1][target.id] = ("", "shadowed-assignment")

    def visit_Assign(self, node: ast.Assign) -> None:
        for target in node.targets:
            self.bind_assignment(target, node.value)
        self.generic_visit(node)

    def visit_AnnAssign(self, node: ast.AnnAssign) -> None:
        if node.value is not None:
            self.bind_assignment(node.target, node.value)
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> None:
        name = call_name(node.func)
        parts = attribute_parts(node.func)
        static_target = None
        static_resolution = None
        if parts:
            imported = self.alias_target(parts[0])
            if imported:
                target, resolution = imported
                static_resolution = resolution
                if target:
                    static_target = ".".join([target, *parts[1:]])
        matched = {
            symbol
            for symbol in self.symbols
            if name == symbol or (static_target and static_target.rsplit(".", 1)[-1] == symbol)
        }
        for symbol in matched:
            if self.owners and (not self.class_stack or self.class_stack[-1] not in self.owners):
                continue
            try:
                expression = ast.unparse(node.func)
            except Exception:
                expression = name or ""
            self.add(
                symbol,
                "call_candidates",
                node,
                expression=expression,
                called_name=name or "",
                enclosing=".".join(self.stack),
                static_target=static_target,
                static_resolution=static_resolution,
                evidence_type="parser-call-candidate",
                target_resolved=False,
            )
        self.generic_visit(node)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True)
    parser.add_argument("--symbol", action="append", required=True)
    parser.add_argument("--path", action="append", default=[])
    parser.add_argument("--owner", action="append", default=[])
    parser.add_argument("--test-file", action="append", default=[])
    parser.add_argument("--limit", type=int, default=5)
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    symbols = list(dict.fromkeys(value.strip() for value in args.symbol if value.strip()))
    owners = set(value.strip() for value in args.owner if value.strip())
    test_files = list(dict.fromkeys(
        value.replace("\\", "/").removeprefix("./") for value in args.test_file if value.strip()
    ))
    scopes = list(dict.fromkeys([
        *(value.replace("\\", "/").removeprefix("./") or "." for value in args.path),
        *test_files,
    ]))
    ignore = [value.strip().removeprefix("./") for value in os.getenv(
        "OPENVIKING_FRESHNESS_IGNORE", ".knowledge-graph/,graphify-out/"
    ).split(",")]
    files, untracked = git_files(repo, ignore)
    files = [value for value in files if in_scope(value, scopes)]
    missing_test_files = [value for value in test_files if value not in files]
    selected = files[:MAX_FILES]
    skipped = [
        *({"path": value, "reason": "requested test file was not discovered"} for value in missing_test_files),
        *({"path": value, "reason": f"{MAX_FILES}-file limit reached"} for value in files[MAX_FILES:]),
    ]
    merged = {
        name: {
            "definitions": [],
            "imports": [],
            "inheritance_candidates": [],
            "override_candidates": [],
            "call_candidates": [],
        }
        for name in symbols
    }
    parse_errors = []
    parsed_files = 0
    parsed_bytes = 0
    top_level_tests = []

    for relative in selected:
        target = (repo / relative).resolve()
        if repo != target and repo not in target.parents:
            skipped.append({"path": relative, "reason": "path escapes repository"})
            continue
        try:
            stat = target.lstat()
            if not stat_module.S_ISREG(stat.st_mode):
                skipped.append({"path": relative, "reason": "not a regular non-symlink file"})
                continue
            if stat.st_size > MAX_FILE_BYTES:
                skipped.append({"path": relative, "reason": f"{MAX_FILE_BYTES}-byte file limit exceeded"})
                continue
            if parsed_bytes + stat.st_size > MAX_TOTAL_BYTES:
                skipped.append({"path": relative, "reason": f"{MAX_TOTAL_BYTES}-byte total limit exceeded"})
                continue
            text = target.read_text(encoding="utf-8-sig")
            tree = ast.parse(text, filename=relative)
        except (OSError, UnicodeError, SyntaxError) as error:
            if len(parse_errors) < 20:
                parse_errors.append({"path": relative, "error": f"{type(error).__name__}: {error}"})
            continue
        source_lines = text.splitlines()
        visitor = SymbolVisitor(set(symbols), owners, relative, "untracked" if relative in untracked else "tracked", source_lines, args.limit)
        visitor.visit(tree)
        if relative in test_files:
            tests = [
                {
                    "name": node.name,
                    "path": relative,
                    "line": int(node.lineno),
                    "end_line": int(getattr(node, "end_lineno", node.lineno)),
                    "evidence_type": "parser-test-definition",
                }
                for node in tree.body
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_")
            ]
            top_level_tests.append({
                "path": relative,
                "count": len(tests),
                "parsed_range": {"start": 1, "end": len(source_lines)},
                "tests": tests,
            })
        parsed_files += 1
        parsed_bytes += stat.st_size
        for symbol in symbols:
            for group in (
                "definitions",
                "imports",
                "inheritance_candidates",
                "override_candidates",
                "call_candidates",
            ):
                remaining = args.limit - len(merged[symbol][group])
                if remaining > 0:
                    merged[symbol][group].extend(visitor.result[symbol][group][:remaining])

    for symbol in symbols:
        definitions = merged[symbol]["definitions"]
        for candidate in merged[symbol]["override_candidates"]:
            base_locations = []
            for base in candidate["bases"]:
                target = base.get("static_target") or base.get("expression") or ""
                base_class = target.rsplit(".", 1)[-1]
                qualified = f"{base_class}.{symbol}"
                for definition in definitions:
                    name = definition.get("qualified_name", "")
                    if name == qualified or name.endswith(f".{qualified}"):
                        base_locations.append(
                            {
                                "qualified_name": name,
                                "path": definition["path"],
                                "line": definition["line"],
                            }
                        )
            candidate["base_method_locations"] = base_locations
            candidate["static_override_confirmed"] = bool(base_locations)
            if base_locations:
                candidate["evidence_type"] = "parser-override"

    print(
        json.dumps(
            {
                "symbols": [{"symbol": symbol, **merged[symbol]} for symbol in symbols],
                "scope": scopes or ["."],
                "owners": sorted(owners),
                "top_level_test_files": top_level_tests,
                "python_files_discovered": len(files),
                "python_files_parsed": parsed_files,
                "python_bytes_parsed": parsed_bytes,
                "parse_errors": parse_errors,
                "skipped": skipped[:20],
                "scope_complete": not skipped and not parse_errors,
            },
            ensure_ascii=True,
        )
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as error:
        print(json.dumps({"error": f"git command failed: {error}"}), file=sys.stderr)
        raise SystemExit(2)
