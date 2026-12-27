import {
  type Claims,
  type ContextInput,
  explainContext,
  withSubject,
} from "../src/core/index.ts";

export const PREVIOUS = "repo:octo-org/octo-repo:ref:refs/heads/main";
export const IMMUTABLE =
  "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main";

/** Claims in the shape of the example token in GitHub's OpenID Connect documentation. */
export const PAYLOAD = {
  jti: "example-id",
  sub: "repo:octo-org/octo-repo:environment:prod",
  environment: "prod",
  aud: "https://github.com/octo-org",
  ref: "refs/heads/main",
  sha: "example-sha",
  repository: "octo-org/octo-repo",
  repository_owner: "octo-org",
  repository_id: "74",
  repository_owner_id: "65",
  event_name: "workflow_dispatch",
  job_workflow_ref:
    "octo-org/octo-automation/.github/workflows/oidc.yml@refs/heads/main",
  iss: "https://token.actions.githubusercontent.com",
  nbf: 1632492967,
  exp: 1632493867,
  iat: 1632493567,
};

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** An unsigned stand-in: the last part is not a signature. */
export function jwt(payload: object, signature = "c2lnbmF0dXJl"): string {
  const header = { typ: "JWT", alg: "RS256", kid: "example-key-id" };
  return `${encode(header)}.${encode(payload)}.${signature}`;
}

export function claimsFor(
  input: Partial<ContextInput> = {},
  format: "previous" | "immutable" = "immutable",
): Claims {
  const explanation = explainContext({
    repository: "octo-org/octo-repo",
    ownerId: "123456",
    repoId: "456789",
    ...(input.environment || input.event || input.tag
      ? {}
      : { branch: "main" }),
    ...input,
  });
  const sub = explanation.subjects[format];
  if (sub === null) {
    throw new Error(`no ${format} subject`);
  }
  return withSubject(explanation.claims, sub);
}
