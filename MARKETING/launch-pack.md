# Launch pack

Post only after the repository is public, the package is on npm and the site is deployed. Fill in every bracketed placeholder, or delete the sentence.

## Hacker News

Title:

> Show HN: Subclaim – see why your cloud rejects a GitHub Actions OIDC token

First comment:

> GitHub Actions tokens carry a `sub` claim that AWS, Google Cloud and Azure compare with your trust policy. Repositories created, renamed or transferred after 15 July 2026 get a new default: `repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main` instead of `repo:octo-org/octo-repo:ref:refs/heads/main`. A policy written for one does not match the other.
>
> subclaim shows both for a job you describe or a token you paste, writes the matching policy, and tests the policy you have. When it does not match, it says which part differs: missing IDs, an environment instead of a branch, a wildcard in an exact comparison.
>
> It is a static page and a CLI on the same code. Nothing you paste leaves the page; go offline first if you want to be sure. When it meets something it does not evaluate, such as a CEL regular expression, it says "undecided" and does not guess.
>
> The rules come from the vendors' documentation, listed in the repository with the places where the pages contradict each other. I have not tested it against live cloud accounts. [Remove this sentence if you have.]
>
> [Your own reason for building it.]

## Reddit

Read each subreddit's rules on self-promotion before posting; they change.

### r/devops, r/aws, r/AZURE, r/googlecloud

Title: GitHub Actions OIDC subjects now contain IDs: how to check your trust policy

> If a new or renamed repository cannot assume its role any more, look at the `sub` claim. The default now has the owner and repository IDs in it, so `repo:octo-org/octo-repo:*` no longer matches.
>
> To move without an outage: accept both subjects, opt the repository in, run the workflow, remove the old subject.
>
> I made a small page that writes both policies and tests yours: [link]. It runs in the browser; there is also a CLI.

Adapt the policy example to the subreddit's cloud.

## X

1. GitHub Actions OIDC tokens have a new default `sub` claim, with owner and repository IDs. If a new or renamed repository cannot log in to your cloud, this may be why.
2. subclaim shows the claim in both formats, writes the matching AWS, Google Cloud or Azure policy, and tells you why yours does not match. [link]
3. Static page, no backend. Pasted tokens stay in the page. Also `npx subclaim`.

## LinkedIn

> A trust policy between GitHub Actions and a cloud account comes down to comparing one string. GitHub changed that string for repositories created, renamed or transferred after 15 July 2026, to stop a recycled name from inheriting someone else's access.
>
> subclaim is a small open source page and command line tool that shows both versions, writes the policy, and explains why an existing one does not match.
>
> [Your own experience here.]
>
> [link]

## Answering questions

- GitHub's own `github/actions-oidc-debugger` action prints the claims of a real run. It fits well with subclaim: paste its output.
- `oidcwhy` is another tool in this area. Do not claim that nothing else does this.
- AWS, Google and Microsoft each document their own side. Link to them from `docs/SOURCES.md` when someone wants the authoritative text.

## Directories

Verify before submitting that each still accepts free submissions: Terminal Trove, Console.dev, AlternativeTo, LibHunt, DevHunt.
