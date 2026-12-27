import type { Cloud } from "./snippets.ts";
import type { Source } from "./sources.ts";

/** "undecided" means some part was not evaluated and the rest does not settle it. */
export type Verdict = "match" | "no-match" | "undecided";

export interface Step {
  /** What the policy demands, in words close to the policy's own. */
  test: string;
  /** The claim's value, or null when the token has none. */
  actual: string | null;
  verdict: Verdict;
  note: string | null;
}

export interface CheckBody {
  verdict: Verdict;
  /** What was read, for example "attribute condition". */
  input: string;
  steps: Step[];
  warnings: string[];
  sources: Source[];
}

export interface CheckResult extends CheckBody {
  cloud: Cloud;
}

export function all(verdicts: Verdict[]): Verdict {
  if (verdicts.includes("no-match")) {
    return "no-match";
  }
  return verdicts.includes("undecided") ? "undecided" : "match";
}

export function any(verdicts: Verdict[]): Verdict {
  if (verdicts.includes("match")) {
    return "match";
  }
  return verdicts.includes("undecided") ? "undecided" : "no-match";
}

/** "*" stands for any run of characters and "?" for exactly one. Linear in practice, no regex. */
export function globMatch(pattern: string, value: string): boolean {
  const p = [...pattern];
  const v = [...value];
  let pi = 0;
  let vi = 0;
  let star = -1;
  let resume = 0;
  while (vi < v.length) {
    if (p[pi] === "*") {
      star = pi++;
      resume = vi;
    } else if (pi < p.length && (p[pi] === "?" || p[pi] === v[vi])) {
      pi++;
      vi++;
    } else if (star >= 0) {
      pi = star + 1;
      vi = ++resume;
    } else {
      return false;
    }
  }
  while (p[pi] === "*") {
    pi++;
  }
  return pi === p.length;
}

export const hasWildcard = (text: string) => /[*?]/.test(text);

const withoutIds = (subject: string) =>
  subject.replace(
    /^repo:([^/@]+)(?:@[\d*?]+)?\/([^/@:]+)(?:@[\d*?]+)?/,
    "repo:$1/$2",
  );
const hasIds = (subject: string) => /^repo:[^/@]+@[\d*?]/.test(subject);

function contextKind(subject: string): string | null {
  return /:(environment|ref|pull_request)(?::|$)/.exec(subject)?.[1] ?? null;
}

/** Explains why a subject was refused. `accepts` is the policy's own comparison. */
export function explainSubject(
  expected: string,
  actual: string,
  accepts: (expected: string, actual: string) => boolean,
): string | null {
  if (hasWildcard(expected) && globMatch(expected, actual)) {
    return "This would match as a wildcard, but this comparison is exact.";
  }
  const plainExpected = withoutIds(expected);
  const plainActual = withoutIds(actual);
  if (accepts(plainExpected, plainActual)) {
    if (!hasIds(expected) && hasIds(actual)) {
      return "The policy uses the previous format and the token uses the immutable one. Add the owner and repository IDs.";
    }
    if (hasIds(expected) && !hasIds(actual)) {
      return "The policy uses the immutable format and the token still uses the previous one.";
    }
    return "Names agree but the numeric IDs differ: this is a different owner or repository.";
  }
  if (accepts(expected.toLowerCase(), actual.toLowerCase())) {
    return "Only upper and lower case differ, and this comparison is case-sensitive.";
  }
  if (/:pull-request$/.test(expected) && contextKind(actual)) {
    return "GitHub writes pull_request with an underscore.";
  }
  const wanted = contextKind(plainExpected);
  const got = contextKind(plainActual);
  if (wanted && got && wanted !== got) {
    return got === "environment"
      ? "The job references an environment, so its subject names the environment instead."
      : `The policy expects a subject that ends in ${wanted}, and the token's ends in ${got}.`;
  }
  const encoded = expected.replace(
    /(:environment:)(.+)$/,
    (_, key: string, name: string) => key + name.replaceAll(":", "%3A"),
  );
  if (encoded !== expected && accepts(encoded, actual)) {
    return 'GitHub writes ":" inside an environment name as %3A.';
  }
  return null;
}

/** Warnings about a subject pattern that accepts more than it seems to. */
export function patternWarnings(pattern: string): string[] {
  const warnings: string[] = [];
  const owner = /^repo:([^/]*)/.exec(pattern)?.[1];
  if (/^[*?]+$/.test(pattern)) {
    warnings.push(
      `"${pattern}" accepts every subject, from any GitHub repository.`,
    );
  } else if (owner !== undefined && hasWildcard(owner)) {
    warnings.push(
      `"${pattern}" has a wildcard in the owner part, so it also accepts owners other than yours.`,
    );
  } else if (/^repo:[^/]+\/[^:]*@\d+[*?]/.test(pattern)) {
    warnings.push(
      `"${pattern}" has a wildcard right after the repository ID, so it also accepts longer IDs. Put a ":" before the wildcard.`,
    );
  } else if (!pattern.startsWith("repo:") && hasWildcard(pattern[0] ?? "")) {
    warnings.push(
      `"${pattern}" starts with a wildcard, so it does not pin the owner.`,
    );
  }
  return warnings;
}
