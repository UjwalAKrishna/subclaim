// Records the real page and writes assets/demo.mp4, assets/demo.gif, website/demo.mp4,
// website/poster.jpg and the preview image. Needs ffmpeg on PATH and `npx playwright install chromium`.
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const PORT = 19005;
const WIDTH = 1280;
const HEIGHT = 720;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const site = path.join(root, "website");
const work = await mkdtemp(path.join(tmpdir(), "subclaim-demo-"));
const ffmpeg = (...args) =>
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    cwd: work,
    stdio: "inherit",
  });
const types = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };

const server = createServer(async (request, response) => {
  const name = request.url.split("?")[0].slice(1) || "index.html";
  try {
    const body = await readFile(path.join(site, name));
    response.writeHead(200, { "content-type": types[name.split(".").pop()] ?? "text/plain" });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const browser = await chromium.launch();

const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
await card.setContent(await readFile(path.join(here, "og.html"), "utf8"));
await card.screenshot({ path: path.join(root, "assets", "og-preview.png") });
await copyFile(path.join(root, "assets", "og-preview.png"), path.join(site, "og-preview.png"));
await card.close();

const page = await browser.newPage({
  viewport: { width: WIDTH, height: HEIGHT },
  deviceScaleFactor: 1.5,
  colorScheme: "dark",
});
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });

// The pointer and the caption bar are drawn for the recording; they are not part of the page.
await page.evaluate(() => {
  const pointer = document.createElement("div");
  pointer.id = "demo-pointer";
  Object.assign(pointer.style, {
    position: "fixed", left: "0", top: "0", width: "20px", height: "20px", margin: "-10px 0 0 -10px",
    borderRadius: "50%", background: "rgba(233,237,247,.8)", border: "2px solid #0a0e18",
    transform: "translate(1100px,600px)", transition: "transform .4s ease-out", pointerEvents: "none", zIndex: "99",
  });
  const bar = document.createElement("div");
  bar.id = "demo-caption";
  Object.assign(bar.style, {
    position: "fixed", left: "0", right: "0", bottom: "0", padding: "15px 40px", zIndex: "98",
    background: "#f7b93e", color: "#16120a", font: "600 25px system-ui, 'Segoe UI', sans-serif", textAlign: "center",
  });
  document.body.append(pointer, bar);
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const caption = (text) =>
  page.evaluate((value) => {
    document.getElementById("demo-caption").textContent = value;
  }, text);
// A screenshot taken while the page scrolls is torn, so the two take turns.
let turn = Promise.resolve();
function exclusive(work) {
  const result = turn.then(work);
  turn = result.catch(() => {});
  return result;
}
async function scrollTo(selector, offset = 80) {
  const [from, to] = await page.evaluate(
    ([target, gap]) => [
      Math.round(scrollY),
      Math.round(scrollY + document.querySelector(target).getBoundingClientRect().top - gap),
    ],
    [selector, offset],
  );
  for (let step = 1; step <= 8; step++) {
    const top = Math.round(from + ((to - from) * step) / 8);
    await exclusive(() =>
      page.evaluate((y) => {
        window.scrollTo({ top: y, behavior: "instant" });
        return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, top),
    );
    await wait(60);
  }
  await wait(400);
}
async function click(locator) {
  const box = await locator.boundingBox();
  await page.evaluate(
    ([x, y]) => {
      document.getElementById("demo-pointer").style.transform = `translate(${x}px,${y}px)`;
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  await wait(500);
  await locator.click();
  await wait(250);
}
const tab = (name) => page.getByRole("tab", { name, exact: true });

await scrollTo("h1", 90);

const frames = [];
const started = performance.now();
let running = true;
const capture = (async () => {
  while (running) {
    const at = (performance.now() - started) / 1000;
    const name = `f${String(frames.length).padStart(5, "0")}.jpg`;
    const image = await exclusive(() => page.screenshot({ type: "jpeg", quality: 94 }));
    await writeFile(path.join(work, name), image);
    frames.push({ at, name });
  }
})();

await caption("GitHub changed the default OIDC subject of Actions jobs");
await wait(4500);
await caption("Describe a job to see its subject in both formats");
await scrollTo("#step-source");
await wait(1800);
await click(page.locator("#environment"));
await page.locator("#environment").pressSequentially("production", { delay: 70 });
await wait(2400);
await caption("Get the policy that accepts it: AWS, Google Cloud or Azure");
await scrollTo("#step-policy");
await wait(1500);
await click(tab("Google Cloud"));
await wait(2000);
await click(tab("AWS"));
await click(page.getByLabel("both, while you move"));
await wait(2000);
const policy = await page.locator("#snippets pre").first().innerText();
await caption("Test the policy you have, and see why it stops matching");
await scrollTo("#step-check");
await wait(4000);
await caption("With both subjects listed, it matches before and after the move");
await click(page.locator("#policy"));
await page.locator("#policy").fill(policy);
await wait(3500);
await caption("Or paste a token. It is decoded in the page and sent nowhere");
await scrollTo("#step-source");
await click(tab("Paste a token"));
await click(page.locator("#token-example"));
await wait(4500);
const end = (performance.now() - started) / 1000;
running = false;
await capture;
await browser.close();
server.closeAllConnections();
server.close();

frames[0].at = 0;
const lines = frames.map(
  ({ at, name }, i) => `file '${name}'\nduration ${((frames[i + 1]?.at ?? end) - at).toFixed(3)}`,
);
await writeFile(path.join(work, "list.txt"), `${lines.join("\n")}\nfile '${frames.at(-1).name}'\n`);
ffmpeg("-f", "concat", "-safe", "0", "-i", "list.txt", "-vf", "fps=30,format=yuv420p", "-t", end.toFixed(2),
  "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-movflags", "+faststart", "demo.mp4");
ffmpeg("-i", "demo.mp4", "-vf", "fps=6,scale=960:-2:flags=lanczos,palettegen=max_colors=128", "-frames:v", "1", "-update", "1", "palette.png");
ffmpeg("-i", "demo.mp4", "-i", "palette.png", "-lavfi",
  "fps=6,scale=960:-2:flags=lanczos[v];[v][1:v]paletteuse=dither=none:diff_mode=rectangle", "demo.gif");
ffmpeg("-ss", "2", "-i", "demo.mp4", "-vf", "scale=1280:-2", "-frames:v", "1", "-update", "1", "-q:v", "5", "poster.jpg");
for (const [name, folder] of [
  ["demo.mp4", "assets"],
  ["demo.gif", "assets"],
  ["demo.mp4", "website"],
  ["poster.jpg", "website"],
]) {
  await copyFile(path.join(work, name), path.join(root, folder, name));
  console.log(`${folder}/${name}: ${((await stat(path.join(work, name))).size / 1e6).toFixed(2)} MB`);
}
console.log(`${end.toFixed(1)} s, ${frames.length} captured frames`);
await rm(work, { recursive: true, force: true, maxRetries: 5 });
if (end < 30 || end > 60) {
  throw new Error("the video must be 30 to 60 seconds long");
}
