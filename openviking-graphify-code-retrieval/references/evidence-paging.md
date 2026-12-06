# Concept Evidence Paging

`EVIDENCE_PAGE` is a continuation of one immutable concept retrieval, not another discovery run. Keep each complete `verified_range_evidence` row. Its `evidence_id` is stable across pages; that page's `evidence_by_clause` points to those IDs, not 1-based positions. Call `ov_continue_concept_evidence` with `required_next_input` unchanged until `CONTEXT_READY`. Only the final page carries terminal inventory metadata and closes retrieval coverage; no intermediate page proves an exhaustive claim. Check every material claim against the source ranges even after closure.

`PAGE_INVALIDATED` means the repository or source-index snapshot changed; `PAGE_UNAVAILABLE` means the cached continuation is missing or expired. Stop paging and do not combine pages from different snapshots. Reverify still-needed facts against current source or restart retrieval when appropriate. If paging cannot fit a complete range or terminal metadata, the original tool falls back to `PARTIAL_FINAL` and ordinary-source recovery.

In legacy `PARTIAL_FINAL` packets, `evidence_by_clause` refers to 1-based positions within that packet. `closure_gap=terminal-proof-metadata-omitted` means that even all retained ranges cannot prove exhaustive closure. The 24K concept ceiling applies to each tool response, not to total task evidence. It counts JSON characters, not model tokens.
