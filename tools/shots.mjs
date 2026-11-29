/**
 * 生成文档截图：构建 demo 版面板（假数据），用本机 Chrome 逐 Tab 截图，
 * 输出到 docs/ 与 preview.png。
 *
 * 用法：pnpm run shots
 * 产物：docs/{today,shelf,stats,wall,ai}.jpg + preview.png（1024×640）
 */

import {execFileSync} from "node:child_process";
import {writeFileSync, readFileSync, mkdirSync} from "node:fs";
import {createRequire} from "node:module";

const require = createRequire(import.meta.url);
const projectRoot = new URL("..", import.meta.url).pathname;
const outDir = "/tmp/weread-demo";
const docsDir = `${projectRoot}docs`;
mkdirSync(docsDir, {recursive: true});
mkdirSync(outDir, {recursive: true});

// 1) 构建 demo 包
execFileSync("npx", ["webpack", "--config", "webpack.demo.js"], {cwd: projectRoot, stdio: "inherit"});

// 2) 拼一个最小的“思源页面”：真实主题变量 + index.css + demo 包
const themeDir = "/Applications/SiYuan.app/Contents/Resources/appearance/themes";
const theme = readFileSync(`${themeDir}/midnight/theme.css`, "utf8");
const indexCss = readFileSync(`${projectRoot}index.css`, "utf8");

writeFileSync(`${outDir}/index.html`, `<!doctype html><html data-theme-mode="dark"><head><meta charset="utf-8">
<style>${theme}</style>
<style>
  html,body{margin:0;height:100%;font-family:-apple-system,"PingFang SC",sans-serif;background:#000}
  body{display:flex;align-items:flex-start;justify-content:center;padding:0}
  #root{width:1400px;height:860px;display:flex;flex-direction:column;overflow:hidden;border-radius:10px}
</style>
<link rel="stylesheet" href="./demo.css">
</head><body><div id="root" class="weread-host"></div>
<script src="./demo.js"></script></body></html>`);

// 3) 用 Chrome 截图
const {chromium} = require("playwright-core");
const browser = await chromium.launch({channel: "chrome", headless: true});
const page = await browser.newPage({viewport: {width: 1460, height: 920}, deviceScaleFactor: 2});
const errors = [];
page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
await page.goto(`file://${outDir}/index.html`);
await page.waitForTimeout(1500);

const TABS = [["今日", "today", 2500], ["书架", "shelf", 2500], ["统计", "stats", 4000], ["读书墙", "wall", 2500]];

for (const [label, name, wait] of TABS) {
    await page.click(`.weread-panel-tab:has-text("${label}")`);
    await page.waitForTimeout(wait);
    const box = await page.locator("#root").boundingBox();
    await page.screenshot({path: `${outDir}/${name}.png`, clip: box});
    console.log("截取", label);
}

// AI 总结：进书架 → 第一本书 → AI 总结子标签 → 生成
await page.click('.weread-panel-tab:has-text("书架")');
await page.waitForTimeout(1200);
await page.locator("button.weread-card").first().click();
await page.waitForTimeout(1500);
await page.locator('.weread-detail button:has-text("AI 总结")').first().click();
await page.waitForTimeout(500);
await page.locator('button:has-text("生成AI总结")').first().click();
await page.waitForTimeout(3500);
await page.locator('.weread-ai-output').first().scrollIntoViewIfNeeded().catch(() => {});
await page.waitForTimeout(800);
{
    const box = await page.locator("#root").boundingBox();
    await page.screenshot({path: `${outDir}/ai.png`, clip: box});
    console.log("截取 AI 总结");
}

await browser.close();

// 4) 压成文档用 jpg（宽 900，质量 72）
for (const name of ["today", "shelf", "stats", "wall", "ai"]) {
    execFileSync("sips", ["-Z", "900", "-s", "format", "jpeg", "-s", "formatOptions", "72",
        `${outDir}/${name}.png`, "--out", `${docsDir}/${name}.jpg`], {stdio: "ignore"});
}

// 5) 集市预览图：统计页，1024×640
execFileSync("sips", ["-Z", "1024", `${outDir}/stats.png`, "--out", `${outDir}/preview.png`], {stdio: "ignore"});
execFileSync("sips", ["-c", "640", "1024", `${outDir}/preview.png`, "--out", `${projectRoot}preview.png`], {stdio: "ignore"});

console.log(errors.length ? `页面异常：${errors.slice(0, 3).join(" | ")}` : "无页面异常");
console.log(`完成：${docsDir}`);
