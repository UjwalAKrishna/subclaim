# Distribution plan

Work through the steps in order. Items marked "verify" depend on a third party and were not tested.

## Repository metadata

Description:

> Explain the GitHub Actions OIDC sub claim, previous and immutable, and test your AWS, Google Cloud or Azure trust policy against it. Runs locally.

Topics: `github-actions`, `oidc`, `openid-connect`, `trust-policy`, `workload-identity-federation`, `federated-credentials`, `aws-iam`, `google-cloud`, `azure`, `jwt`, `cli`, `typescript`, `developer-tools`

## 1. Before going public

- [ ] GitHub Actions did not start jobs on this account while this was built (spending limit). Resolve that, or make the repository public, then run CI on `develop` and see it pass. It has only been checked on one Windows machine
- [ ] Open the pages in `docs/SOURCES.md` again if some time has passed since 28 December 2026
- [ ] If you have a cloud account, try one immutable subject for real. Nothing here was tried against a live cloud
- [ ] Settings > General > Change visibility
- [ ] Enable private vulnerability reporting (`SECURITY.md` points to it)

## 2. npm

- [ ] `npm view subclaim` still returns "not found" (checked on 28 December 2026)
- [ ] GitHub: Settings > Environments, create `npm`; add a short-lived npm token as the secret `NPM_TOKEN` for the first release
- [ ] After the first publish, configure trusted publishing on npmjs.com for `release.yml` and the environment `npm`, then delete the secret

`release.yml` publishes with provenance, which needs a public repository.

## 3. Release v1.0.0

- [ ] Set the date in `CHANGELOG.md`, merge `develop` into `main` through a pull request
- [ ] Tag `main` with `v1.0.0` and push the tag. `release.yml` tests, publishes to npm and creates the GitHub Release
- [ ] In an empty directory, run `npx subclaim --version`

## 4. Cloudflare Pages

- [ ] Deploy `website/` from `main`:

```sh
npx wrangler login
npx wrangler pages project create subclaim --production-branch main
npx wrangler pages deploy website --project-name subclaim
```

- [ ] Check that the address is `https://subclaim.pages.dev`. If Cloudflare adds a suffix, replace the address in `website/`, `package.json`, `README.md` and these documents
- [ ] On the live site, check that the `Content-Security-Policy` header is present, paste the example claims, and see that the network tab stays empty

## 5. Social preview

- [ ] Settings > General > Social preview, upload `assets/og-preview.png`

## 6. Tell people

Use `launch-pack.md` after steps 1 to 5. The most useful place is an existing question from someone whose login broke, answered with the specific fix and not only a link.

## Upkeep

When a source page changes: update the rule, its test and the date in `docs/SOURCES.md`, run `npm run build:site`, and raise the `?v=` numbers in `scripts/sync-site.mjs`, `website/app.js` and `website/index.html`.
