import { ElicitResultSchema } from '@modelcontextprotocol/sdk/types.js';

const TIMEOUT_MS = 5 * 60_000;

export const canAsk = (mcp) => Boolean(mcp.server.getClientCapabilities()?.elicitation);

// Asks the person using the MCP client. Only an explicit yes returns true.
export async function askPerson(extra, message, title) {
  const answer = await extra.sendRequest({
    method: 'elicitation/create',
    params: {
      message,
      requestedSchema: {
        type: 'object',
        properties: { approve: { type: 'boolean', title, default: false } },
        required: ['approve'],
      },
    },
  }, ElicitResultSchema, { timeout: TIMEOUT_MS });
  return answer.action === 'accept' && answer.content?.approve === true;
}
