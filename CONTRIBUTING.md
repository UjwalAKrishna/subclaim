# Contributing to subclaim

Thanks for considering a contribution. This document covers local setup, the branch and commit conventions, and how to open a pull request.

## Setup

Requirements: Node.js 22 or newer and npm.

```sh
git clone https://github.com/UjwalAKrishna/subclaim.git
cd subclaim
npm ci
```

Before opening a pull request, run the same checks CI runs:

```sh
npm run lint
npm run typecheck
npm run build
npm test
npx playwright install chromium
npm run test:page
```

All of them must pass. The page tests use the local port 19000.

The page runs the same core as the CLI. After changing `src/core`, run `npm run build:site` and commit the result in `website/core`.

## Branches

Branch from `develop` and use one of these prefixes, followed by a short kebab-case description:

- `feat/` for new behaviour
- `fix/` for bug fixes
- `core/` for foundational repository and tooling work
- `docs/` for documentation changes
- `chore/` for maintenance that does not change behaviour
- `refactor/` for internal restructuring without behaviour changes

Example: `fix/azure-subject-length`.

## Commits

Commits follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short imperative summary>
```

- Keep each commit to one logical change.
- Use a lower-case subject with no trailing full stop.
- Add a body only when the reason for the change is not obvious from the subject.

Examples:

```
feat(aws): evaluate StringEqualsIgnoreCase
fix(token): accept a Bearer prefix
docs(sources): record the new Azure page
```

## Pull requests

- Open pull requests against `develop`, not `main`.
- Keep pull requests focused. Split unrelated changes into separate pull requests.
- Describe what changed and how you tested it. The pull request template lists the expected sections.
- Make sure CI passes on Linux, macOS and Windows before requesting review.

## Scope

subclaim is intentionally small. Features outside the scope described in [SPEC.md](SPEC.md) are unlikely to be accepted. Open an issue to discuss a proposal before writing code.

Two rules are strict:

- A claim format, policy rule or limit needs a page by GitHub, AWS, Google or Microsoft that says so, listed in [docs/SOURCES.md](docs/SOURCES.md) with the date you opened it. Without one, the checker answers "undecided".
- Nothing may send, store or log what a user pastes. The page tests check this in a real browser.

## Conduct

Participation in this project is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
