# Design notes

An AI agent connected to a database is a program that can be talked into things. These notes list the research behind the safety and schema features, what each idea became here, and where the limits are.

| Finding | Source | What it became |
|---|---|---|
| Applications that let a language model write SQL are widely open to prompt-to-SQL injection. | Pedro et al., *Prompt-to-SQL Injections in LLM-Integrated Web Applications: Risks and Defenses*, IEEE/ACM ICSE 2025 ([preprint](https://arxiv.org/abs/2308.01990)) | Limits are enforced by the server and by PostgreSQL, not by instructions to the model |
| Access rules written as prompts fail some of the time. Rules in the architecture do not depend on the model. | *Prompts Don't Protect*, 2026 ([preprint](https://arxiv.org/abs/2605.18414)) | Tools that are not allowed are never registered |
| Judging an action by its result is easier than judging the code, if the damage can be undone. | Patil et al., *GoEX*, 2024 ([preprint](https://arxiv.org/abs/2404.06921)) | `change_with_approval` runs the change, shows the effect, and rolls back until a person agrees |
| One all-purpose SQL tool is too coarse, and agents waste effort on plans they have no permission for. | *BridgeScope*, 2025 ([preprint](https://arxiv.org/abs/2508.04031)) | `check_access` |
| Models do much worse on real enterprise databases than on simple benchmarks. | Lei et al., *Spider 2.0*, ICLR 2025 ([preprint](https://arxiv.org/abs/2411.07763)); Li et al., *BIRD*, 2023 ([preprint](https://arxiv.org/abs/2305.03111)) | `search_schema` finds relevant tables from names, comments and stored enum values |
| Private data, untrusted content and a way to send data out are dangerous together. | Willison, [*The lethal trifecta*](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/), 2025 | Read-only default, masking, and a note on results that contain stored data |

## Limits

- None of this makes an agent trustworthy. It limits what a mistaken or manipulated agent can do.
- The features are inspired by these papers. They are not implementations of the systems described, and they have not been evaluated on the papers' benchmarks.
- `search_schema` matches words. It does not understand meaning, so agents should pass synonyms.
- The database role is the real boundary. Give the agent a role that can only do what it needs.
