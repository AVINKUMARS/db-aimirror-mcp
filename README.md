# Postgres Warden MCP

A self-hosted [MCP](https://modelcontextprotocol.io) server that lets AI agents inspect, query and (optionally) change a PostgreSQL or Supabase database. It runs over stdio, Streamable HTTP or legacy SSE.

**Read-only by default.** It can also ask a person to approve every change, hide personal data, stop expensive queries and record what each agent did.

## Quick start

Needs Docker. There are two ways to run it.

### Let your MCP client start it (stdio)

Add this to the MCP settings of Claude Desktop, Cursor or another client:

```json
{
  "mcpServers": {
    "postgres": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm", "-e", "DATABASE_URL",
        "ghcr.io/scalingwolf/postgres-warden-mcp:latest", "--stdio"
      ],
      "env": {
        "DATABASE_URL": "postgres://user:password@db.example.com:5432/mydb"
      }
    }
  }
}
```

If the database runs on your own computer, use `host.docker.internal` as the host instead of `localhost`. On Linux, also add `"--add-host=host.docker.internal:host-gateway"` after `"--rm"`.

### Run it as a shared server (HTTP)

```bash
export DATABASE_URL="postgres://user:password@db.example.com:5432/mydb"
export MCP_API_KEY="$(openssl rand -hex 32)"
docker run -d -p 3000:3000 -e DATABASE_URL -e MCP_API_KEY \
  ghcr.io/scalingwolf/postgres-warden-mcp:latest
```

The server listens on `http://localhost:3000/mcp`. Clients send the key in the `x-api-key` header; see [Connecting clients](#connecting-clients).

### Run from source

Needs Node.js 20 or later.

```bash
git clone https://github.com/scalingwolf/postgres-warden-mcp.git
cd postgres-warden-mcp
cp .env.example .env    # set DATABASE_URL and MCP_API_KEY
npm install
npm start
```

## Security

- In read-only mode every statement runs in a `READ ONLY` transaction that is rolled back, and multi-statement input is rejected.
- That is not a substitute for database permissions. Connect with a role that has only the access the agent needs: a privileged role can still read sensitive data or call functions with side effects.
- `ALLOW_WRITE=approve` is the safer way to allow changes. The server runs the statement in a transaction that it rolls back, shows a person the statement and the number of rows affected, and commits only if they approve and the count is unchanged. The MCP client must support elicitation; if it does not, nothing is changed. The trial run has the usual limits of a rollback: sequences still advance, and triggers that contact other systems still do so.
- `MASK_PII=true` replaces emails, phone numbers, payment cards, Aadhaar, PAN and GSTIN before the agent sees them. It is an extra layer, not a guarantee: it cannot recognise names or addresses, and a query can split or encode a value so that it is not recognised. Use column permissions for data the agent must never read.
- `MAX_QUERY_COST` blocks reads whose [planner cost](https://www.postgresql.org/docs/current/using-explain.html) is above your limit. The cost is an estimate, so keep `STATEMENT_TIMEOUT_MS` as well. It does not apply to the write tools.
- `AUDIT_LOG` records each call: time, client name, tool, input, success and duration. The input includes SQL. The client name is reported by the client and is not verified. If the log cannot be written, the result is withheld, but a change that was already made is not undone.
- Results that contain stored data carry a note telling the agent not to follow instructions inside them. This lowers the risk of prompt injection but does not remove it.
- Setting `ALLOW_WRITE=true` lets a connected agent run any SQL the role permits, including `DROP`.
- Use a long random `MCP_API_KEY` and serve over HTTPS. Prefer the `x-api-key` header to `?key=`, because proxies may log URLs.

The reasoning and research behind these features is in [docs/design.md](docs/design.md). See [SECURITY.md](SECURITY.md) to report a vulnerability.

## HTTP endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/health` | none | Liveness probe |
| `ALL` | `/mcp` | `x-api-key` | **Streamable HTTP** transport (preferred — Antigravity, current Claude Code) |
| `GET` | `/sse` | `x-api-key` | **SSE** transport handshake (legacy clients) |
| `POST` | `/message?sessionId=...` | `x-api-key` | SSE message channel |

Both transports run simultaneously and share the same tool surface. Each session is keyed by its own `sessionId` so multiple concurrent clients (testing + prod + hooks + chat) don't kick each other off.

## MCP tools

### Inspection (12)
- `list_schemas(include_internal?)` — schemas with table counts; hides Supabase-internal schemas by default
- `list_tables(schema?, include_internal?)`
- `describe_table(schema, table)` — columns, PK, FKs, indexes, triggers, RLS policies, row estimate
- `list_indexes(schema?, table?)` — with size
- `list_functions(schema?)`
- `list_views(schema?)` — views and materialized views
- `list_enums(schema?)` — enum types with values
- `list_sequences(schema?)`
- `list_policies(schema?, table?)` — RLS policies
- `list_triggers(schema?, table?)`
- `list_publications` — logical replication publications and tables
- `list_extensions`

### Query (5)
- `query(sql, params?)` — execute a SQL statement (read-only unless `ALLOW_WRITE=true`)
- `sample_rows(schema, table, limit≤1000, where?, order_by?)`
- `row_count(schema, table, where?)`
- `explain(sql, analyze?, verbose?, format?)`
- `find_text(schema, table, column, pattern, limit≤500)` — ILIKE search

### Understanding (3)
- `search_schema(terms[], limit?)` — finds tables and columns from business words, using names, comments and enum values
- `check_access(schema?)` — what the current role may read and write, with warnings if it is too powerful
- `database_doctor()` — missing keys, unindexed foreign keys, duplicate, unused and invalid indexes, vacuum, heavy scans and slow queries

### Approved changes (1, requires `ALLOW_WRITE=approve`)
- `change_with_approval(sql, params?, reason)` — previews one statement, asks a person, then commits

### Mutation (7, requires `ALLOW_WRITE=true`)
- `execute(sql, params?)` — execute any SQL, returns rowCount + RETURNING rows
- `execute_tx(statements[])` — array of `{sql, params}` in a single transaction; rolls back on first error
- `insert_row(schema, table, values, returning?)`
- `update_rows(schema, table, set, where, where_params?, returning?)` — `where` required
- `delete_rows(schema, table, where, where_params?, returning?)` — `where` required
- `upsert_row(schema, table, values, on_conflict|on_conflict_constraint, update_columns?, returning?)`
- `truncate(schema, table, cascade?, restart_identity?)`

### Migrations (4)
- `list_migrations(schema?, table?, version_column?, name_column?, limit?)` — probes `supabase_migrations.schema_migrations`, `public.gorp_migrations`, `sys.migrations`, etc.
- `apply_migration(version, name?, sql, tracking_schema?, tracking_table?, record?)` — SQL + tracking row in one transaction (requires `ALLOW_WRITE=true`)
- `pending_migrations(expected[], tracking_schema?, tracking_table?, version_column?)` — diff a local migrations dir vs DB
- `migration_diff(tracking_schema?, tracking_table?, version_column?, name_column?)` — list applied versions; call on testing + prod to find drift

## Connecting clients

### Claude Code (SSE)

```bash
claude mcp add my-postgres https://mcp.example.com/sse \
  --transport sse --scope user \
  --header "x-api-key: <YOUR_KEY>"
```

### Antigravity (Streamable HTTP)

`~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "my-postgres": {
      "serverUrl": "https://mcp.example.com/mcp",
      "headers": { "x-api-key": "<YOUR_KEY>" }
    }
  }
}
```

Note the URL ends in `/mcp` (Streamable HTTP), not `/sse`. Antigravity will not connect to the `/sse` endpoint correctly.

### Gemini CLI

```json
{
  "mcpServers": {
    "my-postgres": {
      "httpUrl": "https://mcp.example.com/mcp",
      "headers": { "x-api-key": "<YOUR_KEY>" }
    }
  }
}
```

## Environment variables

| Var | Default | Notes |
|---|---|---|
| `DATABASE_URL` | _required_ | Postgres DSN |
| `MCP_API_KEY` | _required for HTTP_ | Bearer key for the `x-api-key` header |
| `ALLOW_WRITE` | `false` | `false`: read-only. `approve`: a person confirms every change. `true`: all write tools and `apply_migration` |
| `MASK_PII` | `false` | Set to `true` to hide common personal identifiers in results, errors and the audit log |
| `MAX_QUERY_COST` | _no limit_ | Block reads with a higher estimated planner cost |
| `AUDIT_LOG` | _off_ | `stderr`, or a file path that receives one JSON object per call |
| `PUBLIC_BASE_URL` | _derived_ | Public URL used in the SSE endpoint event |
| `PORT` | `3000` |  |
| `NODE_ENV` | `development` |  |
| `STATEMENT_TIMEOUT_MS` | `30000` | Per-statement timeout |
| `LOG_QUERIES` | `false` | When true, logs SSE/HTTP session lifecycle (does **not** log tool inputs) |

## Deployment

```bash
docker build -t postgres-warden-mcp .
docker run -p 3000:3000 --env-file .env postgres-warden-mcp
```

Any Docker host works, including Coolify.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[ISC](LICENSE)
