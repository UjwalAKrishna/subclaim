import { evaluate, type Node, parseCondition, Unsupported } from "./cel.ts";
import {
  type CheckBody,
  explainSubject,
  type Step,
  type Verdict,
} from "./match.ts";
import { GCP_SUBJECT_LIMIT } from "./snippets.ts";
import { SOURCES } from "./sources.ts";
import {
  type Claims,
  InputError,
  type LookupResult,
  lookup,
} from "./subject.ts";

const MAX_LENGTH = 20_000;
const sources = [SOURCES.gcpPipelines, SOURCES.gcpFederation, SOURCES.celSpec];
const equal = (a: string, b: string) => a === b;

/** Reads the value of a gcloud flag, which may be quoted for a shell. */
function readFlag(command: string, flag: string): string | null {
  const start = new RegExp(`--${flag}(?:=|\\s+)`).exec(command);
  if (!start) {
    return null;
  }
  const rest = command.slice(start.index + start[0].length);
  const double = /^"((?:[^"\\]|\\[\s\S])*)"/.exec(rest);
  if (double) {
    return (double[1] ?? "").replace(/\\(["\\$`])/g, "$1");
  }
  return /^'([^']*)'/.exec(rest)?.[1] ?? /^\S+/.exec(rest)?.[0] ?? null;
}

/** Only plain `target=assertion.claim` pairs are understood; the rest stay unknown. */
function readMapping(text: string): Map<string, string | null> {
  const mapping = new Map<string, string | null>();
  for (const pair of text.split(",")) {
    const [target = "", source = ""] = pair.split(/=(.*)/s);
    const claim = /^\s*assertion\.(\w+)\s*$/.exec(source)?.[1];
    mapping.set(target.trim(), claim ?? null);
  }
  return mapping;
}

function reader(
  claims: Claims,
  mapping: Map<string, string | null> | null,
  assumed: Set<string>,
): (name: string) => LookupResult {
  return (name) => {
    const claim = /^assertion\.(\w+)$/.exec(name)?.[1];
    if (claim) {
      return lookup(claims, claim);
    }
    if (mapping?.has(name)) {
      const source = mapping.get(name);
      return source
        ? lookup(claims, source)
        : {
            state: "unknown",
            reason: `the mapping of ${name} is not a plain claim`,
          };
    }
    if (mapping) {
      return {
        state: "unknown",
        reason: `the mapping does not define ${name}`,
      };
    }
    const custom = /^attribute\.(\w+)$/.exec(name)?.[1];
    const source = name === "google.subject" ? "sub" : custom;
    if (!source) {
      return { state: "unknown", reason: `${name} is not a claim` };
    }
    assumed.add(`${name}=assertion.${source}`);
    return lookup(claims, source);
  };
}

function toStep(text: string, found: LookupResult, expected: string): Step {
  if (found.state === "unknown") {
    const note = `Not evaluated: ${found.reason}.`;
    return { test: text, actual: null, verdict: "undecided", note };
  }
  if (found.state === "absent") {
    const note = "The token has no such claim.";
    return { test: text, actual: null, verdict: "no-match", note };
  }
  const hit = found.value === expected;
  const note = hit ? null : explainSubject(expected, found.value, equal);
  return {
    test: text,
    actual: found.value,
    verdict: hit ? "match" : "no-match",
    note,
  };
}

function checkPrincipal(text: string, claims: Claims): CheckBody {
  const match =
    /^principal(Set)?:\/\/iam\.googleapis\.com\/projects\/([^/]+)\/locations\/global\/workloadIdentityPools\/[^/]+\/(subject|group|attribute\.\w+)\/(.+)$/.exec(
      text,
    );
  const [, set, project = "", kind = "", value = ""] = match ?? [];
  if (!match || (kind === "subject") === (set !== undefined)) {
    throw new InputError(
      "This principal does not have a documented form, such as principal://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/POOL_ID/subject/SUBJECT.",
    );
  }
  const assumed = new Set<string>();
  const name = kind === "subject" ? "google.subject" : kind;
  const found: LookupResult =
    kind === "group"
      ? { state: "unknown", reason: "groups depend on your mapping" }
      : reader(claims, null, assumed)(name);
  const step = toStep(`${name} is ${JSON.stringify(value)}`, found, value);
  const warnings = [...assumed].map((pair) => `Assumes the mapping ${pair}.`);
  if (/^[a-z]/.test(project)) {
    warnings.push(
      "Principals need the project number. This looks like a project ID.",
    );
  }
  if (
    kind === "subject" &&
    found.state === "present" &&
    found.value.length > GCP_SUBJECT_LIMIT
  ) {
    step.verdict = "no-match";
    step.note = `google.subject cannot exceed ${GCP_SUBJECT_LIMIT} characters and this subject has ${found.value.length}.`;
  }
  return {
    verdict: step.verdict,
    input: "IAM principal",
    steps: [step],
    warnings,
    sources,
  };
}

const literal = (node: Node) => (node.kind === "string" ? node.value : null);

/** Finds a mismatch explanation for tests of the subject. */
function explainTest(node: Node, actual: string | null): string | null {
  if (node.kind !== "test" || node.left.kind !== "attribute" || !actual) {
    return null;
  }
  if (!["assertion.sub", "google.subject"].includes(node.left.name)) {
    return null;
  }
  const compare = {
    "==": equal,
    in: equal,
    startsWith: (e: string, a: string) => a.startsWith(e),
  }[node.operator];
  const candidates =
    node.right.kind === "list" ? node.right.items : [node.right];
  if (!compare) {
    return null;
  }
  for (const candidate of candidates) {
    const expected = literal(candidate);
    const note = expected && explainSubject(expected, actual, compare);
    if (note) {
      return note;
    }
  }
  return null;
}

function checkCondition(
  condition: string,
  mappingText: string | null,
  input: string,
  claims: Claims,
): CheckBody {
  const steps: Step[] = [];
  const assumed = new Set<string>();
  const warnings: string[] = [];
  const mapping = mappingText === null ? null : readMapping(mappingText);
  let verdict: Verdict;
  let root: Node;
  try {
    root = parseCondition(condition);
  } catch (error) {
    if (!(error instanceof Unsupported)) {
      throw error;
    }
    const step: Step = {
      test: condition.trim(),
      actual: null,
      verdict: "undecided",
      note: error.message,
    };
    return { verdict: "undecided", input, steps: [step], warnings, sources };
  }
  const names = new Set<string>();
  const read = reader(claims, mapping, assumed);
  const result = evaluate(
    root,
    (name) => {
      names.add(name);
      return read(name);
    },
    (node, value, left) => {
      const actual = left.type === "string" ? left.value : null;
      const step: Step = {
        test:
          node.kind === "test"
            ? node.text
            : `has(${node.kind === "has" ? node.name : ""})`,
        actual,
        verdict: "undecided",
        note: null,
      };
      if (value.type === "bool") {
        step.verdict = value.value ? "match" : "no-match";
        step.note = value.value ? null : explainTest(node, actual);
      } else if (value.type === "error") {
        step.verdict = "no-match";
        step.note = `Error: ${value.reason}.`;
      } else if (value.type === "unknown") {
        step.note = `Not evaluated: ${value.reason}.`;
      }
      steps.push(step);
    },
  );
  if (result.type === "bool") {
    verdict = result.value ? "match" : "no-match";
  } else if (result.type === "error") {
    // Only a condition that evaluates to true accepts the credential.
    verdict = "no-match";
  } else {
    verdict = "undecided";
  }
  if (steps.length === 0) {
    steps.push({
      test: condition.trim(),
      actual: null,
      verdict,
      note:
        result.type === "bool"
          ? "This does not look at any claim."
          : "This is not a test that gives true or false.",
    });
  }
  warnings.push(...[...assumed].map((pair) => `Assumes the mapping ${pair}.`));
  const uses = (...claimNames: string[]) =>
    claimNames.some(
      (name) =>
        names.has(`assertion.${name}`) || names.has(`attribute.${name}`),
    );
  if (
    uses("repository", "repository_owner") &&
    !uses("repository_id", "repository_owner_id", "sub") &&
    !names.has("google.subject")
  ) {
    warnings.push(
      "This condition relies on names, which can be claimed by someone else after a rename or deletion. Google recommends repository_id and repository_owner_id.",
    );
  }
  const sub = lookup(claims, "sub");
  const subjectSource = mapping ? mapping.get("google.subject") : "sub";
  if (
    subjectSource === "sub" &&
    sub.state === "present" &&
    sub.value.length > GCP_SUBJECT_LIMIT
  ) {
    warnings.push(
      `This subject has ${sub.value.length} characters. If google.subject is mapped to assertion.sub, it exceeds the limit of ${GCP_SUBJECT_LIMIT} and the token cannot be used.`,
    );
  }
  return { verdict, input, steps, warnings, sources };
}

export function checkGcp(text: string, claims: Claims): CheckBody {
  const trimmed = text.trim();
  if (trimmed.length > MAX_LENGTH) {
    throw new InputError("This condition is too long.");
  }
  if (/^["']?(--member=)?["']?principal(Set)?:/.test(trimmed)) {
    const member = trimmed.replace(/^["']?(--member=)?["']?|["']$/g, "");
    return checkPrincipal(member, claims);
  }
  const fromFlag = readFlag(trimmed, "attribute-condition");
  if (fromFlag !== null) {
    const mapping = readFlag(trimmed, "attribute-mapping");
    return checkCondition(fromFlag, mapping, "gcloud command", claims);
  }
  if (/^gcloud\s/.test(trimmed)) {
    throw new InputError("This gcloud command has no --attribute-condition.");
  }
  if (trimmed === "") {
    throw new InputError("There is no condition to test.");
  }
  return checkCondition(trimmed, null, "attribute condition", claims);
}
