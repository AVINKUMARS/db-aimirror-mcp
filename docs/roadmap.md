# Roadmap

One hundred ideas, and where each stands. **54 work today. 8 have a ready place to plug in and need someone to build them. 38 are open.**

"Works" means it is in the code and has a test. Some are basic, and the table says so.

To pick one up, open an issue with its number so nobody does it twice. Extensions can live in your own repository. See [extending.md](extending.md).


## Safety

| # | Idea | Status |
|---|---|---|
| 1 | Table allowlist | Works: `agent_role_sql` |
| 2 | Column blocklist | Works: `agent_role_sql` |
| 3 | Row limits | Works: `MAX_ROWS` |
| 4 | Per-user permissions | Open |
| 5 | Time-limited access | Works: `ACCESS_EXPIRES_AT` |
| 6 | Two-person approval | Ready to build with `setApprover` |
| 7 | Undo a change | Open |
| 8 | Emergency stop | Works: `STOP_FILE` |
| 9 | Rate limits | Works: `RATE_LIMIT_PER_MINUTE` |
| 10 | Prompt-injection scanner | Works: a warning on results that read like orders, basic |

## Privacy

| # | Idea | Status |
|---|---|---|
| 11 | Find personal data | Works: `find_personal_data` |
| 12 | Reversible tokens | Open |
| 13 | Name and address masking | Ready to build with `addMask` |
| 14 | Fake test data | Works: `test_data_sql` |
| 15 | Minimum group size in results | Open |
| 16 | Privacy law report | Open |
| 17 | Data deletion requests | Open |
| 18 | Consent checks | Open |
| 19 | Data retention rules | Open |
| 20 | Export controls | Open |

## Understanding data

| # | Idea | Status |
|---|---|---|
| 21 | Business glossary | Works: `business_knowledge` |
| 22 | Search by meaning | Open |
| 23 | Automatic table descriptions | Open |
| 24 | Relationship diagrams | Works: `relationships` |
| 25 | Find undeclared relationships | Works: `relationships` |
| 26 | Column value profiles | Works: `profile_table` |
| 27 | Saved verified queries | Works: `run_saved_query` |
| 28 | Metric definitions | Works: `business_knowledge` |
| 29 | Data lineage | Open |
| 30 | Schema change history | Open |

## Better SQL

| # | Idea | Status |
|---|---|---|
| 31 | Check SQL before running | Works: `check_sql` |
| 32 | Explain SQL in plain language | Open |
| 33 | Suggest fixes for errors | Works: `query`, `check_sql` |
| 34 | Compare two queries | Works: `compare_queries` |
| 35 | Test queries on a sample | Open |
| 36 | Detect wrong joins | Open |
| 37 | Warn about double counting | Works: `check_sql`, basic |
| 38 | Ask when a question is unclear | Open |
| 39 | Confidence score | Open |
| 40 | Convert between SQL dialects | Open |

## Performance

| # | Idea | Status |
|---|---|---|
| 41 | Index suggestions | Works: `suggest_indexes` |
| 42 | Test indexes without building them | Works: `suggest_indexes` with hypopg |
| 43 | Slow query alerts | Open |
| 44 | Query plan history | Open |
| 45 | Detect plan changes | Open |
| 46 | Rewrite slow queries | Open |
| 47 | Table bloat report | Works: `wasted_space`, an estimate |
| 48 | Vacuum advice | Works: `database_doctor` |
| 49 | Partitioning advice | Works: `database_doctor`, basic |
| 50 | Settings advice | Works: `database_doctor` |

## Operations

| # | Idea | Status |
|---|---|---|
| 51 | Lock and blocking view | Works: `live_activity` |
| 52 | Cancel a query with approval | Works: `cancel_query` |
| 53 | Connection use | Works: `live_activity` |
| 54 | Replication delay | Works: `live_activity` |
| 55 | Disk growth forecast | Open |
| 56 | Backup check | Works: `backup_check`, for what PostgreSQL can see |
| 57 | Restore test | Open |
| 58 | Incident timeline | Open |
| 59 | Upgrade readiness | Open |
| 60 | Cost report | Open |

## Schema changes

| # | Idea | Status |
|---|---|---|
| 61 | Migration risk check | Works: `check_migration` |
| 62 | Lock time estimate | Open |
| 63 | Safer migration steps | Works: `check_migration` |
| 64 | Automatic rollback script | Works: `undo_script` |
| 65 | Compare testing and production | Works: `schema_snapshot` |
| 66 | Unused table finder | Works: `database_doctor` |
| 67 | Naming checks | Works: `database_doctor`, basic |
| 68 | Seed data generator | Works: `test_data_sql` |
| 69 | Try migrations on a copy | Open |
| 70 | Migration review in pull requests | Open |

## Data quality

| # | Idea | Status |
|---|---|---|
| 71 | Duplicate finder | Works: `profile_table` |
| 72 | Missing data report | Works: `profile_table` |
| 73 | Outlier detection | Works: `profile_table` |
| 74 | Broken reference finder | Works: `relationships` |
| 75 | Freshness checks | Works: `profile_table` |
| 76 | Quality rules | Works: `run_quality_rules` |
| 77 | Reconcile two tables | Works: `compare_queries` |
| 78 | Format validation | Works: `profile_table` |
| 79 | Cleanup suggestions | Open |
| 80 | Quality score | Open |

## Teamwork

| # | Idea | Status |
|---|---|---|
| 81 | Approve from Slack | Ready to build with `setApprover` |
| 82 | Approve from WhatsApp | Ready to build with `setApprover` |
| 83 | Web dashboard | Open |
| 84 | Scheduled reports | Open |
| 85 | Shared query library | Works: `KNOWLEDGE_FILE`, packs |
| 86 | Charts | Works: `show_table` with `chart` |
| 87 | Usage by person | Works per AI and conversation: the Usage tab |
| 88 | Single sign-on | Open |
| 89 | Alerts | Ready to build with `addAuditSink` |
| 90 | Spreadsheet export | Works: CSV from `query` |

## Reach

| # | Idea | Status |
|---|---|---|
| 91 | MySQL and MariaDB | Works: `SOURCES`, with the mirror and Health |
| 92 | SQL Server | Ready to build: [one file](extending.md#adding-a-database-to-the-server-itself) |
| 93 | SQLite | Works: `SOURCES`, with the mirror and Health |
| 94 | MongoDB | Ready to build: one file |
| 95 | BigQuery and Snowflake | Ready to build: one file each |
| 96 | Several databases at once | Works: `SOURCES` |
| 97 | Read replica routing | Works: `READ_DATABASE_URL` |
| 98 | Extension system | Works: [extending.md](extending.md) |
| 99 | npm package | Open |
| 100 | One-click install | Open |
