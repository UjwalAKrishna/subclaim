import { checkAws } from "./check-aws.ts";
import { checkAzure } from "./check-azure.ts";
import { checkGcp } from "./check-gcp.ts";
import type { CheckResult } from "./match.ts";
import type { Cloud } from "./snippets.ts";
import { type Claims, InputError } from "./subject.ts";

/** Guesses which cloud a pasted policy belongs to. */
export function detectCloud(policy: string): Cloud | null {
  const text = policy.trim();
  if (/^claims\[|^"?repo:/.test(text)) {
    return "azure";
  }
  if (/^\[?\s*\{|^"/.test(text)) {
    if (/"(Statement|Condition|Effect|String\w+)"\s*:/.test(text)) {
      return "aws";
    }
    if (/"(subject|claimsMatchingExpression)"\s*:/.test(text)) {
      return "azure";
    }
    return null;
  }
  if (
    /^gcloud\s|principal(Set)?:\/\/|\b(assertion|attribute)\.\w|\bgoogle\.subject\b/.test(
      text,
    )
  ) {
    return "gcp";
  }
  return null;
}

/** Tests a pasted policy against claims that include a sub. */
export function checkPolicy(
  policy: string,
  claims: Claims,
  cloud?: Cloud,
): CheckResult {
  if (policy.trim() === "") {
    throw new InputError("There is no policy to test.");
  }
  if (claims.values.sub === undefined) {
    throw new InputError("The claims have no sub to test against.");
  }
  const chosen = cloud ?? detectCloud(policy);
  if (!chosen) {
    throw new InputError(
      "This does not look like an AWS, Google Cloud or Azure policy. Choose the cloud to see what is wrong with it.",
    );
  }
  const checker = { aws: checkAws, gcp: checkGcp, azure: checkAzure }[chosen];
  return { cloud: chosen, ...checker(policy, claims) };
}
