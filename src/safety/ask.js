import { ElicitResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { registry } from '../core/registry.js';

const TIMEOUT_MS = 5 * 60_000;

export const canAsk = (mcp) => Boolean(registry.approver || mcp.server.getClientCapabilities()?.elicitation);

// Asks a person, through an extension if one provides approvals, otherwise in
// the MCP client. Only an explicit yes returns true.
export async function askPerson(mcp, extra, message, title) {
  if (registry.approver) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('nobody answered in time')), TIMEOUT_MS); });
    try {
      return await Promise.race([registry.approver({ title, message, client: mcp.server.getClientVersion()?.name }), late]) === true;
    } finally {
      clearTimeout(timer);
    }
  }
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
