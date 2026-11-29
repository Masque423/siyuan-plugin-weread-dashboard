/**
 * 界面自检脚本：直接用本机 Chrome 打开思源的 Web 前端（默认 127.0.0.1:6806），
 * 定位插件标签页，逐个 Tab 截图并打印关键容器尺寸/控制台报错。
 *
 * 前置：思源正在运行；插件已启用（页面里会出现 .weread-host 或标签页「微信读书看板」）。
 * 用法：
 *   pnpm run check:ui                 # 默认 1600×900，深色主题下截图
 *   pnpm run check:ui -- --width 1200 --tabs 书架,统计
 * 产物：/tmp/weread-check/*.png
 */
import {createRequire} from "node:module";
import {mkdirSync} from "node:fs";

const require = createRequire(import.meta.url);
const {chromium} = require("playwright-core");

const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i === -1 ? fallback : process.argv[i + 1];
};

const BASE = arg("base", "http://127.0.0.1:6806");
const width = Number(arg("width", 1600));
const height = Number(arg("height", 900));
const only = (arg("tabs", "") || "").split(",").filter(Boolean);
const outDir = "/tmp/weread-check";
mkdirSync(outDir, {recursive: true});

const TABS = [["今日", "today"], ["书架", "shelf"], ["回顾", "retro"], ["统计", "stats"], ["读书墙", "wall"]];

const browser = await chromium.launch({channel: "chrome", headless: true});
const page = await browser.newPage({viewport: {width, height}, deviceScaleFactor: 2});

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console.error: ${m.text().slice(0, 200)}`);
});

await page.goto(BASE, {waitUntil: "domcontentloaded", timeout: 60000});
await page.waitForFunction(() => window.siyuan && document.querySelector("#barMode"), {timeout: 60000});
await page.waitForTimeout(3000);

// 若插件标签页在但未激活，先点它
if (!(await page.$(".weread-host"))) {
    await page.click('.layout-tab-bar .item:has-text("微信读书看板"), .layout-tab-bar .item:has-text("weread")', {timeout: 8000})
        .catch(() => {});
    await page.waitForTimeout(1500);
}

const hasHost = await page.$(".weread-host");
if (!hasHost) {
    console.error("✗ 页面里没有 .weread-host：插件未启用，或标签页没打开");
    await browser.close();
    process.exit(1);
}

const measure = () => page.evaluate(() => {
    const host = document.querySelector(".weread-host");
    const w = (el) => (el ? Math.round(el.getBoundingClientRect().width) : 0);
    const body = host.querySelector(".weread-panel-body");
    const visible = Array.from(body.querySelectorAll(":scope > *")).find((el) => !el.hidden);
    const cs = getComputedStyle(host);
    return {
        host: `${w(host)}×${Math.round(host.getBoundingClientRect().height)} flex=${cs.flex}`,
        body: w(body),
        content: visible ? `${visible.className || visible.tagName}:${w(visible)}` : "无可见内容",
    };
});

console.log("\n=== 容器尺寸 ===");
const first = await measure();
console.log(first);

for (const [label, name] of TABS) {
    if (only.length && !only.includes(label) && !only.includes(name)) continue;
    await page.click(`.weread-panel-tab:has-text("${label}")`).catch(() => console.log(`（点不到 ${label}）`));
    await page.waitForTimeout(1200);
    const m = await measure();
    console.log(`${label.padEnd(4)} body=${m.body} 内容=${m.content}`);
    await page.screenshot({path: `${outDir}/tab-${name}.png`});
}

if (errors.length) {
    console.log("\n=== 控制台异常 ===");
    console.log(errors.slice(0, 8).join("\n"));
} else {
    console.log("\n控制台无异常");
}
console.log(`\n截图：${outDir}`);

await browser.close();
