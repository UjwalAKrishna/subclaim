import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ContextInput,
  decodeToken,
  explainClaims,
  explainContext,
  InputError,
} from "../src/core/index.ts";
import { IMMUTABLE, jwt, PAYLOAD, PREVIOUS } from "./helpers.ts";

const repository = "octo-org/octo-repo";
const ids = { ownerId: "123456", repoId: "456789" };

// Each expected value is an example from GitHub's OpenID Connect reference.
const documented: [string, Partial<ContextInput>, string][] = [
  [
    "environment",
    { environment: "Production", branch: "main" },
    "repo:octo-org/octo-repo:environment:Production",
  ],
  [
    "pull request",
    { event: "pull_request" },
    "repo:octo-org/octo-repo:pull_request",
  ],
  [
    "branch",
    { branch: "demo-branch" },
    "repo:octo-org/octo-repo:ref:refs/heads/demo-branch",
  ],
  [
    "tag",
    { tag: "demo-tag" },
    "repo:octo-org/octo-repo:ref:refs/tags/demo-tag",
  ],
  [
    "colon in an environment",
    { environment: "Production:V1" },
    "repo:octo-org/octo-repo:environment:Production%3AV1",
  ],
];
for (const [name, input, expected] of documented) {
  test(`builds GitHub's documented subject: ${name}`, () => {
    const { subjects } = explainContext({ repository, ...input });
    assert.equal(subjects.previous, expected);
    assert.equal(subjects.immutable, null);
  });
}

test("builds GitHub's documented immutable subject", () => {
  const { subjects } = explainContext({ repository, ...ids, branch: "main" });
  assert.deepEqual(subjects, { previous: PREVIOUS, immutable: IMMUTABLE });
});

test("an environment wins over a pull request, which wins over a ref", () => {
  const input = { repository, event: "pull_request", branch: "main" };
  assert.match(explainContext(input).subjects.previous ?? "", /:pull_request$/);
  assert.match(
    explainContext({ ...input, environment: "prod" }).subjects.previous ?? "",
    /:environment:prod$/,
  );
});

test("accepts a full ref where a short name is expected", () => {
  const { subjects } = explainContext({
    repository,
    branch: "refs/heads/release/1.x",
  });
  assert.equal(
    subjects.previous,
    "repo:octo-org/octo-repo:ref:refs/heads/release/1.x",
  );
});

const invalid: [string, ContextInput, RegExp][] = [
  ["no slash", { repository: "octo-repo", branch: "main" }, /OWNER\/REPO/],
  ["an extra part", { repository: "a/b/c", branch: "main" }, /OWNER\/REPO/],
  ["an @ in a name", { repository: "a@1/b", branch: "main" }, /OWNER\/REPO/],
  ["no context", { repository }, /branch, tag or ref/],
  ["two refs", { repository, branch: "a", tag: "b" }, /only one/],
  ["a short ref", { repository, ref: "main" }, /start with refs\//],
  ["a space in a ref", { repository, branch: "a b" }, /git refs cannot/],
  ["one ID", { repository, branch: "main", ownerId: "1" }, /both/],
  [
    "a name as ID",
    { repository, branch: "main", ownerId: "octo", repoId: "2" },
    /whole number/,
  ],
  [
    "an undocumented event",
    { repository, event: "pull_request_target", branch: "main" },
    /does not state/,
  ],
];
for (const [name, input, message] of invalid) {
  test(`refuses ${name}`, () => {
    assert.throws(
      () => explainContext(input),
      (error) => error instanceof InputError && message.test(error.message),
    );
  });
}

test("decodes a JWT and derives the immutable subject from its ID claims", () => {
  const { header, claims } = decodeToken(jwt(PAYLOAD));
  assert.equal(header?.alg, "RS256");
  assert.equal(claims.values.exp, "1632493867");
  const explanation = explainClaims(claims);
  assert.equal(explanation.actual, "previous");
  assert.deepEqual(explanation.subjects, {
    previous: "repo:octo-org/octo-repo:environment:prod",
    immutable: "repo:octo-org@65/octo-repo@74:environment:prod",
  });
});

test("derives the previous subject from an immutable one", () => {
  const { claims } = decodeToken(JSON.stringify({ sub: IMMUTABLE }));
  const explanation = explainClaims(claims);
  assert.equal(explanation.actual, "immutable");
  assert.equal(explanation.subjects.previous, PREVIOUS);
});

test("reads non-ASCII claims and a Bearer prefix", () => {
  const payload = { ...PAYLOAD, environment: "produção" };
  const { claims } = decodeToken(`  Bearer ${jwt(payload)}\n`);
  assert.equal(claims.values.environment, "produção");
});

test("does not derive another format from a customised subject", () => {
  const subjects = [
    "repository_owner:monalisa:repository_visibility:private",
    "repo:octo-org/octo-repo:environment:prod:job_workflow_ref:o/r/.github/workflows/oidc.yml@refs/heads/main",
    "repo:octo-org/octo-repo",
    "repo:octo-org@1/octo-repo:pull_request",
  ];
  for (const sub of subjects) {
    const explanation = explainClaims(
      decodeToken(JSON.stringify({ ...PAYLOAD, sub })).claims,
    );
    assert.equal(explanation.actual, "custom", sub);
    assert.deepEqual(explanation.subjects, { previous: null, immutable: null });
  }
});

test("notes an issuer that is not GitHub.com", () => {
  const { claims } = decodeToken(
    JSON.stringify({ ...PAYLOAD, iss: "https://issuer.example" }),
  );
  assert.match(explainClaims(claims).notes.join(" "), /issuer is not/);
});

test("refuses unreadable tokens without repeating them", () => {
  const secret = "s3cr3tvalue";
  const inputs = [
    "",
    secret,
    `${secret}.${secret}`,
    `${secret}.${secret}.${secret}`,
    `${secret}!.a.b`,
    `{"sub": ${secret}`,
    `{"sub": "${secret}`,
    `[1].${secret}.x`,
    `${Buffer.from("[]").toString("base64url")}.e30.${secret}`,
    secret.repeat(10_000),
  ];
  for (const input of inputs) {
    assert.throws(
      () => decodeToken(input),
      (error) => error instanceof InputError && !error.message.includes(secret),
    );
  }
  assert.throws(() => explainClaims(decodeToken("{}").claims), /no sub/);
});

test("a __proto__ claim is data", () => {
  const { claims } = decodeToken('{"sub":"x","__proto__":"y","a":[1]}');
  assert.deepEqual(Object.keys(claims.values), ["sub", "__proto__"]);
  assert.deepEqual(claims.unreadable, ["a"]);
  assert.equal(({} as Record<string, unknown>).y, undefined);
});
