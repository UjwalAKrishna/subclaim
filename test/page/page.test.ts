import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright";
import { IMMUTABLE, jwt, PAYLOAD, PREVIOUS } from "../helpers.ts";

const PORT = 19000;
const root = fileURLToPath(new URL("../..", import.meta.url));
const site = path.join(root, "website");
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
};
const policy = /Content-Security-Policy: (.+)/.exec(
  readFileSync(path.join(site, "_headers"), "utf8"),
)?.[1];

let server: Server;
let browser: Browser;
let page: Page;
let requests: string[];
let errors: string[];

before(async () => {
  assert.ok(policy);
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const name = pathname === "/" ? "index.html" : pathname.slice(1);
    const file = path.join(site, name);
    try {
      const body = readFileSync(file);
      response.writeHead(200, {
        "content-type": TYPES[path.extname(file)] ?? "text/plain",
        "content-security-policy": policy,
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, "127.0.0.1", resolve);
  });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});
beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  requests = [];
  errors = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });
});
afterEach(async () => {
  await page.close();
  assert.deepEqual(errors, []);
});

const text = (selector: string) => page.locator(selector).innerText();
const tab = (name: string) => page.getByRole("tab", { name, exact: true });

test("shows both formats, and why the usual policy fails, on arrival", async () => {
  const subjects = await page
    .locator("#subjects .subject code")
    .allInnerTexts();
  assert.deepEqual(subjects, [PREVIOUS, IMMUTABLE]);
  const verdicts = await page.locator(".verdict-head b").allInnerTexts();
  assert.deepEqual(verdicts, ["Match", "No match"]);
  assert.match(await text("#verdicts"), /Add the owner and repository IDs/);
});

test("follows the form, and reports bad input next to it", async () => {
  await page.getByLabel("Job environment").fill("Production:V1");
  assert.match(await text("#subjects"), /environment:Production%3AV1/);
  await page.getByLabel("Job environment").fill("");
  await page.getByLabel("Runs on").selectOption("tag");
  await page.getByLabel("Tag", { exact: true }).fill("v2");
  assert.match(await text("#subjects"), /refs\/tags\/v2/);
  await page.getByLabel("Runs on").selectOption("pull_request");
  assert.match(await text("#subjects"), /:pull_request/);
  assert.equal(await page.locator("#ref").isVisible(), false);
  await page.getByLabel("Owner ID").fill("");
  assert.match(await text("#subjects .problem"), /both the owner ID/);
  await page.getByLabel("Repository ID").fill("");
  assert.equal(await page.locator("#subjects .subject").count(), 1);
  assert.match(await text("#snippets"), /needs the owner ID/);
  await page.getByLabel("Repository", { exact: true }).fill("nope");
  assert.match(await text("#subjects .problem"), /OWNER\/REPO/);
});

test("writes a policy per cloud that its own checker accepts", async () => {
  for (const cloud of ["AWS", "Google Cloud", "Azure"]) {
    await tab(cloud).click();
    const body = await page.locator("#snippets pre").first().innerText();
    assert.ok(body.includes(IMMUTABLE), cloud);
    await page.locator("#policy").fill(body);
    assert.deepEqual(
      await page.locator(".verdict-head b").allInnerTexts(),
      ["No match", "Match"],
      cloud,
    );
  }
  await page.getByLabel("both, while you move").check();
  assert.equal(await page.locator("#snippets .snippet").count(), 2);
});

test("each example policy is recognised", async () => {
  for (const [name, input] of [
    ["AWS", /AWS condition block/],
    ["Google Cloud", /Google Cloud attribute condition/],
    ["Azure", /Azure federated credential/],
  ] as const) {
    await page.locator("[data-example]", { hasText: name }).click();
    assert.match(await text("#verdicts"), input);
  }
});

test("a pasted token causes no request, is not stored and leaves the address alone", async () => {
  const secret = jwt(PAYLOAD, "c2lnbmF0dXJlLXRoYXQtbXVzdC1ub3QtbGVhaw");
  const address = page.url();
  await tab("Paste a token").click();
  requests.length = 0;
  await page.locator("#token").fill(secret);
  assert.match(
    await text("#subjects"),
    /repo:octo-org@65\/octo-repo@74:environment:prod/,
  );
  await page.locator("#claims summary").click();
  assert.match(await text("#claims"), /2021-09-24T14:31:07\.000Z/);
  for (const cloud of ["Google Cloud", "Azure", "AWS"]) {
    await tab(cloud).click();
  }
  await page.locator("[data-example=azure]").click();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(1000);

  assert.deepEqual(
    requests.filter((url) => !/\.(mp4|jpg)(\?|$)/.test(url)),
    [],
  );
  assert.ok(!requests.join().includes(secret.slice(0, 20)));
  assert.equal(page.url(), address);
  const stored = await page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    cookie: document.cookie,
    databases: (await indexedDB.databases()).length,
    history: history.state,
  }));
  assert.deepEqual(stored, {
    local: 0,
    session: 0,
    cookie: "",
    databases: 0,
    history: null,
  });
  const elsewhere = await page.evaluate(() => {
    const copy = document.documentElement.cloneNode(true) as HTMLElement;
    return copy.outerHTML;
  });
  assert.ok(!elsewhere.includes(secret.split(".")[2] ?? secret));

  await page.getByRole("button", { name: "Clear" }).click();
  assert.equal(await page.locator("#token").inputValue(), "");
  assert.ok(!(await text("#subjects")).includes("octo-org"));
});

test("works offline once loaded", async () => {
  await page.context().setOffline(true);
  await tab("Paste a token").click();
  await page.locator("#token").fill(jwt(PAYLOAD));
  assert.match(await text("#subjects"), /octo-org@65/);
});

test("the security policy blocks requests to other sites", async () => {
  const blocked = await page.evaluate(() =>
    fetch("https://example.com/").then(
      () => false,
      () => true,
    ),
  );
  assert.equal(blocked, true);
  assert.ok(errors.length > 0);
  errors.length = 0;
});

test("pasted markup is shown as text", async () => {
  await tab("Paste a token").click();
  const markup = '<img src=x onerror="document.title=1">';
  await page
    .locator("#token")
    .fill(JSON.stringify({ ...PAYLOAD, sub: markup, [markup]: markup }));
  await page.locator("#policy").fill(`repo:${markup}`);
  assert.ok((await text("#subjects")).includes(markup));
  assert.equal(await page.locator("#tool img").count(), 0);
});

test("tabs work with the keyboard", async () => {
  await tab("AWS").focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await tab("Google Cloud").getAttribute("aria-selected"), "true");
  assert.match(await text("#snippets"), /gcloud iam/);
  await page.keyboard.press("End");
  assert.match(await text("#snippets"), /Federated credential/);
});

test("nothing overflows from 360 to 1920 pixels, with long input", async () => {
  await page.getByLabel("Job environment").fill("a-long-name-".repeat(15));
  await page.locator("[data-example=azure]").click();
  for (const width of [360, 390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    assert.ok(extra <= 0, `${width}px overflows by ${extra}`);
  }
});

test("the page's core is the current build of src/core", () => {
  const target = mkdtempSync(path.join(tmpdir(), "subclaim-core-"));
  try {
    execFileSync(process.execPath, [
      path.join(root, "scripts", "sync-site.mjs"),
      target,
    ]);
    const files = readdirSync(target);
    assert.deepEqual(files, readdirSync(path.join(site, "core")));
    for (const file of files) {
      assert.equal(
        readFileSync(path.join(site, "core", file), "utf8"),
        readFileSync(path.join(target, file), "utf8"),
        `${file} is out of date: run npm run build:site`,
      );
    }
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});

test("the page weighs under 250 KB without the video", () => {
  const size = (folder: string): number =>
    readdirSync(folder, { withFileTypes: true }).reduce((sum, entry) => {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        return sum + size(file);
      }
      // The preview image is only fetched by link previews.
      const counted = !/\.mp4$|^og-preview/.test(entry.name);
      return sum + (counted ? statSync(file).size : 0);
    }, 0);
  assert.ok(size(site) < 250_000, `${size(site)} bytes`);
});
