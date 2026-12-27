import { all, any, explainSubject, globMatch, hasWildcard, patternWarnings, } from "./match.js?v=1";
import { AWS_AUDIENCE } from "./snippets.js?v=1";
import { SOURCES } from "./sources.js?v=1";
import { InputError, lookup } from "./subject.js?v=1";
const PREFIX = "token.actions.githubusercontent.com:";
/** Claims that IAM documents as condition keys for GitHub. */
const DOCUMENTED = new Set([
    "aud",
    "sub",
    "actor",
    "actor_id",
    "job_workflow_ref",
    "repository",
    "repository_id",
    "repository_owner_id",
    "workflow",
    "ref",
    "environment",
    "enterprise_id",
]);
const equal = (a, b) => a === b;
const equalIgnoreCase = (a, b) => a.toLowerCase() === b.toLowerCase();
const OPERATORS = {
    StringEquals: { compare: equal, negated: false },
    StringNotEquals: { compare: equal, negated: true },
    StringEqualsIgnoreCase: { compare: equalIgnoreCase, negated: false },
    StringNotEqualsIgnoreCase: { compare: equalIgnoreCase, negated: true },
    StringLike: { compare: globMatch, negated: false },
    StringNotLike: { compare: globMatch, negated: true },
};
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value) => Array.isArray(value) ? value : value === undefined ? [] : [value];
function parse(text) {
    const trimmed = text.trim().replace(/,$/, "");
    // Documentation often prints the block as `"Condition": { ... }` without outer braces.
    const source = trimmed.startsWith('"') ? `{${trimmed}}` : trimmed;
    let value;
    try {
        value = JSON.parse(source);
    }
    catch (error) {
        throw new InputError(`The AWS policy is not valid JSON: ${error.message}`);
    }
    if (!isObject(value)) {
        throw new InputError("The AWS policy must be a JSON object.");
    }
    return value;
}
/** Finds the statements in a policy, a single statement, or a bare condition block. */
function toStatements(value) {
    if ("Statement" in value) {
        const statements = list(value.Statement);
        if (statements.length === 0 || !statements.every(isObject)) {
            throw new InputError("Statement must hold at least one JSON object.");
        }
        return { input: "trust policy", statements };
    }
    if ("Condition" in value || "Effect" in value) {
        return {
            input: "Effect" in value ? "policy statement" : "condition block",
            statements: [value],
        };
    }
    if (Object.keys(value).some((key) => /^(\w+:)?(String|Null|Bool)/.test(key))) {
        return { input: "condition block", statements: [{ Condition: value }] };
    }
    throw new InputError("This JSON has no Statement or Condition, so it does not look like an AWS trust policy.");
}
/** Whether a statement is about GitHub's provider and AssumeRoleWithWebIdentity at all. */
function scopeProblem(statement) {
    if (statement.Principal !== undefined) {
        const federated = isObject(statement.Principal)
            ? list(statement.Principal.Federated)
            : [];
        const github = federated.some((value) => typeof value === "string" &&
            /(^|\/)token\.actions\.githubusercontent\.com$/.test(value));
        if (!github) {
            return "Its Principal is not the token.actions.githubusercontent.com provider.";
        }
    }
    if (statement.Action !== undefined) {
        const covers = list(statement.Action).some((value) => typeof value === "string" &&
            globMatch(value.toLowerCase(), "sts:assumerolewithwebidentity"));
        if (!covers) {
            return "Its Action does not include sts:AssumeRoleWithWebIdentity.";
        }
    }
    return null;
}
function checkKey(operator, key, raw, claims) {
    const expected = list(raw).map(String);
    const shown = expected.map((value) => JSON.stringify(value)).join(" or ");
    const claim = key.toLowerCase().startsWith(PREFIX)
        ? key.slice(PREFIX.length).toLowerCase()
        : null;
    const step = {
        test: `${operator} ${claim ?? key} ${shown}`,
        actual: null,
        verdict: "undecided",
        note: null,
    };
    const ifExists = operator.endsWith("IfExists");
    const rule = OPERATORS[ifExists ? operator.slice(0, -8) : operator];
    if (!rule) {
        step.note = `The operator ${operator} is not evaluated here.`;
        return step;
    }
    if (claim === null) {
        step.note = "This key is not a claim of GitHub's token.";
        return step;
    }
    if (!DOCUMENTED.has(claim)) {
        step.note = `IAM does not list ${claim} as a condition key for GitHub.`;
        return step;
    }
    if (expected.some((value) => value.includes("${"))) {
        step.note = "Policy variables are not evaluated here.";
        return step;
    }
    let found = lookup(claims, claim);
    if (claim === "aud" && claims.origin === "context") {
        found = { state: "present", value: AWS_AUDIENCE };
        step.note =
            "Assumes the audience that aws-actions/configure-aws-credentials asks for.";
    }
    if (found.state === "unknown") {
        step.note = `Not evaluated: ${found.reason}.`;
        return step;
    }
    if (found.state === "absent") {
        step.verdict = rule.negated || ifExists ? "match" : "no-match";
        step.note =
            step.verdict === "match"
                ? "The token has no such claim, which this operator accepts."
                : "The token has no such claim.";
        return step;
    }
    const { value } = found;
    step.actual = value;
    const hit = expected.some((item) => rule.compare(item, value));
    step.verdict = hit !== rule.negated ? "match" : "no-match";
    if (step.verdict === "no-match" && !rule.negated) {
        if (claim === "sub") {
            step.note =
                expected
                    .map((item) => explainSubject(item, value, rule.compare))
                    .find((note) => note !== null) ?? null;
        }
        else if (rule.compare === equal && expected.some(hasWildcard)) {
            step.note = "Wildcards only work with StringLike.";
        }
    }
    return step;
}
export function checkAws(text, claims) {
    const { input, statements } = toStatements(parse(text));
    const steps = [];
    const warnings = [];
    const allowed = [];
    const denied = [];
    statements.forEach((statement, index) => {
        const name = `Statement ${index + 1}`;
        const deny = statement.Effect === "Deny";
        const problem = scopeProblem(statement);
        if (problem) {
            steps.push({
                test: `${name} applies to GitHub's tokens`,
                actual: null,
                verdict: "no-match",
                note: problem,
            });
            return;
        }
        const unread = ["NotAction", "NotPrincipal"].filter((k) => k in statement);
        const own = unread.map((element) => ({
            test: `${name} ${element}`,
            actual: null,
            verdict: "undecided",
            note: `${element} is not evaluated here.`,
        }));
        const condition = statement.Condition ?? {};
        if (!isObject(condition)) {
            throw new InputError("Condition must be a JSON object.");
        }
        let limitsSubject = false;
        for (const [operator, keys] of Object.entries(condition)) {
            if (!isObject(keys)) {
                throw new InputError(`${operator} must hold a JSON object of keys.`);
            }
            for (const [key, expected] of Object.entries(keys)) {
                own.push(checkKey(operator, key, expected, claims));
                const values = list(expected).map(String);
                if (key.toLowerCase() !== `${PREFIX}sub`) {
                    continue;
                }
                if (!operator.includes("Not")) {
                    limitsSubject ||= values.some((value) => !/^[*?]*$/.test(value));
                    if (operator.includes("Like") && !deny) {
                        warnings.push(...values.flatMap(patternWarnings));
                    }
                }
            }
        }
        if (!deny && !limitsSubject) {
            warnings.push("This statement does not limit token.actions.githubusercontent.com:sub. IAM's guide says such a policy is refused when it is created or updated, and that without the limit repositories outside your control can assume the role.");
        }
        steps.push(...own);
        (deny ? denied : allowed).push(all(own.map((step) => step.verdict)));
    });
    const deny = any(denied);
    let verdict = any(allowed);
    if (deny === "match") {
        verdict = "no-match";
        warnings.push("A Deny statement matches this token.");
    }
    else if (deny === "undecided" && verdict === "match") {
        verdict = "undecided";
    }
    return {
        verdict,
        input,
        steps,
        warnings: [...new Set(warnings)],
        sources: [SOURCES.awsOperators, SOURCES.awsKeys, SOURCES.awsRole],
    };
}
