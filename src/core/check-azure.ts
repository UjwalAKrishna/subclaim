import {
  all,
  any,
  type CheckBody,
  explainSubject,
  globMatch,
  hasWildcard,
  patternWarnings,
  type Step,
  type Verdict,
} from "./match.ts";
import { AZURE_AUDIENCE, AZURE_SUBJECT_LIMIT } from "./snippets.ts";
import { SOURCES } from "./sources.ts";
import { type Claims, GITHUB_ISSUER, InputError, lookup } from "./subject.ts";

type Json = Record<string, unknown>;

/** Operators that Microsoft documents for each GitHub claim in a flexible credential. */
const FLEXIBLE: Record<string, string[]> = {
  sub: ["eq", "matches"],
  job_workflow_ref: ["eq", "matches"],
  repository_id: ["eq"],
  repository_owner_id: ["eq"],
};

const equal = (a: string, b: string) => a === b;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function compareClaim(
  claims: Claims,
  name: string,
  test: string,
  accepts: (actual: string) => boolean,
  explain: (actual: string) => string | null = () => null,
): Step {
  const found = lookup(claims, name);
  if (found.state === "unknown") {
    const note = `Not evaluated: ${found.reason}.`;
    return { test, actual: null, verdict: "undecided", note };
  }
  if (found.state === "absent") {
    const note = "The token has no such claim.";
    return { test, actual: null, verdict: "no-match", note };
  }
  const hit = accepts(found.value);
  return {
    test,
    actual: found.value,
    verdict: hit ? "match" : "no-match",
    note: hit ? null : explain(found.value),
  };
}

function checkSubject(subject: string, claims: Claims): Step {
  return compareClaim(
    claims,
    "sub",
    `subject is ${JSON.stringify(subject)}`,
    (actual) => actual === subject,
    (actual) =>
      hasWildcard(subject)
        ? "A federated credential's subject does not support wildcards. That needs a flexible credential."
        : explainSubject(subject, actual, equal),
  );
}

function checkExpression(text: string, claims: Claims): Step[] {
  const steps: Step[] = [];
  const seen = new Set<string>();
  const term = /^claims\['([^']*)'\]\s+(\S+)\s+'([^']*)'/;
  let rest = text.trim();
  for (;;) {
    const match = term.exec(rest);
    const [whole = "", name = "", operator = "", expected = ""] = match ?? [];
    if (!match) {
      steps.push({
        test: rest.slice(0, 200) || "(nothing after and)",
        actual: null,
        verdict: "undecided",
        note: "This part is not in the documented form claims['name'] operator 'value'.",
      });
      return steps;
    }
    seen.add(name);
    if (!FLEXIBLE[name]?.includes(operator)) {
      steps.push({
        test: whole,
        actual: null,
        verdict: "no-match",
        note: FLEXIBLE[name]
          ? `For GitHub, ${name} supports only: ${FLEXIBLE[name].join(", ")}.`
          : `For GitHub, a flexible credential can only use: ${Object.keys(FLEXIBLE).join(", ")}.`,
      });
    } else {
      const accepts = operator === "eq" ? equal : globMatch;
      steps.push(
        compareClaim(
          claims,
          name,
          whole,
          (actual) => accepts(expected, actual),
          (actual) =>
            name === "sub" ? explainSubject(expected, actual, accepts) : null,
        ),
      );
    }
    rest = rest.slice(whole.length);
    if (rest.trim() === "") {
      break;
    }
    const joiner = /^\s+and\s+/.exec(rest);
    // Anything but "and" falls through to the "not in the documented form" step.
    rest = joiner ? rest.slice(joiner[0].length) : rest.trim();
  }
  if (!seen.has("sub")) {
    steps.push({
      test: "the expression matches sub",
      actual: null,
      verdict: "no-match",
      note: "Entra requires a GitHub expression to match the sub claim.",
    });
  }
  if (!seen.has("repository_id") && !seen.has("repository_owner_id")) {
    steps.push({
      test: "the expression matches repository_id or repository_owner_id",
      actual: null,
      verdict: "no-match",
      note: "Entra requires a GitHub expression to match at least one of these, whatever the format of sub.",
    });
  }
  return steps;
}

function checkCredential(raw: Json, claims: Claims): Step[] {
  const credential = isObject(raw.properties) ? raw.properties : raw;
  const { issuer, subject, audiences, claimsMatchingExpression } = credential;
  const steps: Step[] = [];
  if (typeof issuer === "string") {
    const bare = (url: string) => url.replace(/\/$/, "");
    steps.push(
      compareClaim(
        claims,
        "iss",
        `issuer is ${JSON.stringify(issuer)}`,
        // Microsoft's own examples show GitHub's issuer with and without the final slash.
        (actual) => bare(actual) === bare(issuer),
        () => `GitHub.com's issuer is ${GITHUB_ISSUER}.`,
      ),
    );
  }
  if (Array.isArray(audiences)) {
    const assumed = claims.origin === "context";
    const step = compareClaim(
      assumed
        ? { ...claims, values: { ...claims.values, aud: AZURE_AUDIENCE } }
        : claims,
      "aud",
      `audience is ${audiences.map((a) => JSON.stringify(a)).join(" or ")}`,
      (actual) => audiences.includes(actual),
      () => `The recommended audience is ${AZURE_AUDIENCE}.`,
    );
    if (assumed && step.verdict === "match") {
      step.note = "Assumes the audience that azure/login asks for by default.";
    }
    steps.push(step);
  }
  const expression = isObject(claimsMatchingExpression)
    ? claimsMatchingExpression.value
    : undefined;
  const hasSubject = typeof subject === "string";
  if (hasSubject && typeof expression === "string") {
    steps.push({
      test: "subject and claimsMatchingExpression are not both set",
      actual: null,
      verdict: "no-match",
      note: "If one is defined, the other must be null.",
    });
  } else if (hasSubject) {
    steps.push(checkSubject(subject, claims));
  } else if (typeof expression === "string") {
    steps.push(...checkExpression(expression, claims));
  } else {
    throw new InputError(
      "This credential has neither a subject nor a claimsMatchingExpression.",
    );
  }
  return steps;
}

function warningsFor(text: string): string[] {
  const warnings: string[] = [];
  for (const [, pattern = ""] of text.matchAll(
    /claims\['sub'\]\s+matches\s+'([^']*)'/g,
  )) {
    warnings.push(...patternWarnings(pattern));
  }
  return warnings;
}

const sources = [
  SOURCES.azureTrust,
  SOURCES.azureLimits,
  SOURCES.azureFlexible,
];

export function checkAzure(text: string, claims: Claims): CheckBody {
  const trimmed = text.trim();
  if (trimmed.startsWith("claims[")) {
    const steps = checkExpression(trimmed, claims);
    return {
      verdict: all(steps.map((step) => step.verdict)),
      input: "flexible credential expression",
      steps,
      warnings: warningsFor(trimmed),
      sources,
    };
  }
  if (!/^[{[]/.test(trimmed)) {
    const subject = trimmed.replace(/^"(.*)"$/, "$1");
    if (subject === "" || /\s*\n/.test(subject)) {
      throw new InputError(
        "Paste a federated credential as JSON, one subject, or a claims['sub'] expression.",
      );
    }
    const step = checkSubject(subject, claims);
    const warnings =
      subject.length > AZURE_SUBJECT_LIMIT
        ? [`Azure allows ${AZURE_SUBJECT_LIMIT} characters in a subject.`]
        : [];
    return {
      verdict: step.verdict,
      input: "subject",
      steps: [step],
      warnings,
      sources,
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch (error) {
    throw new InputError(
      `The Azure credential is not valid JSON: ${(error as Error).message}`,
    );
  }
  const credentials = Array.isArray(value) ? value : [value];
  if (credentials.length === 0 || !credentials.every(isObject)) {
    throw new InputError("Paste at least one federated credential object.");
  }
  const steps: Step[] = [];
  const verdicts: Verdict[] = [];
  const warnings: string[] = [];
  credentials.forEach((credential, index) => {
    const own = checkCredential(credential, claims);
    verdicts.push(all(own.map((step) => step.verdict)));
    const properties = isObject(credential.properties)
      ? credential.properties
      : credential;
    const expression = isObject(properties.claimsMatchingExpression)
      ? properties.claimsMatchingExpression.value
      : "";
    warnings.push(...warningsFor(String(expression)));
    steps.push(
      ...own.map((step) =>
        credentials.length > 1
          ? { ...step, test: `Credential ${index + 1}: ${step.test}` }
          : step,
      ),
    );
  });
  return {
    verdict: any(verdicts),
    input:
      credentials.length > 1
        ? `${credentials.length} federated credentials, of which one has to match`
        : "federated credential",
    steps,
    warnings,
    sources,
  };
}
