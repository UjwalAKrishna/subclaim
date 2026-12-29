// The page around the core module. Nothing here sends or stores what is typed or pasted.
import {
  CLOUD_NAMES,
  checkPolicy,
  decodeToken,
  explainClaims,
  explainContext,
  InputError,
  SOURCES,
  snippets,
  withSubject,
} from "./core/index.js?v=1";

const $ = (id) => document.getElementById(id);
const FORMATS = ["previous", "immutable"];

/** Builds an element. Strings become text, never markup. */
function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  node.append(...children.filter((child) => child !== null));
  return node;
}

function copyButton(text, label) {
  const button = el("button", "copy", "Copy");
  button.type = "button";
  button.setAttribute("aria-label", `Copy ${label}`);
  button.addEventListener("click", () => copy(button, text));
  return button;
}

async function copy(button, text) {
  let message = "Copied";
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    message = "Select and copy";
  }
  button.textContent = message;
  setTimeout(() => {
    button.textContent = "Copy";
  }, 1600);
}

const attempt = (work) => {
  try {
    return { value: work() };
  } catch (error) {
    if (error instanceof InputError) {
      return { problem: error.message };
    }
    throw error;
  }
};

/* Tabs with arrow keys */
function setUpTabs(ids, onSelect) {
  const tabs = ids.map($);
  const select = (tab, focus) => {
    for (const other of tabs) {
      const chosen = other === tab;
      other.setAttribute("aria-selected", String(chosen));
      other.tabIndex = chosen ? 0 : -1;
    }
    if (focus) {
      tab.focus();
    }
    onSelect(tab.id);
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", (event) => {
      const to = {
        ArrowRight: index + 1,
        ArrowLeft: index - 1,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (to !== undefined) {
        event.preventDefault();
        select(tabs[(to + tabs.length) % tabs.length], true);
      }
    });
  });
}

/* State: the text fields are the state; only the selected tabs live here. */
let source = "context";
let cloud = "aws";

function readJob() {
  if (source === "token") {
    const text = $("token").value;
    if (text.trim() === "") {
      return { empty: "Paste a token to see its subject." };
    }
    return attempt(() => explainClaims(decodeToken(text).claims));
  }
  const trigger = $("trigger").value;
  return attempt(() =>
    explainContext({
      repository: $("repository").value,
      ownerId: $("owner-id").value,
      repoId: $("repo-id").value,
      environment: $("environment").value,
      event: trigger === "pull_request" ? trigger : undefined,
      [trigger === "tag" ? "tag" : "branch"]:
        trigger === "pull_request" ? undefined : $("ref").value,
    }),
  );
}

/** Colours the parts of a subject: names, IDs, context. */
function paintSubject(sub) {
  const code = el("code");
  const match = /^(repo:)([^/@:]+)(@\d+)?(\/)([^/@:]+)(@\d+)?(:)(.+)$/.exec(
    sub,
  );
  if (!match) {
    code.append(sub);
    return code;
  }
  const kinds = ["fix", "name", "id", "fix", "name", "id", "fix", "ctx"];
  match.slice(1).forEach((part, index) => {
    if (part) {
      code.append(el("span", kinds[index], part));
    }
  });
  return code;
}

function subjectBlock(title, sub, mark) {
  return el(
    "div",
    "subject",
    el(
      "div",
      "subject-head",
      el("b", "", title),
      mark ? el("span", "", mark) : null,
      copyButton(sub, `the ${title} subject`),
    ),
    paintSubject(sub),
  );
}

let lastSubjects = "";
function renderSubjects({ value: job, problem, empty }) {
  const target = $("subjects");
  $("claims").hidden = !(job && source === "token");
  if (!job) {
    target.replaceChildren(
      el("p", problem ? "problem" : "empty", problem ?? empty),
    );
    lastSubjects = "";
    return;
  }
  const blocks = FORMATS.filter((format) => job.subjects[format]).map(
    (format) =>
      subjectBlock(
        format === "previous" ? "Previous format" : "Immutable format",
        job.subjects[format],
        job.actual === format ? "in this token" : "",
      ),
  );
  if (job.actual === "custom") {
    blocks.push(subjectBlock("Customised", job.claims.values.sub, ""));
  }
  const lines = [...job.reasons, ...job.notes];
  target.replaceChildren(
    ...blocks,
    el("ul", "reasons", ...lines.map((line) => el("li", "", line))),
  );
  const now = JSON.stringify(job.subjects);
  if (lastSubjects && lastSubjects !== now) {
    for (const block of blocks) {
      block.classList.add("pulse");
    }
  }
  lastSubjects = now;
  if (source === "token") {
    $("claim-rows").replaceChildren(
      ...Object.entries(job.claims.values).map(([name, value]) => {
        const time = ["exp", "iat", "nbf"].includes(name)
          ? new Date(Number(value) * 1000)
          : null;
        const readable =
          time && !Number.isNaN(time.getTime())
            ? ` (${time.toISOString()})`
            : "";
        const head = el("th", "", name);
        head.scope = "row";
        return el("tr", "", head, el("td", "", value + readable));
      }),
    );
  }
}

function renderSnippets({ value: job }) {
  const target = $("snippets");
  target.setAttribute("aria-labelledby", `tab-${cloud}`);
  const custom = job?.actual === "custom";
  const format = document.querySelector("input[name=format]:checked").value;
  document.querySelector(".formats").hidden = custom;
  if (!job) {
    target.replaceChildren(el("p", "empty", "Complete step 1 first."));
    return;
  }
  const wanted = format === "both" ? FORMATS : [format];
  const subjects = custom
    ? [job.claims.values.sub]
    : wanted.map((name) => job.subjects[name]).filter(Boolean);
  if (subjects.length === 0 || (!custom && subjects.length < wanted.length)) {
    target.replaceChildren(
      el(
        "p",
        "empty",
        "The immutable format needs the owner ID and the repository ID from step 1.",
      ),
    );
    return;
  }
  target.replaceChildren(
    ...snippets(cloud, subjects).map((snippet) =>
      el(
        "div",
        "snippet",
        el(
          "div",
          "snippet-head",
          el("b", "", snippet.title),
          copyButton(snippet.body, snippet.title),
        ),
        el("pre", "", el("code", "", snippet.body)),
        ...snippet.notes.map((note) => el("p", "note", note)),
      ),
    ),
  );
  for (const pre of target.querySelectorAll("pre")) {
    pre.tabIndex = 0;
  }
}

const VERDICTS = {
  match: "Match",
  "no-match": "No match",
  undecided: "Undecided",
};
const MARKS = {
  match: "M3 8.5 6.5 12 13 4.5",
  "no-match": "M4 4l8 8M12 4l-8 8",
  undecided: "M5.5 6a2.5 2.5 0 1 1 3.6 2.2C8.3 8.7 8 9 8 10M8 13v.01",
};
function mark(verdict) {
  const space = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(space, "svg");
  const path = document.createElementNS(space, "path");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", `is-${verdict}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", VERDICTS[verdict]);
  path.setAttribute("d", MARKS[verdict]);
  svg.append(path);
  return svg;
}

function verdictBlock(title, result) {
  const { verdict, steps, warnings } = result;
  return el(
    "div",
    "verdict",
    el(
      "p",
      "verdict-head",
      el("b", `is-${verdict}`, VERDICTS[verdict]),
      el("span", "", title),
    ),
    el(
      "ul",
      "steps",
      ...steps.map((step) =>
        el(
          "li",
          "",
          mark(step.verdict),
          el("code", "", step.test),
          step.actual !== null && step.verdict !== "match"
            ? el("p", "actual", "The token has ", el("code", "", step.actual))
            : null,
          step.note ? el("p", "why", step.note) : null,
        ),
      ),
    ),
    warnings.length > 0
      ? el("ul", "warnings", ...warnings.map((text) => el("li", "", text)))
      : null,
  );
}

function renderChecks({ value: job }) {
  const target = $("verdicts");
  const policy = $("policy").value;
  if (!job || policy.trim() === "") {
    target.replaceChildren(
      el(
        "p",
        "empty",
        job
          ? "Paste a policy to test it against the job in step 1."
          : "Complete step 1 first.",
      ),
    );
    return;
  }
  const actual = job.claims.values.sub;
  const cases = FORMATS.filter((format) => job.subjects[format]).map(
    (format) => ({
      title:
        job.actual === null
          ? `${format} format`
          : job.actual === format
            ? "this token"
            : `the same job in the ${format} format`,
      sub: job.subjects[format],
    }),
  );
  if (job.actual === "custom") {
    cases.push({ title: "this token", sub: actual });
  }
  // The token as it is comes first; the other format is a preview.
  cases.sort((a, b) => Number(b.sub === actual) - Number(a.sub === actual));
  const { value, problem } = attempt(() =>
    cases.map(({ title, sub }) => {
      const claims = withSubject(job.claims, sub);
      const result = checkPolicy(
        policy,
        claims,
        $("policy-cloud").value || undefined,
      );
      const read = `${CLOUD_NAMES[result.cloud]} ${result.input}`;
      return verdictBlock(`${title}, ${read}`, result);
    }),
  );
  target.replaceChildren(...(value ?? [el("p", "problem", problem)]));
}

function render() {
  const job = readJob();
  renderSubjects(job);
  renderSnippets(job);
  renderChecks(job);
}

/* Examples: each is written for the previous format, which is the usual reason to be here. */
function example(which) {
  const repository =
    source === "context" &&
    /^[^/\s]+\/[^/\s]+$/.test($("repository").value.trim())
      ? $("repository").value.trim()
      : "octo-org/octo-repo";
  const provider = "token.actions.githubusercontent.com";
  return {
    aws: JSON.stringify(
      {
        Condition: {
          StringLike: { [`${provider}:sub`]: `repo:${repository}:*` },
          StringEquals: { [`${provider}:aud`]: "sts.amazonaws.com" },
        },
      },
      null,
      2,
    ),
    gcp: `assertion.repository_owner=='${repository.split("/")[0]}' &&\nassertion.sub.startsWith('repo:${repository}:')`,
    azure: JSON.stringify(
      {
        name: "deploy",
        issuer: `https://${provider}`,
        subject: `repo:${repository}:ref:refs/heads/main`,
        audiences: ["api://AzureADTokenExchange"],
      },
      null,
      2,
    ),
  }[which];
}

// The example token in GitHub's documentation, shortened, with the audience of the AWS action.
const EXAMPLE_CLAIMS = {
  sub: "repo:octo-org/octo-repo:environment:prod",
  environment: "prod",
  aud: "sts.amazonaws.com",
  ref: "refs/heads/main",
  repository: "octo-org/octo-repo",
  repository_owner: "octo-org",
  repository_id: "74",
  repository_owner_id: "65",
  event_name: "workflow_dispatch",
  iss: "https://token.actions.githubusercontent.com",
  exp: 1632493867,
};

setUpTabs(["tab-context", "tab-token"], (id) => {
  source = id === "tab-token" ? "token" : "context";
  $("panel-context").hidden = source !== "context";
  $("panel-token").hidden = source !== "token";
  render();
});
setUpTabs(["tab-aws", "tab-gcp", "tab-azure"], (id) => {
  cloud = id.slice(4);
  render();
});
$("trigger").addEventListener("change", () => {
  const trigger = $("trigger").value;
  $("ref-field").hidden = trigger === "pull_request";
  $("ref-label").textContent = trigger === "tag" ? "Tag" : "Branch";
});
$("tool").addEventListener("input", render);
$("token-example").addEventListener("click", () => {
  $("token").value = JSON.stringify(EXAMPLE_CLAIMS, null, 2);
  render();
});
$("token-clear").addEventListener("click", () => {
  $("token").value = "";
  render();
  $("token").focus();
});
for (const button of document.querySelectorAll("[data-example]")) {
  button.addEventListener("click", () => {
    $("policy").value = example(button.dataset.example);
    $("policy-cloud").value = "";
    render();
  });
}
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", () =>
    copy(button, $(button.dataset.copy).textContent),
  );
}
$("source-list").replaceChildren(
  ...Object.values(SOURCES).map(({ title, url }) => {
    const link = el("a", "", title);
    link.href = url;
    return el("li", "", link);
  }),
);
$("policy").value = example("aws");
render();
