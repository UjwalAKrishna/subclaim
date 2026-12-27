export const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";

/** Bad input from the user, with a message meant to be shown as is. */
export class InputError extends Error {
  override name = "InputError";
}

export type SubjectFormat = "previous" | "immutable";

export interface ContextInput {
  repository: string;
  ownerId?: string | undefined;
  repoId?: string | undefined;
  branch?: string | undefined;
  tag?: string | undefined;
  ref?: string | undefined;
  event?: string | undefined;
  environment?: string | undefined;
  jobWorkflowRef?: string | undefined;
}

export type LookupResult =
  | { state: "present"; value: string }
  | { state: "absent" }
  | { state: "unknown"; reason: string };

/** The claims known about one token, real or predicted. */
export interface Claims {
  origin: "context" | "token";
  values: Record<string, string>;
  /** Claims that exist but could not be read as a single string. */
  unreadable: string[];
}

export interface Subjects {
  previous: string | null;
  immutable: string | null;
}

export interface Explanation {
  subjects: Subjects;
  /** Format of the token's own subject; null when the claims were predicted from a context. */
  actual: SubjectFormat | "custom" | null;
  reasons: string[];
  notes: string[];
  claims: Claims;
}

const OWNER = /^[A-Za-z0-9_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?$/;
const REPO = /^[A-Za-z0-9._-]+$/;
const DEFAULT_SUBJECT =
  /^repo:([^/@:]+)(?:@(\d+))?\/([^/@:]+)(?:@(\d+))?:((?:environment|ref):[^:]+|pull_request)$/;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** GitHub replaces every ":" inside a metadata value. */
export function encodeValue(value: string): string {
  return value.replaceAll(":", "%3A");
}

function parseRepository(text: string): [owner: string, repo: string] {
  const [owner = "", repo = "", ...rest] = text.trim().split("/");
  if (rest.length > 0 || !OWNER.test(owner) || !REPO.test(repo)) {
    throw new InputError(
      "Repository must look like OWNER/REPO, for example octo-org/octo-repo.",
    );
  }
  return [owner, repo];
}

function parseId(value: string | undefined, label: string): string | undefined {
  const id = clean(value);
  if (id !== undefined && !/^[1-9]\d{0,19}$/.test(id)) {
    throw new InputError(
      `${label} must be a whole number, for example 123456.`,
    );
  }
  return id;
}

function parseRef(input: ContextInput): string | undefined {
  const branch = clean(input.branch);
  const tag = clean(input.tag);
  const ref = clean(input.ref);
  if ([branch, tag, ref].filter((value) => value !== undefined).length > 1) {
    throw new InputError("Give only one of branch, tag and ref.");
  }
  let full = ref;
  if (branch !== undefined) {
    full = branch.startsWith("refs/heads/") ? branch : `refs/heads/${branch}`;
  } else if (tag !== undefined) {
    full = tag.startsWith("refs/tags/") ? tag : `refs/tags/${tag}`;
  }
  if (full === undefined) {
    return undefined;
  }
  if (!full.startsWith("refs/")) {
    throw new InputError(
      "A ref must start with refs/, for example refs/heads/main. Use branch or tag for a short name.",
    );
  }
  // The characters git itself refuses in a ref name.
  if (/[\s:~^?*[\\]/.test(full)) {
    throw new InputError("The ref contains a character that git refs cannot.");
  }
  return full;
}

/** Predicts the default subject of a job from what is known about it. */
export function explainContext(input: ContextInput): Explanation {
  const [owner, repo] = parseRepository(input.repository);
  const ownerId = parseId(input.ownerId, "Owner ID");
  const repoId = parseId(input.repoId, "Repository ID");
  if ((ownerId === undefined) !== (repoId === undefined)) {
    throw new InputError(
      "Give both the owner ID and the repository ID, or neither.",
    );
  }
  const ref = parseRef(input);
  const environment = clean(input.environment);
  const event = clean(input.event);
  const jobWorkflowRef = clean(input.jobWorkflowRef);

  const reasons: string[] = [];
  let context: string;
  if (environment !== undefined) {
    context = `environment:${encodeValue(environment)}`;
    reasons.push(
      "The job references an environment, so the subject names the environment and leaves out the branch, tag and event.",
    );
    if (environment.includes(":")) {
      reasons.push('Each ":" inside the environment name is written as %3A.');
    }
  } else if (event === "pull_request") {
    context = "pull_request";
    reasons.push(
      "The event is pull_request and the job references no environment, so the subject ends in pull_request and names no branch.",
    );
  } else if (event?.startsWith("pull_request")) {
    throw new InputError(
      `GitHub's documentation does not state the subject for ${event}. Decode a token from a real run instead.`,
    );
  } else if (ref !== undefined) {
    context = `ref:${ref}`;
    reasons.push(
      "The job references no environment and the event is not pull_request, so the subject names the git ref.",
    );
  } else {
    throw new InputError(
      "Give a branch, tag or ref, an environment, or the event pull_request.",
    );
  }

  const previous = `repo:${owner}/${repo}:${context}`;
  const immutable =
    ownerId !== undefined && repoId !== undefined
      ? `repo:${owner}@${ownerId}/${repo}@${repoId}:${context}`
      : null;
  const notes: string[] = [];
  if (immutable === null) {
    notes.push(
      "The immutable subject needs the numeric owner ID and repository ID.",
    );
  }
  const values: Record<string, string> = {
    iss: GITHUB_ISSUER,
    repository: `${owner}/${repo}`,
    repository_owner: owner,
  };
  const optional = {
    repository_id: repoId,
    repository_owner_id: ownerId,
    ref,
    environment,
    event_name: event,
    job_workflow_ref: jobWorkflowRef,
  };
  for (const [name, value] of Object.entries(optional)) {
    if (value !== undefined) {
      values[name] = value;
    }
  }
  return {
    subjects: { previous, immutable },
    actual: null,
    reasons,
    notes,
    claims: { origin: "context", values, unreadable: [] },
  };
}

/** Describes the subject of a decoded token and gives it in the other format. */
export function explainClaims(claims: Claims): Explanation {
  const sub = claims.values.sub;
  if (sub === undefined) {
    throw new InputError("These claims have no sub.");
  }
  const notes: string[] = [];
  if (claims.values.iss === undefined) {
    notes.push("There is no iss claim, so the issuer is not known.");
  } else if (claims.values.iss !== GITHUB_ISSUER) {
    notes.push(
      `The issuer is not ${GITHUB_ISSUER}. The formats described here are those of GitHub.com.`,
    );
  }
  const match = DEFAULT_SUBJECT.exec(sub);
  const [, owner, inOwnerId, repo, inRepoId, context = ""] = match ?? [];
  if (!match || (inOwnerId === undefined) !== (inRepoId === undefined)) {
    return {
      subjects: { previous: null, immutable: null },
      actual: "custom",
      reasons: [
        "The subject does not have the default shape. An organization or repository can customise it, so no other format is derived.",
      ],
      notes,
      claims,
    };
  }
  const actual: SubjectFormat = inOwnerId ? "immutable" : "previous";
  const ownerId = inOwnerId ?? claims.values.repository_owner_id;
  const repoId = inRepoId ?? claims.values.repository_id;
  const reasons = [
    actual === "immutable"
      ? "The owner and repository names carry numeric IDs after an @, which is the immutable format."
      : "The owner and repository appear by name only, which is the previous format.",
  ];
  if (context.startsWith("environment:")) {
    reasons.push(
      "The job references an environment, so the subject names it and leaves out the branch, tag and event.",
    );
  } else if (context === "pull_request") {
    reasons.push(
      "The run was triggered by a pull request, so the subject names no branch.",
    );
  }
  if (!ownerId || !repoId) {
    notes.push(
      "The immutable subject needs repository_owner_id and repository_id, which these claims lack.",
    );
  }
  return {
    subjects: {
      previous: `repo:${owner}/${repo}:${context}`,
      immutable:
        ownerId && repoId
          ? `repo:${owner}@${ownerId}/${repo}@${repoId}:${context}`
          : null,
    },
    actual,
    reasons,
    notes,
    claims,
  };
}

/** The same claims with another subject, for testing a policy against both formats. */
export function withSubject(claims: Claims, sub: string): Claims {
  return { ...claims, values: { ...claims.values, sub } };
}

export function lookup(claims: Claims, name: string): LookupResult {
  if (Object.hasOwn(claims.values, name)) {
    return { state: "present", value: claims.values[name] as string };
  }
  if (claims.unreadable.includes(name)) {
    return {
      state: "unknown",
      reason: `the ${name} claim is not a single string`,
    };
  }
  if (claims.origin === "context" && name !== "environment") {
    return { state: "unknown", reason: `${name} was not given` };
  }
  return { state: "absent" };
}
