# Sources

Every claim format, policy syntax and limit in subclaim comes from a page that was opened on **2026-12-28**. If a page
changes, the page wins; please open an issue.

## GitHub

| Page | Used for |
| :-- | :-- |
| <https://docs.github.com/en/actions/reference/security/oidc> | The previous and immutable `sub` formats and their examples; which of environment, `pull_request` and ref is used; `:` written as `%3A`; the 15 July 2026 date; the claim list; customised subjects; the per-cloud condition examples |
| <https://docs.github.com/en/actions/concepts/security/openid-connect> | The example token that the tests are modelled on |
| <https://github.blog/changelog/2026-04-23-immutable-subject-claims-for-github-actions-oidc-tokens/> | Who gets the immutable format, opting in, and that the separator changed from `-` to `@` on 10 June 2026 |
| <https://docs.github.com/en/rest/actions/oidc> | `use_immutable_subject` and `sub_claim_prefix` in the subject customisation endpoint |
| <https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws> | The `sts.amazonaws.com` audience and the trust policy example |
| <https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-google-cloud-platform> | The issuer URL for the provider |
| <https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-azure> | The `api://AzureADTokenExchange` audience |

## AWS

| Page | Used for |
| :-- | :-- |
| <https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_create_for-idp_oidc.html> | The trust policy for GitHub; that IAM refuses a policy without a limit on `sub` |
| <https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html> | Which GitHub claims are condition keys |
| <https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html> | String operators, wildcards, `...IfExists`, and what happens when a key is missing |
| <https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-logic-multiple-context-keys-or-values.html> | AND between operators and keys, OR between values, NOR for negated operators |
| <https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition.html> | Key names are not case-sensitive |

## Google Cloud

| Page | Used for |
| :-- | :-- |
| <https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines> | The attribute mapping, attribute conditions, the `gcloud` command, principal identifiers, the advice to prefer numeric IDs |
| <https://docs.cloud.google.com/iam/docs/workload-identity-federation> | The 127-character limit of `google.subject`; that only a condition that evaluates to true accepts a credential |
| <https://github.com/google/cel-spec/blob/master/doc/langdef.md> | CEL operators, string functions, `has`, string escapes, and how `&&` and `\|\|` treat errors |

## Azure

| Page | Used for |
| :-- | :-- |
| <https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-create-trust> | The federated credential JSON and the `az` command |
| <https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-considerations> | Exact matching, no wildcards, the 600-character limit |
| <https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-flexible-federated-identity-credentials> | The flexible expression language, and that a GitHub expression has to match `sub` and an ID claim |
| <https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-github-immutable-subjects> | Keeping two credentials during a move |

## Where the pages disagree

- **AWS claims.** GitHub's AWS page says custom claims are unavailable in AWS. AWS's own key reference lists ten GitHub
  claims as condition keys. subclaim follows AWS.
- **`sub` in AWS policies.** The role guide says a GitHub trust policy without `sub` is refused. The key reference shows
  an example that has none. subclaim warns and quotes the role guide.
- **Pull requests in Azure.** Microsoft's page writes the subject as `pull-request`. GitHub, which issues the token,
  writes `pull_request`. subclaim follows GitHub and explains the difference when it meets the other spelling.

## Compared with GitHub itself

On 28 December 2026, `GET /repos/UjwalAKrishna/subclaim/actions/oidc/customization/sub` returned
`use_immutable_subject: true` and the prefix `repo:UjwalAKrishna@73129697/subclaim@1514199785`. That repository was
created the same day, and `subclaim explain` with the same names and IDs gives the same prefix. No token from a real run
was decoded.

## Not stated, so not claimed

- The subject for `pull_request_target` and the other pull request events. subclaim refuses to predict it.
- What the immutable format does to a customised subject that has no `repo` part.
