import assert from "node:assert/strict";
import { test } from "node:test";
import { type Claims, checkPolicy, decodeToken } from "../src/core/index.ts";
import { globMatch } from "../src/core/match.ts";
import { claimsFor, IMMUTABLE, PAYLOAD, PREVIOUS } from "./helpers.ts";

const KEY = "token.actions.githubusercontent.com";
const token = decodeToken(
  JSON.stringify({ ...PAYLOAD, aud: "sts.amazonaws.com" }),
).claims;

const aws = (condition: object, extra: object = {}) =>
  JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: {
          Federated: `arn:aws:iam::123456123456:oidc-provider/${KEY}`,
        },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: condition,
        ...extra,
      },
    ],
  });
const sub = (operator: string, value: unknown) =>
  aws({ [operator]: { [`${KEY}:sub`]: value } });

function expectAll(cases: [string, Claims, string, RegExp?][]) {
  for (const [policy, claims, verdict, note] of cases) {
    const result = checkPolicy(policy, claims);
    assert.equal(result.verdict, verdict, policy);
    if (note) {
      const text = [
        ...result.steps.map((step) => step.note),
        ...result.warnings,
      ].join("\n");
      assert.match(text, note, policy);
    }
  }
}

test("globMatch: * is any run, ? is one character, and long input is quick", () => {
  const cases: [string, string, boolean][] = [
    ["*", "", true],
    ["a*c", "abbc", true],
    ["a*c", "abbd", false],
    ["a?c", "abc", true],
    ["a?c", "ac", false],
    ["*b*b*", "abab", true],
    ["a.c", "abc", false],
  ];
  for (const [pattern, value, expected] of cases) {
    assert.equal(globMatch(pattern, value), expected, `${pattern} ${value}`);
  }
  const started = performance.now();
  assert.equal(globMatch(`${"*a".repeat(20)}b`, "a".repeat(5000)), false);
  assert.ok(performance.now() - started < 2000);
});

test("aws: string operators", () => {
  const claims = claimsFor({}, "previous");
  const upper = PREVIOUS.toUpperCase();
  expectAll([
    [sub("StringEquals", PREVIOUS), claims, "match"],
    [sub("StringEquals", ["repo:x/y:pull_request", PREVIOUS]), claims, "match"],
    [
      sub("StringEquals", "repo:octo-org/octo-repo:*"),
      claims,
      "no-match",
      /exact/,
    ],
    [sub("StringEquals", upper), claims, "no-match", /upper and lower case/],
    [sub("StringEqualsIgnoreCase", upper), claims, "match"],
    [sub("StringLike", "repo:octo-org/octo-repo:*"), claims, "match"],
    [
      sub("StringLike", "repo:octo-org/octo-repo:ref:refs/heads/mai?"),
      claims,
      "match",
    ],
    [sub("StringNotEquals", PREVIOUS), claims, "no-match"],
    [sub("StringNotLike", "repo:other/*"), claims, "match"],
    [
      sub("ForAnyValue:StringEquals", PREVIOUS),
      claims,
      "undecided",
      /not evaluated/,
    ],
    [
      sub("StringEquals", `repo:$${"{aws:username}"}/x`),
      claims,
      "undecided",
      /variables/,
    ],
  ]);
});

test("aws: explains why a subject was refused", () => {
  const previous = claimsFor({}, "previous");
  const immutable = claimsFor();
  const production = claimsFor({ environment: "prod" });
  const colon = claimsFor({ environment: "a:b" });
  expectAll([
    [
      sub("StringEquals", PREVIOUS),
      immutable,
      "no-match",
      /Add the owner and repository IDs/,
    ],
    [
      sub("StringLike", "repo:octo-org/*"),
      immutable,
      "no-match",
      /Add the owner and repository IDs/,
    ],
    [
      sub("StringEquals", IMMUTABLE),
      previous,
      "no-match",
      /still uses the previous/,
    ],
    [
      sub("StringEquals", IMMUTABLE.replace("456789", "456780")),
      immutable,
      "no-match",
      /numeric IDs differ/,
    ],
    [
      sub("StringEquals", IMMUTABLE),
      production,
      "no-match",
      /references an environment/,
    ],
    [
      sub(
        "StringEquals",
        "repo:octo-org@123456/octo-repo@456789:environment:a:b",
      ),
      colon,
      "no-match",
      /%3A/,
    ],
  ]);
  const [step] = checkPolicy(
    sub("StringEquals", "repo:octo-org/other:pull_request"),
    claimsFor({ event: "pull_request" }, "previous"),
  ).steps;
  assert.equal(step?.note, null);
});

test("aws: an @ inside a tag name is not taken for an ID", () => {
  const claims = claimsFor({ tag: "pkg@1" }, "previous");
  expectAll([
    [
      sub("StringEquals", "repo:octo-org/octo-repo:ref:refs/tags/pkg@2"),
      claims,
      "no-match",
    ],
    [
      sub("StringEquals", "repo:octo-org/octo-repo:ref:refs/tags/pkg@1"),
      claims,
      "match",
    ],
  ]);
});

test("aws: every operator and key has to match", () => {
  const good = { [`${KEY}:sub`]: PAYLOAD.sub };
  expectAll([
    [
      aws({ StringEquals: { ...good, [`${KEY}:aud`]: "sts.amazonaws.com" } }),
      token,
      "match",
    ],
    [
      aws({ StringEquals: { ...good, [`${KEY}:aud`]: "other" } }),
      token,
      "no-match",
    ],
    [
      aws({
        StringEquals: good,
        StringLike: { [`${KEY}:ref`]: "refs/tags/*" },
      }),
      token,
      "no-match",
    ],
    [
      aws({ StringEquals: good, Bool: { "aws:SecureTransport": "true" } }),
      token,
      "undecided",
    ],
    [
      aws({ StringEquals: { ...good, [`${KEY}:event_name`]: "push" } }),
      token,
      "undecided",
      /does not list event_name/,
    ],
    [
      aws({ StringEquals: { ...good, [`${KEY}:workflow`]: "x" } }),
      token,
      "no-match",
      /no such claim/,
    ],
    [
      aws({
        StringEquals: good,
        StringEqualsIfExists: { [`${KEY}:workflow`]: "x" },
      }),
      token,
      "match",
    ],
    [
      aws({
        StringEquals: good,
        StringNotEquals: { [`${KEY}:workflow`]: "x" },
      }),
      token,
      "match",
    ],
    [
      aws({ StringEquals: { [`${KEY.toUpperCase()}:SUB`]: PAYLOAD.sub } }),
      token,
      "match",
    ],
  ]);
});

test("aws: statements are alternatives, and Deny wins", () => {
  const statement = (Effect: string, value: string) => ({
    Effect,
    Condition: { StringLike: { [`${KEY}:sub`]: value } },
  });
  const policy = (...Statement: object[]) => JSON.stringify({ Statement });
  const claims = claimsFor({}, "previous");
  const other = statement("Allow", "repo:octo-org/other:*");
  const mine = statement("Allow", "repo:octo-org/octo-repo:*");
  expectAll([
    [policy(other, mine), claims, "match"],
    [policy(other), claims, "no-match"],
    [
      policy(mine, statement("Deny", "*:refs/heads/main")),
      claims,
      "no-match",
      /Deny/,
    ],
    [policy(mine, statement("Deny", "*:pull_request")), claims, "match"],
  ]);
});

test("aws: a statement for another provider or action does not count", () => {
  const condition = { StringEquals: { [`${KEY}:sub`]: PREVIOUS } };
  const claims = claimsFor({}, "previous");
  expectAll([
    [
      aws(condition, { Principal: { Federated: "accounts.google.com" } }),
      claims,
      "no-match",
      /Principal/,
    ],
    [aws(condition, { Principal: "*" }), claims, "no-match", /Principal/],
    [
      aws(condition, { Action: "sts:AssumeRole" }),
      claims,
      "no-match",
      /Action/,
    ],
    [aws(condition, { Action: ["sts:TagSession", "sts:*"] }), claims, "match"],
  ]);
});

test("aws: reads the ways a condition is usually pasted", () => {
  const block = { StringEquals: { [`${KEY}:sub`]: PREVIOUS } };
  const claims = claimsFor({}, "previous");
  expectAll([
    [JSON.stringify(block), claims, "match"],
    [JSON.stringify({ Condition: block }), claims, "match"],
    [`"Condition": ${JSON.stringify(block)},`, claims, "match"],
  ]);
});

test("aws: warns about conditions that are too wide", () => {
  const claims = claimsFor();
  expectAll([
    [
      sub("StringLike", "*"),
      claims,
      "match",
      /every subject.*\n.*does not limit/,
    ],
    [
      aws({ StringEquals: { [`${KEY}:aud`]: "sts.amazonaws.com" } }),
      claims,
      "match",
      /does not limit/,
    ],
    [aws({}, { Condition: undefined }), claims, "match", /does not limit/],
    [
      sub("StringLike", "repo:octo-org*"),
      claims,
      "match",
      /owners other than yours/,
    ],
    [
      sub("StringLike", "repo:octo-org@123456/octo-repo@456789*"),
      claims,
      "match",
      /longer IDs/,
    ],
  ]);
  const safe = "repo:octo-org@123456/octo-repo@456789:*";
  assert.deepEqual(checkPolicy(sub("StringLike", safe), claims).warnings, []);
});

test("gcp: documented conditions and the supported part of CEL", () => {
  const claims = claimsFor();
  expectAll([
    [
      "assertion.repository_owner=='octo-org'",
      claims,
      "match",
      /Google recommends/,
    ],
    [
      "assertion.repository_owner=='octo-org' && assertion.ref=='refs/heads/main'",
      claims,
      "match",
    ],
    [`assertion.sub == "${IMMUTABLE}"`, claims, "match"],
    [
      `(assertion.sub=='${PREVIOUS}')`,
      claims,
      "no-match",
      /Add the owner and repository IDs/,
    ],
    ["assertion.repository_id in ['1', '456789']", claims, "match"],
    ["assertion.repository_id in ['1', '2']", claims, "no-match"],
    [
      "assertion.sub.startsWith('repo:octo-org/')",
      claims,
      "no-match",
      /Add the owner/,
    ],
    ["assertion.sub.startsWith('repo:octo-org@123456/')", claims, "match"],
    [
      "assertion.ref.endsWith('/main') && assertion.sub.contains('octo')",
      claims,
      "match",
    ],
    ["!(assertion.ref != 'refs/heads/main')", claims, "match"],
    [
      "google.subject.contains('octo') && attribute.repository_id == '456789'",
      claims,
      "match",
      /Assumes the mapping attribute/,
    ],
    ["assertion.ref == 'x' || assertion.ref == 'y' || true", claims, "match"],
    ["true || false && assertion.ref == 'x'", claims, "match"],
  ]);
});

test("gcp: missing claims, unknown claims and unsupported syntax", () => {
  const claims = claimsFor();
  expectAll([
    [
      "assertion.environment == 'prod'",
      claims,
      "no-match",
      /no assertion.environment/,
    ],
    [
      "assertion.environment == 'prod' || assertion.ref == 'refs/heads/main'",
      claims,
      "match",
    ],
    ["assertion.environment != 'prod'", claims, "no-match", /Error/],
    ["has(assertion.environment)", claims, "no-match"],
    ["!has(assertion.environment)", claims, "match"],
    [
      "assertion.actor == 'octocat'",
      claims,
      "undecided",
      /actor was not given/,
    ],
    [
      "assertion.actor == 'octocat' && assertion.ref == 'x'",
      claims,
      "no-match",
    ],
    [
      "assertion.repository_id == 456789",
      claims,
      "undecided",
      /quote the value/,
    ],
    [
      "assertion.sub.matches('^repo:')",
      claims,
      "undecided",
      /matches\(\) is not/,
    ],
    ["assertion.sub.split(':')[0] == 'repo'", claims, "undecided"],
    ["assertion.sub ==", claims, "undecided", /Expected a value/],
    ["assertion.sub", claims, "undecided"],
    [
      `${"(".repeat(500)}assertion.ref${")".repeat(500)}`,
      claims,
      "undecided",
      /nested/,
    ],
    [`${"!".repeat(5000)}assertion.ref`, claims, "undecided", /nested/],
  ]);
});

test("gcp: reads condition and mapping from a gcloud command", () => {
  const command = (mapping: string, condition: string) =>
    `gcloud iam workload-identity-pools providers create-oidc p \\\n  --attribute-mapping="${mapping}" \\\n  --attribute-condition=${condition}`;
  const claims = claimsFor();
  expectAll([
    [
      command(
        "google.subject=assertion.sub,attribute.repo=assertion.repository_id",
        "\"attribute.repo=='456789'\"",
      ),
      claims,
      "match",
    ],
    [
      command("google.subject=assertion.sub", "\"attribute.repo=='456789'\""),
      claims,
      "undecided",
      /does not define/,
    ],
    [
      command(
        "google.subject=assertion.sub,attribute.o=assertion.sub.split('/')[0]",
        "'attribute.o==\"x\"'",
      ),
      claims,
      "undecided",
      /not a plain claim/,
    ],
  ]);
  assert.throws(
    () => checkPolicy("gcloud auth login", claims),
    /no --attribute/,
  );
});

test("gcp: principals", () => {
  const pool =
    "iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/pool";
  const claims = claimsFor();
  const long = claimsFor({ branch: "x".repeat(120) });
  expectAll([
    [`principal://${pool}/subject/${IMMUTABLE}`, claims, "match"],
    [
      `--member="principal://${pool}/subject/${PREVIOUS}"`,
      claims,
      "no-match",
      /Add the owner/,
    ],
    [
      `principalSet://${pool}/attribute.repository/octo-org/octo-repo`,
      claims,
      "match",
      /Assumes the mapping/,
    ],
    [`principalSet://${pool}/group/team`, claims, "undecided"],
    [
      `principal://${pool}/subject/${long.values.sub}`,
      long,
      "no-match",
      /cannot exceed 127/,
    ],
    [
      `principal://${pool.replace("123", "my-project")}/subject/${IMMUTABLE}`,
      claims,
      "match",
      /project number/,
    ],
  ]);
  assert.throws(
    () => checkPolicy(`principalSet://${pool}/subject/x`, claims),
    /documented form/,
  );
});

test("gcp: warns when the subject is over the google.subject limit", () => {
  const claims = claimsFor({ branch: "x".repeat(120) });
  expectAll([
    ["assertion.repository_id=='456789'", claims, "match", /limit of 127/],
  ]);
});

const credential = (extra: object) =>
  JSON.stringify({
    name: "github",
    issuer: `https://${KEY}`,
    audiences: ["api://AzureADTokenExchange"],
    ...extra,
  });

test("azure: federated credentials", () => {
  const claims = claimsFor();
  const good = JSON.parse(credential({ subject: IMMUTABLE }));
  const old = JSON.parse(credential({ subject: PREVIOUS }));
  expectAll([
    [JSON.stringify(good), claims, "match"],
    [JSON.stringify(old), claims, "no-match", /Add the owner/],
    [JSON.stringify([old, good]), claims, "match"],
    [JSON.stringify({ properties: good }), claims, "match"],
    [
      credential({ subject: IMMUTABLE, issuer: `https://${KEY}/` }),
      claims,
      "match",
    ],
    [
      credential({ subject: IMMUTABLE, issuer: "https://x.example" }),
      claims,
      "no-match",
      /issuer is/,
    ],
    [
      credential({ subject: IMMUTABLE, audiences: ["x"] }),
      claims,
      "no-match",
      /recommended/,
    ],
    [
      credential({ subject: "repo:octo-org@123456/*" }),
      claims,
      "no-match",
      /does not support wildcards/,
    ],
    [IMMUTABLE, claims, "match"],
    [
      "repo:octo-org@123456/octo-repo@456789:pull-request",
      claimsFor({ event: "pull_request" }),
      "no-match",
      /underscore/,
    ],
  ]);
  const real = { ...PAYLOAD, sub: IMMUTABLE };
  expectAll([
    [
      JSON.stringify(good),
      decodeToken(JSON.stringify(real)).claims,
      "no-match",
      /recommended/,
    ],
  ]);
});

test("azure: flexible expressions follow Microsoft's rules for GitHub", () => {
  const claims = claimsFor();
  const like =
    "claims['sub'] matches 'repo:octo-org@123456/octo-repo@456789:*'";
  const id = "claims['repository_id'] eq '456789'";
  const flexible = (value: string) =>
    credential({ claimsMatchingExpression: { value, languageVersion: 1 } });
  expectAll([
    [`${like} and ${id}`, claims, "match"],
    [flexible(`${like} and ${id}`), claims, "match"],
    [flexible(like), claims, "no-match", /at least one of these/],
    [id, claims, "no-match", /to match the sub claim/],
    [
      `${like} and claims['repository_id'] matches '4*'`,
      claims,
      "no-match",
      /supports only: eq/,
    ],
    [
      `${like} and ${id} and claims['actor'] eq 'x'`,
      claims,
      "no-match",
      /can only use/,
    ],
    [`${like} and claims['repository_id'] eq '1'`, claims, "no-match"],
    [
      `claims['sub'] matches 'repo:octo-org/octo-repo:*' and ${id}`,
      claims,
      "no-match",
      /Add the owner/,
    ],
    [`${like} or ${id}`, claims, "undecided", /documented form/],
    [`${like} and `, claims, "undecided"],
    [
      `claims['sub'] matches 'repo:octo-*' and ${id}`,
      claims,
      "match",
      /owners other/,
    ],
    [
      credential({
        subject: IMMUTABLE,
        claimsMatchingExpression: { value: like },
      }),
      claims,
      "no-match",
      /must be null/,
    ],
  ]);
});

test("refuses input that is not a policy", () => {
  const claims = claimsFor();
  const cases: [string, RegExp, ("aws" | "gcp" | "azure")?][] = [
    ["", /no policy/],
    ["hello", /does not look like/],
    ["{}", /does not look like/],
    ["{}", /no Statement or Condition/, "aws"],
    ["{", /not valid JSON/, "aws"],
    ["[]", /must be a JSON object/, "aws"],
    ['{"Statement": []}', /at least one/, "aws"],
    ['{"Condition": 1}', /must be a JSON object/, "aws"],
    ['{"Condition": {"StringEquals": "x"}}', /object of keys/, "aws"],
    ["{}", /neither a subject/, "azure"],
    ["[]", /at least one/, "azure"],
    ["a\nb", /Paste a federated/, "azure"],
  ];
  for (const [policy, message, cloud] of cases) {
    assert.throws(() => checkPolicy(policy, claims, cloud), message, policy);
  }
});
