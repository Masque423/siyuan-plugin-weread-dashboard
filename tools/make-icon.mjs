/**
 * 生成插件图标：docs/icon.svg（唯一源）→ icon.png（160×160，思源插件市场要求的尺寸）。
 *
 * 图形是一本摊开的书：外缘上翘、中央 V 形书脊凹口、一道蓝色书脊缝。
 * 蓝白双色，无渐变、无阴影。
 *
 * 尺寸都是按 20px 下的可辨识度定的，改之前先算一遍：
 * - V 形落差 22px → 20px 时约 2.75px，仍看得出书页上扬；早先 14px 的版本在这个尺寸会糊成矩形。
 * - 书脊缝 8px 宽 → 20px 时 1px，保留下来；5px 时只剩 0.6px 会消失。
 * - 书脊缝上端接进 V 凹（y=74，V 凹外缘在 y≈75），不留缝；下端停在 y=100，离书本底边 y=113 还有 13px
 *   白边——贯穿到底会把书切成两块，读成「两扇门」。
 *
 * 用法：node tools/make-icon.mjs
 * 依赖：本机 Chrome（playwright-core 已随项目安装）
 */

import {execFileSync} from "node:child_process";
import {writeFileSync, mkdirSync} from "node:fs";
import {createRequire} from "node:module";

const require = createRequire(import.meta.url);
const root = new URL("..", import.meta.url).pathname;
const BG = "#2b78eb";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160">
  <rect width="160" height="160" rx="36" fill="${BG}"/>
  <path d="M26,48 L80,70 L134,48 L134,108 L26,108 Z" fill="#fff" stroke="#fff" stroke-width="10" stroke-linejoin="round" paint-order="stroke"/>
  <rect x="76" y="74" width="8" height="26" rx="1" fill="${BG}"/>
</svg>
`;

mkdirSync(`${root}docs`, {recursive: true});
writeFileSync(`${root}docs/icon.svg`, svg);

const {chromium} = require("playwright-core");
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const page = await browser.newPage({viewport: {width: 160, height: 160}, deviceScaleFactor: 4});
await page.setContent(
  `<html><body style="margin:0;background:transparent">${svg}</body></html>`,
);
await page.locator("svg").screenshot({path: `/tmp/icon-640.png`, omitBackground: true});
await browser.close();

execFileSync("sips", ["-z", "160", "160", "/tmp/icon-640.png", "--out", `${root}icon.png`], {
  stdio: "ignore",
});
console.log("wrote docs/icon.svg and icon.png (160x160)");
