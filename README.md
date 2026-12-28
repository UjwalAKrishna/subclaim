<img src="assets/logo.svg" alt="" width="240">

# subclaim

Shows the `sub` claim of a GitHub Actions OIDC token in the previous and the immutable format, writes the matching AWS, Google Cloud or Azure trust policy, and tells you why yours does not match.

```sh
npx subclaim explain octo-org/octo-repo --branch main --owner-id 123456 --repo-id 456789
```

Or use the page: <https://subclaim.pages.dev>. It runs in your browser and sends nothing.

[![The page showing both subjects, a policy, and why an old policy stops matching](assets/demo.gif)](assets/demo.mp4)

## Why

GitHub Actions jobs log in to a cloud with a token whose `sub` claim the cloud compares with your trust policy. GitHub changed the default for repositories created, renamed or transferred after 15 July 2026:

```text
before  repo:octo-org/octo-repo:ref:refs/heads/main
now     repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main
```

A policy written for one does not match the other. Older repositories keep the previous format until they opt in. GitHub Enterprise Server does not have the immutable format.

## Quick start

Needs Node.js 22 or later.

Get the two IDs of your repository:

```sh
gh api repos/OWNER/REPO --jq '.owner.id, .id'
```

To see which format GitHub uses for it now, look at `use_immutable_subject` and `sub_claim_prefix` in:

```sh
gh api repos/OWNER/REPO/actions/oidc/customization/sub
```

Save the trust policy you have as `trust.json`, then test it:

```sh
npx subclaim check trust.json octo-org/octo-repo --branch main --owner-id 123456 --repo-id 456789
```

```text
MATCH  previous format repo:octo-org/octo-repo:ref:refs/heads/main
  AWS condition block
  + StringLike sub "repo:octo-org/octo-repo:*"

NO MATCH  immutable format repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main
  AWS condition block
  x StringLike sub "repo:octo-org/octo-repo:*"
      token has "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main"
      The policy uses the previous format and the token uses the immutable one. Add the owner and repository IDs.
```

Print a policy that accepts both while you move:

```sh
npx subclaim explain octo-org/octo-repo --branch main --owner-id 123456 --repo-id 456789 --cloud aws
```

## Commands

| Command | What it does |
| :-- | :-- |
| `explain OWNER/REPO` | Prints the subject of a job in both formats, and why it looks that way |
| `token [FILE\|-]` | Decodes a token, or JSON claims, from a file or stdin |
| `check POLICY\|-` | Tests a policy against a job, or against `--token FILE\|-` |

| Option | Meaning |
| :-- | :-- |
| `--branch`, `--tag`, `--ref` | The git ref the job runs on |
| `--event pull_request` | The run was triggered by a pull request |
| `--environment` | The job's environment. It replaces the ref in the subject |
| `--owner-id`, `--repo-id` | Needed for the immutable format |
| `--job-workflow-ref` | The reusable workflow the job calls, for policies that test it |
| `--cloud aws\|gcp\|azure` | Which policy to print, or which cloud a policy is for |
| `--format previous\|immutable\|both` | Default: both when the IDs are known |
| `--json` | Print JSON |

Exit codes: 0 explained or matching, 1 not matching, 2 usage error or unreadable input, 3 undecided. When `check` tests both formats, it exits with 0 only if both match; use `--format` to test one.

## What the checker reads

| Cloud | Input | Evaluated |
| :-- | :-- | :-- |
| AWS | Trust policy, statement or `Condition` block | The six string operators and their `...IfExists` forms, on the claims IAM lists for GitHub |
| Google Cloud | Attribute condition, `gcloud` command with `--attribute-condition`, `principal://` or `principalSet://` | `==` `!=` `&&` `\|\|` `!` `in` `startsWith` `endsWith` `contains` `has` |
| Azure | Federated credential JSON, a subject, or a flexible expression | Exact subject, issuer and audience; `eq` `matches` `and` |

It also warns about a wildcard in the owner, a missing limit on `sub`, conditions that rely on names only, and subjects over the 127 characters that `google.subject` allows.

## Limits

- "Match" means the conditions that were read are met, according to the cloud's documentation. It has not been tried against a real AWS, Google Cloud or Azure account. The immutable prefix was compared with what GitHub's API reports for this repository, and is the same.
- Signatures and expiry are not verified.
- Whatever is not in the table above gives "undecided" and names the part.
- Customised subjects are recognised in a token, but not predicted from a job.
- GitHub does not document the subject for `pull_request_target` and similar events, so subclaim refuses to predict it. Decode a token from a real run.

The rules come only from pages by GitHub, AWS, Google and Microsoft, opened on 28 December 2026. [docs/SOURCES.md](docs/SOURCES.md) lists them and notes where they disagree.

## Your token

A GitHub OIDC token is a credential until it expires. The CLI reads it from a file or stdin, never from an argument, does not print it back, and has no network code. The page decodes it in the browser; a test in Chromium pastes a token and checks that no request follows, that nothing is stored, and that the page works offline. The page's security policy only allows connections to its own site.

## Development

```sh
npm ci
npm run lint && npm run typecheck && npm run build && npm test
npx playwright install chromium && npm run test:page
```

`src/core` is shared: `npm run build:site` copies its build into `website/core`, and a test fails if the two differ. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SPEC.md](SPEC.md).

## Licence

[MIT](LICENSE). Not affiliated with GitHub, Amazon, Google or Microsoft.
