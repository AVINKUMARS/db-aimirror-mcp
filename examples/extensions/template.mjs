// A starting point. Remove what you do not need, then see docs/extending.md.
export default {
  apiVersion: 1,
  name: 'example',
  setup(host) {
    // A tool. Agents see it as example_row_count.
    host.addTool({
      name: 'row_count',
      description: 'Estimated number of rows in a table.',
      input: { table: host.z.string().describe('For example public.orders') },
      handler: async ({ table }) => (await host.readQuery('SELECT reltuples::bigint AS rows FROM pg_class WHERE oid = to_regclass($1)', [table]))[0] ?? null,
    });

    // Hide something the built-in masks do not know, such as your own customer numbers.
    // host.addMask((text) => text.replace(/\bCUST-\d{6}\b/g, '[customer hidden]'));

    // Send the audit log somewhere else.
    // host.addAuditSink(async (entry) => { await sendToYourLog(entry); });

    // Ask for approval in your chat tool. Return true only for an explicit yes from someone who may approve.
    // host.setApprover(async ({ title, message, client }) => askInChat(title, message));
  },
};
