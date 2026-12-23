# Contributing

Bug reports, documentation fixes and new tools are welcome.

1. For anything larger than a small fix, open an issue first.
2. Fork the repository and create a branch.
3. Run the tests against a **disposable** PostgreSQL database (they create and drop a schema called `mcp_test`):

   ```bash
   npm install
   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
   ```

4. Open a pull request that explains what changed and why.

Looking for something to do? [The roadmap](docs/roadmap.md) lists open ideas, and [docs/extending.md](docs/extending.md) explains how to add most of them without changing the core.

New tools that modify data must only be registered when `ALLOW_WRITE=true`, and need a test showing they are absent in read-only mode.
