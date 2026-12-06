# Language Support

The retrieval contract is language-neutral; parser strength is not. Judge claims from the returned `language_support` and evidence fields rather than assuming equal completeness across languages.

## Coverage tiers

- Python: Python AST is available for explicit AST routes (`python_ast_map.py`) and incremental parse isolation (`ast.parse`); concept signature dependencies also use bounded same-file structural evidence.
- Tree-sitter-first AST & incremental parse isolation (zero-dependency lexical fallback when `tree_sitter` grammars are absent): JavaScript/TypeScript (`.js/.jsx/.mjs/.cjs/.ts/.tsx/.mts/.cts`), Rust, Go, Java, Kotlin (`.kt/.kts`), C#, PHP, Ruby, Swift, Scala, Lua, Vue/Svelte (`<script>` SFC blocks with preserved line numbers), and C/C++/CUDA (tree-sitter structural navigation with macro-error line fallback, plus comment/literal-aware delimiter isolation on incremental updates).
- Bounded lexical structural navigation: `.proto`, `.sql`, `.graphql`/`.gql`, `.sh`/`.bash`, `.ps1`, and `.tf`.
- Unknown extensions: verified source windows only; dependency completeness is partial or unresolved.

Same-file dependency evidence may include adjacent or non-adjacent enums, aliases, constants, base types, interfaces, annotations, attributes, and member-signature types when the name is both referenced in the verified definition window and uniquely declared within 200 lines. Results include the declaration range and numbered content. Forward declarations, comments, strings, imports, and name-only graph rows are not dependency definitions.

Cross-file signature dependencies are never globally enumerated. Unresolved candidates whose normalized name overlaps a requested topic share one batched exact search. Only a unique production definition becomes `verified-cross-file-dependency-definition`; zero matches, multiple production definitions, tests, examples, docs, and unsupported declarations remain unresolved. The response reports `not-needed`, `resolved-unique-exact`, `partial-or-ambiguous`, or `search-failed`; only the resolved candidates contribute evidence.

## Evidence levels

- `verified-local-dependency-definition`: source-backed same-file declaration with an exact range.
- `verified-cross-file-dependency-definition`: source-backed unique production declaration found by the single bounded batch.
- `structural-local`: bounded lexical/structural resolution, not compiler type resolution.
- `window-fallback`: no supported language adapter; use only the verified range and disclose the limitation.

Dynamic dispatch, reflection, generated code, conditional compilation, macro expansion, and runtime mutation remain outside a static completeness claim unless separately verified.
