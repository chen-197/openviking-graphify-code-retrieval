import type { Plugin } from "@opencode-ai/plugin"

// Retrieval does not own the agent's native tools or final answer. The legacy
// workflow controller is an explicit compatibility option, not a dependency.
export const OpenVikingBudget: Plugin = async (input) => {
  if (process.env.OPENVIKING_AGENT_GUARDS !== "1") return {}
  const { OpenVikingBudget: createAgentGuards } = await import(
    "../skills/openviking-graphify-code-retrieval/scripts/agent-guards.ts"
  )
  return createAgentGuards(input)
}
