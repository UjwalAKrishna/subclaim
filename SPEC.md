# subclaim specification

## The problem

GitHub changed the default `sub` claim of GitHub Actions OIDC tokens. Repositories created, renamed or transferred after
15 July 2026 get `repo:OWNER@OWNER-ID/REPO@REPO-ID:...` instead of `repo:OWNER/REPO:...`. Trust policies in AWS, Google
Cloud and Azure compare that string, so a policy written for one format rejects the other, and the cloud's error rarely
says which part differed.

## First version

A static page and a small CLI that share one core module (`src/core`). Neither makes a network request.

1. **Explain.** From a repository, ref or `pull_request` event, environment and (optionally) numeric owner and repository
   IDs, print the `sub` claim in the previous and the immutable format and say why it has that shape.
2. **Decode.** From a pasted JWT or its decoded JSON claims, show the claims, name the format of `sub`, and give the same
   subject in the other format. The signature is not verified, and the page and the CLI say so.
3. **Snippets.** Matching trust policy text for AWS, Google Cloud and Azure, for either format or for both during a move.
4. **Check.** Test a pasted policy against the claims and show each comparison, with the reason for a mismatch.

Which job runs matters only through what the job declares: its `environment` and the reusable workflow it calls
(`job_workflow_ref`). The job's name is not a claim.

### Policy input the checker reads

| Cloud | Input | Evaluated |
| :-- | :-- | :-- |
| AWS | Trust policy, statement, or `Condition` block (JSON) | `StringEquals`, `StringNotEquals`, their `IgnoreCase` forms, `StringLike`, `StringNotLike`, and `...IfExists` on the claims IAM documents for GitHub |
| Google Cloud | Attribute condition, `gcloud ... --attribute-condition`, `principal://` or `principalSet://` identifier | `==`, `!=`, `&&`, `\|\|`, `!`, `in`, `startsWith`, `endsWith`, `contains`, `has` |
| Azure | Federated credential JSON, a bare subject, or a flexible expression | exact subject, issuer and audience; `eq`, `matches`, `and` |

Anything else gives the answer "undecided" and names the part that was not evaluated. The checker never guesses.

## Sources

Claim formats and policy syntax come only from pages by GitHub, AWS, Google and Microsoft that were opened while building
this version. `docs/SOURCES.md` lists each URL, the date it was opened and what it is used for.

## CLI

```text
subclaim explain OWNER/REPO [context] [--cloud aws|gcp|azure] [--format previous|immutable|both] [--json]
subclaim token [FILE|-] [--cloud ...] [--format ...] [--json]
subclaim check POLICY|- (OWNER/REPO [context] | --token FILE|-) [--cloud ...] [--json]
```

Context: `--branch`, `--tag`, `--ref`, `--event`, `--environment`, `--owner-id`, `--repo-id`, `--job-workflow-ref`.
A token is read from a file or stdin, never from an argument, so that it does not land in shell history.

| Exit code | Meaning |
| :-- | :-- |
| 0 | Explained, or the policy matches |
| 1 | The policy does not match |
| 2 | Usage error or unreadable input |
| 3 | Undecided: the policy uses something that was not evaluated |

## Dependencies

No runtime dependencies. Development: `typescript`, `@types/node`, `@biomejs/biome` (lint and format) and `playwright`
(runs the page in a real browser; the page is the product, so it is tested as one). Node.js 22 or later.

## Test plan

- Core: every example subject in GitHub's reference, encoding, invalid input, token decoding and its failures, each policy
  operator, each documented rejection rule, near-miss explanations, undecided paths. Generated snippets are fed back into
  the checker and must match their own subject and not the other format.
- CLI: exit codes, `--json`, stdin, and no token text in any output.
- Page, in Chromium under the CSP of `website/_headers`: every flow, zero requests and zero stored data after a token is
  pasted, no horizontal overflow, no console errors. The page's copy of the core must equal a fresh build.

## Left out

- Customised subject templates (`include_claim_keys`): recognised in a token, not generated.
- Signature verification, live lookups of repository IDs, and any call to GitHub or a cloud.
- GitHub Enterprise Server, other CI systems, HashiCorp Vault.
- `pull_request_target` and other pull request events: GitHub's page does not state their subject.
- Full CEL, IAM policy variables, `ForAllValues`/`ForAnyValue`, and non-string IAM operators (reported as undecided).
