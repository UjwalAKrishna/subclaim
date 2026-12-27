#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  type CheckResult,
  CLOUD_NAMES,
  CLOUDS,
  type Claims,
  checkPolicy,
  decodeToken,
  type Explanation,
  explainClaims,
  explainContext,
  InputError,
  type Snippet,
  type SubjectFormat,
  snippets,
  withSubject,
} from "./core/index.ts";

const HELP = `subclaim: explain the GitHub Actions OIDC sub claim and test a trust policy against it

Usage
  subclaim explain OWNER/REPO [context] [--cloud CLOUD] [--format FORMAT] [--json]
  subclaim token [FILE|-] [--cloud CLOUD] [--format FORMAT] [--json]
  subclaim check POLICY|- OWNER/REPO [context] [--cloud CLOUD] [--format FORMAT] [--json]
  subclaim check POLICY|- --token FILE|- [--cloud CLOUD] [--json]

Context
  --branch NAME            branch, for example main
  --tag NAME               tag, for example v1.2.0
  --ref REF                full ref, for example refs/heads/main
  --event NAME             event, for example pull_request
  --environment NAME       the job's environment
  --owner-id N --repo-id N numeric IDs, needed for the immutable format
  --job-workflow-ref REF   the reusable workflow that the job calls

Options
  --cloud CLOUD            aws, gcp or azure: print matching policy text, or say
                           which cloud a policy is for
  --format FORMAT          previous, immutable or both (default: both when known)
  --json                   print JSON
  --version, --help

A token is read from a file or stdin, never from an argument. Its signature is not verified.
subclaim makes no network requests.

IDs of a repository: gh api repos/OWNER/REPO --jq '.owner.id, .id'

Exit codes: 0 explained or the policy matches, 1 the policy does not match,
2 usage error or unreadable input, 3 undecided`;

const OPTIONS = {
  branch: { type: "string" },
  tag: { type: "string" },
  ref: { type: "string" },
  event: { type: "string" },
  environment: { type: "string" },
  "owner-id": { type: "string" },
  "repo-id": { type: "string" },
  "job-workflow-ref": { type: "string" },
  token: { type: "string" },
  cloud: { type: "string" },
  format: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

type Options = ReturnType<typeof parse>["values"];
const parse = (argv: string[]) =>
  parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number, text: string) =>
  color ? `\x1b[${code}m${text}\x1b[0m` : text;
const bold = (text: string) => paint(1, text);
const dim = (text: string) => paint(2, text);
const VERDICTS = {
  match: { label: "MATCH", code: 32, exit: 0 },
  "no-match": { label: "NO MATCH", code: 31, exit: 1 },
  undecided: { label: "UNDECIDED", code: 33, exit: 3 },
} as const;

/** Claims come from outside, so control characters must not reach the terminal. */
const safe = (text: string) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: this is what it removes
  text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "\ufffd");

function readInput(path: string): string {
  try {
    return readFileSync(path === "-" ? 0 : path, "utf8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    const name = path === "-" ? "stdin" : path;
    throw new InputError(`Cannot read ${name}${code ? ` (${code})` : ""}.`);
  }
}

function oneOf<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  flag: string,
): T | undefined {
  if (value === undefined || allowed.includes(value as T)) {
    return value as T | undefined;
  }
  throw new InputError(`${flag} must be one of: ${allowed.join(", ")}.`);
}

function fromContext(repository: string, options: Options): Explanation {
  return explainContext({
    repository,
    ownerId: options["owner-id"],
    repoId: options["repo-id"],
    branch: options.branch,
    tag: options.tag,
    ref: options.ref,
    event: options.event,
    environment: options.environment,
    jobWorkflowRef: options["job-workflow-ref"],
  });
}

const FORMATS = ["previous", "immutable"] as const;

/** The subjects to work with, after --format. */
function chosen(
  explanation: Explanation,
  options: Options,
): { format: SubjectFormat; sub: string }[] {
  const wanted = oneOf(options.format, [...FORMATS, "both"], "--format");
  const found = FORMATS.flatMap((format) => {
    const sub = explanation.subjects[format];
    return sub !== null && (!wanted || wanted === "both" || wanted === format)
      ? [{ format, sub }]
      : [];
  });
  if (wanted && found.length < (wanted === "both" ? 2 : 1)) {
    throw new InputError(
      explanation.actual === "custom"
        ? "This token has a customised subject, so --format does not apply."
        : "The immutable format needs --owner-id and --repo-id, or a token that has those claims.",
    );
  }
  return found;
}

function printExplanation(
  explanation: Explanation,
  policy: Snippet[],
  claims: Claims | null,
): void {
  const { subjects, actual, reasons, notes } = explanation;
  if (claims) {
    console.log(bold("Claims (signature not verified)"));
    const width = Math.max(
      ...Object.keys(claims.values).map((name) => safe(name).length),
    );
    for (const [name, value] of Object.entries(claims.values)) {
      const extra = ["exp", "iat", "nbf"].includes(name)
        ? dim(`  ${describeTime(value)}`)
        : "";
      console.log(`  ${safe(name).padEnd(width)}  ${safe(value)}${extra}`);
    }
    console.log("");
  }
  for (const format of FORMATS) {
    const sub = subjects[format];
    if (sub !== null) {
      const mark = actual === format ? "  (this token)" : "";
      console.log(`${bold(`sub, ${format} format`)}${mark}\n  ${safe(sub)}\n`);
    }
  }
  if (actual === "custom") {
    console.log(
      `${bold("sub, customised")}\n  ${safe(claims?.values.sub ?? "")}\n`,
    );
  }
  console.log(bold("Why"));
  for (const line of [...reasons, ...notes]) {
    console.log(`  ${line}`);
  }
  for (const snippet of policy) {
    console.log(`\n${bold(snippet.title)}`);
    console.log(snippet.body);
    for (const note of snippet.notes) {
      console.log(dim(`# ${note}`));
    }
  }
}

function describeTime(value: string): string {
  const time = new Date(Number(value) * 1000);
  return Number.isNaN(time.getTime()) ? "" : time.toISOString();
}

function printCheck(result: CheckResult, title: string): void {
  const { label, code } = VERDICTS[result.verdict];
  console.log(`${paint(code, bold(label))}  ${title}`);
  console.log(dim(`  ${CLOUD_NAMES[result.cloud]} ${result.input}`));
  for (const step of result.steps) {
    const mark = { match: "+", "no-match": "x", undecided: "?" }[step.verdict];
    const line = paint(VERDICTS[step.verdict].code, mark);
    console.log(`  ${line} ${safe(step.test)}`);
    if (step.actual !== null && step.verdict !== "match") {
      console.log(`      token has ${safe(JSON.stringify(step.actual))}`);
    }
    if (step.note) {
      console.log(`      ${safe(step.note)}`);
    }
  }
  for (const warning of result.warnings) {
    console.log(`  ${paint(33, "!")} ${safe(warning)}`);
  }
}

function runExplain(
  explanation: Explanation,
  options: Options,
  claims: Claims | null,
): number {
  const cloud = oneOf(options.cloud, CLOUDS, "--cloud");
  const selected = chosen(explanation, options).map(({ sub }) => sub);
  const custom =
    explanation.actual === "custom" ? explanation.claims.values.sub : undefined;
  const subjects = custom ? [custom] : selected;
  const policy = cloud ? snippets(cloud, subjects) : [];
  if (options.json) {
    const { subjects: formats, actual, reasons, notes } = explanation;
    print({
      subjects: formats,
      tokenFormat: actual,
      reasons,
      notes,
      ...(claims && { claims: claims.values, signatureVerified: false }),
      ...(cloud && { cloud, snippets: policy }),
    });
  } else {
    printExplanation(explanation, policy, claims);
  }
  return 0;
}

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function runCheck(positionals: string[], options: Options): number {
  const [policyPath, repository, ...extra] = positionals;
  const { token } = options;
  if (!policyPath || extra.length > 0) {
    throw new InputError("check needs one policy file, or - for stdin.");
  }
  if ((repository === undefined) === (token === undefined)) {
    throw new InputError("check needs either OWNER/REPO or --token.");
  }
  if (policyPath === "-" && token === "-") {
    throw new InputError("Only one of the policy and the token can be stdin.");
  }
  const cloud = oneOf(options.cloud, CLOUDS, "--cloud");
  const policy = readInput(policyPath);
  let results: { title: string; sub: string; result: CheckResult }[];
  if (token !== undefined) {
    if (options.format !== undefined) {
      throw new InputError("--format does not apply: a token has one subject.");
    }
    const { claims } = decodeToken(readInput(token));
    const result = checkPolicy(policy, claims, cloud);
    const sub = claims.values.sub ?? "";
    results = [{ title: `the token's sub ${sub}`, sub, result }];
  } else {
    const explanation = fromContext(repository ?? "", options);
    results = chosen(explanation, options).map(({ format, sub }) => ({
      title: `${format} format ${sub}`,
      sub,
      result: checkPolicy(policy, withSubject(explanation.claims, sub), cloud),
    }));
  }
  if (options.json) {
    print({ checks: results.map(({ sub, result }) => ({ sub, ...result })) });
  } else {
    results.forEach(({ title, result }, index) => {
      if (index > 0) {
        console.log("");
      }
      printCheck(result, safe(title));
    });
  }
  const verdicts = results.map(({ result }) => result.verdict);
  const worst = (["no-match", "undecided", "match"] as const).find((verdict) =>
    verdicts.includes(verdict),
  );
  return VERDICTS[worst ?? "undecided"].exit;
}

function main(argv: string[]): number {
  const { values: options, positionals } = parse(argv);
  if (options.version) {
    const file = new URL("../package.json", import.meta.url);
    console.log(JSON.parse(readFileSync(file, "utf8")).version);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  if (options.token !== undefined && command !== "check") {
    throw new InputError("--token belongs to check. Use: subclaim token FILE");
  }
  switch (command) {
    case "explain": {
      const [repository, ...extra] = rest;
      if (!repository || extra.length > 0) {
        throw new InputError("explain needs one OWNER/REPO.");
      }
      return runExplain(fromContext(repository, options), options, null);
    }
    case "token": {
      const [path = "-", ...extra] = rest;
      if (extra.length > 0) {
        throw new InputError("token needs one file, or - for stdin.");
      }
      if (path.length > 200 && path.startsWith("eyJ")) {
        throw new InputError(
          "Pass a file or stdin, not the token itself: arguments are kept in shell history.",
        );
      }
      const { claims } = decodeToken(readInput(path));
      return runExplain(explainClaims(claims), options, claims);
    }
    case "check":
      return runCheck(rest, options);
    case undefined:
      console.error(HELP);
      return 2;
    default:
      throw new InputError(`Unknown command: ${safe(command)}.`);
  }
}

// With exitCode rather than exit(), piped output is flushed before the process ends.
try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  const usage =
    error instanceof InputError ||
    String((error as { code?: unknown }).code).startsWith("ERR_PARSE_ARGS");
  if (!usage) {
    throw error;
  }
  console.error(`subclaim: ${(error as Error).message}`);
  console.error("Run subclaim --help for usage.");
  process.exitCode = 2;
}
