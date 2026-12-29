# Security Policy

## Supported versions

Only the latest release of subclaim receives security fixes. Older versions are not patched; upgrade to the most recent release.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report vulnerabilities through GitHub private vulnerability reporting on this repository: go to the **Security** tab and choose **Report a vulnerability**. This keeps the report private between you and the maintainers until a fix is available.

Include:

- the subclaim version (`subclaim --version`) and Node.js version
- the steps or input needed to reproduce the issue
- the impact you expect

You can expect an acknowledgement within a few business days. Confirmed issues are fixed in a new release, and the advisory is published once users have had a reasonable chance to upgrade.

## Scope

subclaim reads what you paste or the files you name, on your machine. The CLI makes no network requests. The page loads its own files, sends nothing afterwards, and stores nothing. A way to make either of them send, store or print a pasted token is a security problem; please report it.

subclaim does not verify token signatures, and a "match" is a reading of the documentation, not a guarantee by the cloud. A wrong verdict is a bug. Report it privately if it hides that a policy is too wide.

A GitHub OIDC token is a credential until it expires. Do not include a live one in a report; the decoded claims are enough.
