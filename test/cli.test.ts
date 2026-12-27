import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { IMMUTABLE, jwt, PAYLOAD, PREVIOUS } from "./helpers.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const work = mkdtempSync(path.join(tmpdir(), "subclaim-"));
after(() => rmSync(work, { recursive: true, force: true }));

function run(args: string[], input = "") {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(root, "src", "cli.ts"), ...args],
    { input, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } },
  );
  return { status, stdout, stderr };
}
function file(name: string, text: string) {
  const target = path.join(work, name);
  writeFileSync(target, text);
  return target;
}
const repo = ["octo-org/octo-repo", "--branch", "main"];
const ids = ["--owner-id", "123456", "--repo-id", "456789"];
const subject = (sub: string) =>
  JSON.stringify({ subject: sub, audiences: ["api://AzureADTokenExchange"] });

test("explain prints both formats and a policy", () => {
  const { status, stdout } = run([
    "explain",
    ...repo,
    ...ids,
    "--cloud",
    "aws",
  ]);
  assert.equal(status, 0);
  assert.ok(stdout.includes(PREVIOUS) && stdout.includes(IMMUTABLE));
  assert.ok(stdout.includes("sts:AssumeRoleWithWebIdentity"));
});

test("explain --json with one format", () => {
  const { status, stdout } = run([
    "explain",
    ...repo,
    ...ids,
    "--cloud",
    "azure",
    "--format",
    "immutable",
    "--json",
  ]);
  assert.equal(status, 0);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.subjects, {
    previous: PREVIOUS,
    immutable: IMMUTABLE,
  });
  assert.equal(report.snippets.length, 1);
  assert.equal(JSON.parse(report.snippets[0].body).subject, IMMUTABLE);
});

test("token reads stdin and never prints the token or its signature", () => {
  const signature = "c2lnbmF0dXJlLXRoYXQtbXVzdC1ub3QtbGVhaw";
  const secret = jwt(PAYLOAD, signature);
  for (const args of [["token"], ["token", "-"], ["token", "--json"]]) {
    const { status, stdout, stderr } = run(args, secret);
    assert.equal(status, 0);
    assert.match(stdout, /octo-org@65\/octo-repo@74/);
    assert.match(stdout, /not verified|"signatureVerified": false/);
    for (const part of secret.split(".")) {
      assert.ok(!stdout.includes(part) && !stderr.includes(part));
    }
  }
});

test("token refuses a token given as an argument", () => {
  const { status, stderr } = run(["token", jwt(PAYLOAD)]);
  assert.equal(status, 2);
  assert.match(stderr, /shell history/);
  assert.ok(!stderr.includes("eyJ"));
});

test("token prints a customised subject and a policy for it", () => {
  const sub = "repository_owner:monalisa";
  const { status, stdout } = run(
    ["token", "--cloud", "azure"],
    JSON.stringify({ ...PAYLOAD, sub }),
  );
  assert.equal(status, 0);
  assert.ok(stdout.includes(`"subject": "${sub}"`));
});

test("terminal control characters in claims are replaced", () => {
  const { stdout } = run(
    ["token"],
    JSON.stringify({ ...PAYLOAD, actor: "a\u001b[2Jb\u009b" }),
  );
  assert.ok(!stdout.includes("\u001b") && !stdout.includes("\u009b"));
});

test("check exit codes: 0 match, 1 no match, 3 undecided", () => {
  const good = file("good.json", subject(IMMUTABLE));
  const odd = file("odd.txt", "assertion.sub.matches('x')");
  const format = ["--format", "immutable"];
  assert.equal(run(["check", good, ...repo, ...ids, ...format]).status, 0);
  assert.equal(run(["check", odd, ...repo]).status, 3);
  // Without --format both subjects are tested, and both have to match.
  const both = run(["check", good, ...repo, ...ids]);
  assert.equal(both.status, 1);
  assert.match(both.stdout, /NO MATCH {2}previous[\s\S]*\nMATCH {2}immutable/);
});

test("check a policy from stdin against a token file, as JSON", () => {
  const token = file(
    "token.txt",
    jwt({ ...PAYLOAD, aud: "api://AzureADTokenExchange" }),
  );
  const { status, stdout } = run(
    ["check", "-", "--token", token, "--json"],
    subject("repo:octo-org@65/octo-repo@74:environment:prod"),
  );
  assert.equal(status, 1);
  const [check] = JSON.parse(stdout).checks;
  assert.equal(check.cloud, "azure");
  assert.equal(check.verdict, "no-match");
  assert.match(check.steps.at(-1).note, /still uses the previous/);
});

test("usage errors exit with 2 and say what to do", () => {
  const policy = file("p.json", subject(PREVIOUS));
  const cases: [string[], RegExp][] = [
    [[], /Usage/],
    [["nope"], /Unknown command/],
    [["explain"], /OWNER\/REPO/],
    [["explain", "octo-org/octo-repo"], /branch, tag or ref/],
    [["explain", ...repo, "--format", "immutable"], /--owner-id/],
    [["explain", ...repo, "--cloud", "oci"], /aws, gcp, azure/],
    [["explain", ...repo, "--wat"], /--wat/],
    [["explain", ...repo, "--token", "x"], /belongs to check/],
    [["check"], /policy file/],
    [["check", policy], /either/],
    [["check", policy, ...repo, "--token", "x"], /either/],
    [["check", "-", "--token", "-"], /Only one/],
    [["check", policy, "--token", path.join(work, "absent")], /ENOENT/],
    [
      ["check", policy, "--token", policy, "--format", "both"],
      /does not apply/,
    ],
  ];
  for (const [args, message] of cases) {
    const { status, stdout, stderr } = run(args);
    assert.equal(status, 2, args.join(" "));
    assert.equal(stdout, "");
    assert.match(stderr, message);
  }
});

test("--version and --help", () => {
  const { version } = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  );
  assert.equal(run(["--version"]).stdout.trim(), version);
  assert.match(run(["--help"]).stdout, /Exit codes/);
});
