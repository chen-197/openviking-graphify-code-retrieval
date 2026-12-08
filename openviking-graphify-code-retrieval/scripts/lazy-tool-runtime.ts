import { tool } from "@opencode-ai/plugin"
import * as retrieval from "./ov.ts"
import { deduplicateVerifiedRelationshipPacket } from "./query-shape.ts"

// Logical operation IDs stay identical to the full retrieval profile. The
// facade defers schema delivery; it does not replace or reset the runtime.
const operationIds = [
  "ov_begin", "ov_budget", "ov_status", "ov_index_repository", "ov_graph_repository",
  "ov_map", "ov_grep", "ov_symbols", "ov_graph_neighbors", "ov_python_ast", "ov_structural", "ov_find",
  "ov_read_window", "ov_read_windows", "ov_resolve_symbol_context", "ov_retrieve_source_window",
  "ov_retrieve_symbol_context", "ov_retrieve_concept_context", "ov_continue_concept_evidence",
  "ov_architecture_context", "ov_freshness", "ov_verify", "ov_local_search",
] as const
const operationSchema = tool.schema.enum(operationIds)
const descriptionInput = tool.schema.object({ operation: operationSchema }).strict()

function selectedOperation(operation: unknown) {
  const id = operationSchema.parse(operation)
  const implementation = retrieval[id.slice(3) as keyof typeof retrieval] as any
  if (!implementation?.args || typeof implementation.execute !== "function") {
    throw new Error("LAZY_OPERATION_NOT_AVAILABLE")
  }
  return { id, implementation }
}

function operationInputSchema(implementation: any) {
  return tool.schema.object(implementation.args).strict()
}

function operationDescriptor(id: string, implementation: any) {
  return {
    operation: id,
    description: implementation.description,
    input_schema: tool.schema.toJSONSchema(operationInputSchema(implementation), { io: "input" }),
    invoke_with: "ov_call",
    input_mapping: "Pass only declared argument fields as input; preserve session and returned continuation values.",
  }
}

export const describe = tool({
  description: "Inspect a retrieval operation's declared input schema without running it. Fresh relationship retrieval uses ov_retrieve_symbol_context (setup included); an existing session uses ov_resolve_symbol_context. Use when parameters are unknown; no backend calls or session changes. ov_* IDs are callable through ov_call.",
  args: { operation: operationSchema },
  async execute(args) {
    const { id, implementation } = selectedOperation(args.operation)
    return JSON.stringify(operationDescriptor(id, implementation))
  },
})

export const call = tool({
  description: 'Primary FIRST call BEFORE glob/read for architecture, multi-module flow, or code-graph tasks. Reuse delivered source. Topology: operation=ov_architecture_context input={"query":"repository topology"}. Omit an unknown root. Caller lookup: operation=ov_retrieve_symbol_context input={"symbols":["Owner.member"],"direction":"incoming","relations":["calls"]}. Batch missing known-file evidence with operation=ov_verify input={"items":[{"path":"src/file.py","literal":"anchor","context_lines":4},{"path":"src/other.py","start":10,"end":42}]}. Literal context_lines accepts 0–12; start/end caps at 220 lines/item. Schema lookup: operation=ov_describe input={"operation":"ov_architecture_context"}.',
  args: {
    operation: tool.schema.enum([...operationIds, "ov_describe"]),
    input: tool.schema.record(tool.schema.string(), tool.schema.unknown())
      .describe("Argument object containing only the selected operation's declared fields, not a JSON string."),
  },
  async execute(args, context) {
    if (args.operation === "ov_describe") {
      return describe.execute(descriptionInput.parse(args.input), context)
    }
    if (process.env.OPENVIKING_AGENT_GUARDS === "1") {
      throw new Error("LAZY_PROFILE_UNSUPPORTED_WITH_LEGACY_GUARDS: use the full retrieval/audit profile")
    }
    const { id, implementation } = selectedOperation(args.operation)
    // Preserve declared defaults/types/bounds. The lazy facade additionally
    // rejects unsupported fields instead of silently running another contract,
    // while unwrapping an accidental double-nested { operation, input } wrapper
    // when the inner operation matches the selected outer operation.
    let rawInput: Record<string, unknown> = args.input
    if (
      rawInput
      && typeof rawInput === "object"
      && !Array.isArray(rawInput)
      && rawInput.operation === id
      && rawInput.input
      && typeof rawInput.input === "object"
      && !Array.isArray(rawInput.input)
      && Object.keys(rawInput).every((key) => key === "operation" || key === "input")
    ) {
      rawInput = rawInput.input as Record<string, unknown>
    }
    let parsed: any
    try {
      parsed = operationInputSchema(implementation).parse(rawInput, {
        error: issue => issue.code === "unrecognized_keys"
          ? `Unsupported input fields for ${id}; use ov_call with operation=ov_describe input={"operation":"${id}"}.`
          : undefined,
      })
    } catch (error) {
      if (error instanceof Error && Array.isArray((error as any).issues)) {
        error.message += "\n" + JSON.stringify({
          status: "INVALID_OPERATION_INPUT",
          executed: false,
          declared_operation: operationDescriptor(id, implementation),
        })
      }
      throw error
    }
    if (parsed.artifact_mode === true) {
      throw new Error("LAZY_PROFILE_RETRIEVAL_ONLY: use the full audit profile for artifact_mode")
    }
    // A generic outer tool must not bypass per-operation OpenCode denials.
    // Never silently proceed on an older host lacking this permission API.
    if (typeof context?.ask !== "function") {
      throw new Error("LAZY_PROFILE_OPERATION_PERMISSION_API_REQUIRED")
    }
    await context.ask({ permission: id, patterns: ["*"], always: ["*"], metadata: { operation: id } })
    const output = await implementation.execute(parsed, context)
    if ((id !== "ov_retrieve_symbol_context" && id !== "ov_architecture_context") || typeof output !== "string") return output
    let packet: Record<string, any>
    try { packet = JSON.parse(output) } catch { return output }
    if (id === "ov_architecture_context" && packet.routed_from !== "ov_architecture_context") return output
    const projected = deduplicateVerifiedRelationshipPacket(packet)
    if (projected === packet) return output
    const compacted = JSON.stringify(projected)
    return compacted.length < output.length ? compacted : output
  },
})

const { query, components, graph_mode, root, required_topics } = retrieval.architecture_context.args
const architectureArgs = { query, components, graph_mode, root, required_topics }
const architectureInput = tool.schema.object(architectureArgs).strict()

export const architecture_context = tool({
  description: "Locate current source for repository topology or multiple component roles with optional graph navigation. Pair each focus with a known source symbol, or use a repository-relative path if only the file is known. Use query alone for discovery. Omit an unknown index root.",
  args: architectureArgs,
  async execute(input, context) {
    return call.execute({ operation: "ov_architecture_context", input: architectureInput.parse(input) }, context)
  },
})
