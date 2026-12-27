import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  CLOUDS,
  type Claims,
  checkPolicy,
  SOURCES,
  snippets,
  withSubject,
} from "../src/core/index.ts";
import { claimsFor, IMMUTABLE, PREVIOUS } from "./helpers.ts";

const contexts = [
  { branch: "main" },
  { tag: "v1.2.0" },
  { event: "pull_request" },
  { environment: "Production:V1" },
  { environment: 'it\'s $(here) `now` "ok" \\ !' },
];

/** Every policy text in the snippets for a cloud, one checkable text each. */
function policies(cloud: (typeof CLOUDS)[number], subjects: string[]) {
  return snippets(cloud, subjects).flatMap((snippet) =>
    snippet.title === "IAM principals"
      ? snippet.body.split("\n")
      : [snippet.body],
  );
}

for (const cloud of CLOUDS) {
  test(`${cloud}: each snippet accepts its own subject and only that one`, () => {
    for (const context of contexts) {
      const previous = claimsFor(context, "previous");
      const immutable = claimsFor(context, "immutable");
      const verdict = (policy: string, claims: Claims) =>
        checkPolicy(policy, claims).verdict;
      for (const policy of policies(cloud, [previous.values.sub ?? ""])) {
        assert.equal(verdict(policy, previous), "match", policy);
        assert.equal(verdict(policy, immutable), "no-match", policy);
      }
      for (const policy of policies(cloud, [immutable.values.sub ?? ""])) {
        assert.equal(verdict(policy, immutable), "match", policy);
        assert.equal(verdict(policy, previous), "no-match", policy);
      }
    }
  });

  test(`${cloud}: snippets for both formats accept both and nothing else`, () => {
    const claims = claimsFor();
    const accepted = (sub: string) =>
      policies(cloud, [PREVIOUS, IMMUTABLE]).filter(
        (policy) =>
          checkPolicy(policy, withSubject(claims, sub)).verdict === "match",
      ).length;
    assert.ok(accepted(PREVIOUS) > 0);
    assert.equal(accepted(PREVIOUS), accepted(IMMUTABLE));
    assert.equal(accepted("repo:octo-org/octo-repo:pull_request"), 0);
  });
}

test("aws: the policy has the shape of the example in the IAM guide", () => {
  const [snippet] = snippets("aws", [PREVIOUS]);
  assert.deepEqual(JSON.parse(snippet?.body ?? "").Statement[0].Condition, {
    StringEquals: {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub": PREVIOUS,
    },
  });
});

test("gcp: no shell command is offered for a subject that needs shell quoting", () => {
  const titles = (sub: string) => snippets("gcp", [sub]).map((s) => s.title);
  assert.equal(titles(PREVIOUS).length, 3);
  assert.ok(
    !titles("repo:o/r:environment:$(id)").some((t) => t.includes("gcloud")),
  );
});

test("gcp: a subject over 127 characters gets a warning instead of a mapping", () => {
  const at = (length: number) => PREVIOUS.padEnd(length, "x");
  assert.equal(snippets("gcp", [at(127)]).length, 3);
  const [only, ...rest] = snippets("gcp", [at(128)]);
  assert.equal(rest.length, 0);
  assert.match(only?.notes[0] ?? "", /128 characters/);
});

test("docs/SOURCES.md lists every page that the core cites", () => {
  const text = readFileSync(
    new URL("../docs/SOURCES.md", import.meta.url),
    "utf8",
  );
  for (const { url } of Object.values(SOURCES)) {
    assert.ok(text.includes(url), url);
  }
});
