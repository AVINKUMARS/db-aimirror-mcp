// Everything that extensions and packs add to the server lives here. It is
// filled once at startup and is the same for every session.
export const registry = {
  tools: [],
  masks: [],
  auditSinks: [],
  sources: new Map(),
  approver: undefined,
};
