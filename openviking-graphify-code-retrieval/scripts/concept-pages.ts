type Row = Record<string, any>

export type ConceptPageInput = {
  compactRanges: Row[]
  numberedRanges: Row[]
  evidenceByClause: Record<string, number[]>
  terminalMetadata: Row
  requestedChars: number
  cursorId: string
}

function measured(packet: Row, limit: number): Row {
  for (let pass = 0; pass < 3; pass += 1) {
    packet.output_budget.returned_chars = JSON.stringify(packet).length
    packet.output_budget.within_budget = packet.output_budget.returned_chars <= limit
  }
  return packet
}

/** Build complete, immutable pages. A source range is never split or truncated. */
export function buildConceptEvidencePages(input: ConceptPageInput): Row[] | undefined {
  if (!input.compactRanges.length || input.compactRanges.length !== input.numberedRanges.length) return undefined
  const pages: Row[] = []
  let nextId = 1
  const total = input.compactRanges.length
  const packet = (pageNumber: number, rows: Row[], final: boolean): Row => {
    const selected = new Set(rows.map((row) => row.evidence_id))
    const evidenceByClause = Object.fromEntries(Object.entries(input.evidenceByClause)
      .map(([clause, ids]) => [clause, ids.filter((id) => selected.has(id))])
      .filter(([, ids]) => (ids as number[]).length))
    const result: Row = {
      status: final ? "CONTEXT_READY" : "EVIDENCE_PAGE",
      answer_packet: {
        evidence_by_clause: evidenceByClause,
        evidence_by_clause_role: "navigation-only; evidence_id is stable across pages",
        claim_proof_status: "agent-verification-required",
        verified_range_evidence: rows,
        ...(final ? input.terminalMetadata.answer_packet : {}),
      },
      ...(final ? { exact_inventory: input.terminalMetadata.exact_inventory } : {}),
      completion: {
        request_closed: final,
        closure_semantics: "retrieval-coverage-only",
        claim_proof_status: "agent-verification-required",
        scope: input.terminalMetadata.scope,
      },
      pagination: {
        page: pageNumber,
        total_ranges: total,
        returned_range_ids: rows.map((row) => row.evidence_id),
        ...(final ? { complete: true } : { complete: false }),
      },
      ...(final ? {} : {
        required_next_tool: "ov_continue_concept_evidence",
        required_next_input: { root: input.terminalMetadata.root, cursor: `${input.cursorId}:${pageNumber + 1}` },
      }),
      directive: final
        ? "CONTEXT_READY: all evidence pages were delivered. Verify claims in the complete source ranges; cite exact repository paths and lines. Exhaustive claims still require exact_inventory proof. Do not repeat discovery."
        : "EVIDENCE_PAGE: retain these complete verified ranges and call required_next_tool with required_next_input unchanged. Do not answer exhaustive claims or repeat discovery before the final page.",
      output_budget: {
        requested_chars: input.requestedChars,
        returned_chars: 0,
        within_budget: false,
        source_windows_preserved: true,
        strategies: ["paged-complete-verified-ranges"],
      },
    }
    return measured(result, input.requestedChars)
  }
  while (nextId <= total) {
    const rows: Row[] = []
    const pageNumber = pages.length + 1
    while (nextId <= total) {
      const id = nextId
      const compact = { ...input.compactRanges[id - 1], evidence_id: id }
      const numbered = { ...input.numberedRanges[id - 1], evidence_id: id }
      const isLast = id === total
      const candidate = [numbered, compact].find((range) =>
        JSON.stringify(packet(pageNumber, [...rows, range], isLast)).length <= input.requestedChars)
      if (!candidate) break
      rows.push(candidate)
      nextId += 1
    }
    if (!rows.length) {
      // The final metadata may need its own page; a single oversize range cannot be paged safely.
      if (nextId === total + 1) break
      const single = { ...input.compactRanges[nextId - 1], evidence_id: nextId }
      if (JSON.stringify(packet(pageNumber, [single], false)).length > input.requestedChars) return undefined
      rows.push(single)
      nextId += 1
    }
    const final = nextId > total && JSON.stringify(packet(pageNumber, rows, true)).length <= input.requestedChars
    pages.push(packet(pageNumber, rows, final))
    if (pages.length > 256) return undefined
  }
  if (pages.at(-1)?.status !== "CONTEXT_READY") {
    const final = packet(pages.length + 1, [], true)
    if (JSON.stringify(final).length > input.requestedChars) return undefined
    pages.push(final)
  }
  return pages.every((page) => JSON.stringify(page).length <= input.requestedChars) ? pages : undefined
}
