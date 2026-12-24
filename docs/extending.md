# Extending Postgres AI Mirror

The core stays small and does the parts that must not go wrong: read-only execution, approval, masking, cost limits and the audit log. Everything else can be added in two ways, and always passes through that core.

| | Pack | Extension |
|---|---|---|
| What it is | A JSON file | A JavaScript file |
| Good for | Ready-made questions about your own database | Other databases, chat approvals, new masks, log destinations |
| Can it change data | Never | Only tools marked `changes: true`, and only if the server allows writes |
| Trust needed | Low: it can read what the database role can read | **Full: it runs inside the server, like any code you install** |

## Packs

```bash
PACKS=/path/shop.json
```

A pack turns SQL that a person has checked into a tool. See [the example](../examples/packs/shop.json).

- `:name` in the SQL is a parameter. Its value is sent separately, so it cannot become SQL.
- Types are `string`, `number`, `integer`, `boolean` and `date`. A parameter can have `description`, `enum`, `default` and `required: false` (sent as NULL).
- If PostgreSQL cannot work out a type, add a cast such as `:since::date`.
- Packs always run read-only, even with `ALLOW_WRITE=true`.
- A mistake in the file stops the server with a message that says where it is.

## Extensions

```bash
EXTENSIONS=/path/one.mjs,/path/two.mjs
```

Start from [the template](../examples/extensions/template.mjs). The default export needs `apiVersion: 1`, a `name` and `setup(host)`. The `host` offers:

| | |
|---|---|
| `host.mode` | `read-only`, `approve` or `write` |
| `host.z` | [Zod](https://zod.dev), to describe tool inputs |
| `host.readQuery(sql, params)` | One read-only statement on PostgreSQL. Returns rows |
| `host.addTool({ name, description, input, handler, changes, storedData })` | A tool, seen by agents as `extension_name`. Set `changes: true` if it changes anything anywhere. Set `storedData: true` if it returns text that other people wrote |
| `host.addSource(source)` | Another database to read |
| `host.addMask(text => text)` | An extra mask, used when `MASK_PII=true` |
| `host.addAuditSink(async entry => {})` | Another place for the audit log. If it throws, the result is withheld |
| `host.setApprover(async ({ title, message, client }) => boolean)` | Ask for approval somewhere else. Only `true` approves. After five minutes the answer is no |

In approve mode, a tool with `changes: true` asks a person before every call. In read-only mode it does not exist.

An approver must check **who** answered. Accepting a yes from anyone in a channel is not approval.

## Sources: other databases

A source is an object with an `id`, a `kind` and three functions. Agents reach it through `source_tables`, `source_describe` and `source_query`.

```js
{
  id: 'sales',
  kind: 'mysql',
  async listTables() { return [{ name: 'orders' }]; },
  async describeTable(table) { return [{ name: 'id', type: 'int' }]; },
  async query(text, params, { maxRows }) { return rows; }, // at most maxRows
}
```

The one rule that matters: **`query` must be read-only, enforced by the database.** Use a read-only connection or role. Looking for words such as DELETE in the text is not enough. Core limits that rely on PostgreSQL, such as `MAX_QUERY_COST`, do not apply to sources.

These are optional. Each one switches on a part of the mirror:

| Function | Returns | Shows |
|---|---|---|
| `graph()` | `{ tables: [{ name, rows, view }], links: [{ source, target }], uses: [{ view, table }] }` | Block heights, links between tables, tables behind a view |
| `explain(text, params)` | `{ reads: [{ table, index }], ideas: [{ statement }] }`. Use `whole: true` when it read the whole table and `start: true` when it stopped early | How a query read its tables. It must not run the query |
| `health()` | `{ size, notes: [{ title, text, urgent }], biggest: [{ table, rows, size }] }`, sizes in bytes | The Health tab |

In `describeTable`, add `primaryKey: true` or `references: 'customers'` to a column to mark keys and links.

[The SQLite example](../examples/extensions/sqlite-source.mjs) is a short one. Check your own source against a **disposable copy**, because the checker really tries to write:

```bash
node src/core/check-source.js /path/extension.mjs sales orders "SELECT * FROM orders" "DELETE FROM orders"
```

### Adding a database to the server itself

A database that many people use belongs in the server, so that everyone can write `SOURCES="crm=mssql://..."`:

1. Add `src/sources/<name>.js` with `export async function open({ id, url })`, which returns a source. [mysql.js](../src/sources/mysql.js) and [sqlite.js](../src/sources/sqlite.js) are complete ones, and `plan.js` has helpers for SQL databases.
2. Add one line for it to `DRIVERS` in [src/sources/index.js](../src/sources/index.js). The start of the address chooses the driver.
3. Stop a query after `STATEMENT_TIMEOUT_MS`, in the database itself. Never put the address in an error message: it can hold a password.
4. Test it with `checkSource`, as in [test/sources.test.js](../test/sources.test.js).

Start with reading. The optional functions can be separate pull requests.

## With Docker

```bash
docker run -i --rm -e DATABASE_URL -v /path/extensions:/extensions:ro \
  -e EXTENSIONS=/extensions/one.mjs ghcr.io/scalingwolf/postgres-aimirror-mcp:latest --stdio
```

## Compatibility

`apiVersion` changes only if existing extensions could stop working. Additions do not change it.
