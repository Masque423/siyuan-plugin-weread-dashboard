/**
 * 思源原生设置面板。
 *
 * 取代上游 `client/settings.tsx`（那是给 dsh 侧栏用的 React 表单）。这里用
 * 思源自己的 `Setting` + `b3-*` 控件重做：API Key（保存并校验）、书架数据源、
 * AI 三项。字段统一走 `lib/settings.ts` 的 `writeConfig`：两个 Key 进密钥库，
 * AI 地址与模型进变量库，数据源进 `saveData('settings')`。
 *
 * @module dsh-weread/src/settingsPanel
 */

import {Setting, showMessage} from "siyuan";
import {getAuthStatus, getSettings, setApiKey, setShelfMode} from "./lib/api.js";
import {readConfig, writeConfig} from "./lib/settings.js";
import type {ShelfMode} from "./types.js";

function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text?: string,
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) {
        node.textContent = text;
    }
    return node;
}

/** 把授权状态翻成一句人话 */
function statusText(state: string, masked?: string, message?: string): string {
    if (state === "unset") {
        return "未配置";
    }
    if (state === "valid") {
        return `已授权${masked ? ` · ${masked}` : ""}`;
    }
    if (state === "invalid") {
        return "已失效，请重新获取";
    }
    return message || "状态未知";
}

/** 状态行的样式随状态变化（颜色只做提示，不影响判断） */
function applyStatusClass(node: HTMLElement, state: string): void {
    node.classList.remove("weread-status--ok", "weread-status--bad", "weread-status--idle");
    node.classList.add(state === "valid" ? "weread-status--ok" : state === "invalid" ? "weread-status--bad" : "weread-status--idle");
}

export function createSettingsPanel(): Setting {
    let keyInput: HTMLInputElement;
    let keyStatus: HTMLElement;
    let shelfSelect: HTMLSelectElement;
    let baseUrlInput: HTMLInputElement;
    let aiKeyInput: HTMLInputElement;
    let modelInput: HTMLInputElement;

    /** 面板打开时的数据源；「确定」之前的选择只记在这里，不落盘 */
    let savedShelfMode: ShelfMode = "bookshelf";
    let pendingShelfMode: ShelfMode = "bookshelf";

    /** 拉一次当前状态，刷新输入框提示与状态行（不发请求以外的副作用） */
    const refreshKeyState = async () => {
        try {
            const status = await getAuthStatus();
            keyStatus.textContent = statusText(status.state, status.masked, status.message);
            applyStatusClass(keyStatus, status.state);
            keyInput.placeholder = status.masked ? `已保存 ${status.masked}，粘贴新 Key 可覆盖` : "wrk- 开头的 API Key";
        } catch {
            keyStatus.textContent = "无法读取当前状态";
            applyStatusClass(keyStatus, "unknown");
        }
    };

    const saveKey = async () => {
        const value = keyInput.value.trim();
        if (value === "") {
            showMessage("请先填入 API Key");
            return;
        }
        keyStatus.textContent = "校验中…";
        applyStatusClass(keyStatus, "unknown");
        try {
            const status = await setApiKey(value);
            keyStatus.textContent = statusText(status.state, status.masked, status.message);
            applyStatusClass(keyStatus, status.state);
            if (status.state === "valid") {
                keyInput.value = "";
                keyInput.placeholder = `已保存 ${status.masked}，粘贴新 Key 可覆盖`;
            }
            showMessage(status.message || (status.state === "valid" ? "API Key 已保存并验证通过" : "API Key 校验未通过"));
        } catch (error) {
            keyStatus.textContent = `保存失败：${error instanceof Error ? error.message : String(error)}`;
            applyStatusClass(keyStatus, "invalid");
        }
    };

    /** 清掉已保存的 AI Key（留空保存是「不改动」，所以需要显式按钮） */
    const clearAiKey = async () => {
        try {
            await writeConfig({aiApiKey: ""});
            aiKeyInput.value = "";
            aiKeyInput.placeholder = "sk-...";
            showMessage("已清除 AI API Key");
        } catch (error) {
            showMessage(`清除失败：${error instanceof Error ? error.message : String(error)}`);
        }
    };

    const setting = new Setting({
        confirmCallback: () => {
            void (async () => {
                const shelfChanged = pendingShelfMode !== savedShelfMode;
                try {
                    // Key 输入框非空时顺手保存，避免用户填了却只点“确定”
                    if (keyInput.value.trim() !== "") {
                        await saveKey();
                    }
                    await writeConfig({
                        aiBaseURL: baseUrlInput.value.trim(),
                        // 留空表示不改动已有的 AI Key（避免误清）
                        ...(aiKeyInput.value.trim() === "" ? {} : {aiApiKey: aiKeyInput.value.trim()}),
                        aiModel: modelInput.value.trim(),
                    });
                    // 数据源与其它字段一起，点「确定」才生效；没改就不重复写
                    if (shelfChanged) {
                        const applied = await setShelfMode(pendingShelfMode);
                        savedShelfMode = applied.shelfMode;
                        pendingShelfMode = applied.shelfMode;
                    }
                    if (aiKeyInput.value.trim() !== "") {
                        aiKeyInput.value = "";
                        aiKeyInput.placeholder = "已保存，留空则不修改";
                    }
                    showMessage(shelfChanged ? "设置已保存，书架数据源已切换" : "设置已保存");
                } catch (error) {
                    // 没写成功就把下拉退回已保存值，别让界面显示成“已切换”
                    pendingShelfMode = savedShelfMode;
                    if (shelfSelect !== undefined) {
                        shelfSelect.value = savedShelfMode;
                    }
                    showMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`);
                }
            })();
        },
    });

    // ── 1. API Key ──────────────────────────────────────────────────────
    setting.addItem({
        title: "微信读书 API Key",
        description: "在微信读书 App「我 → 设置 → 微信读书 Skill」获取。Key 存进思源的「设置 → 密钥和变量」（名 WEREAD_API_KEY），由内核加密落盘，不会以明文写进插件目录。",
        direction: "column",
        createActionElement: () => {
            // 思源会给控件外层套 fn__size200（固定 200px 且不收缩），
            // 所以这里用 weread-settings-field 覆盖成整行，并把状态单独放一行。
            const wrap = el("div", "weread-settings-field weread-settings-key");
            const row = el("div", "weread-settings-row");
            keyInput = el("input", "b3-text-field fn__flex-1");
            keyInput.type = "password";
            keyInput.autocomplete = "off";
            keyInput.spellcheck = false;
            const button = el("button", "b3-button b3-button--outline weread-settings-btn", "保存并校验");
            button.addEventListener("click", () => void saveKey());
            keyStatus = el("span", "weread-status", "读取中…");
            row.append(keyInput, button);
            wrap.append(row, keyStatus);
            void refreshKeyState();
            return wrap;
        },
    });

    // ── 2. 书架数据源 ───────────────────────────────────────────────────
    setting.addItem({
        title: "书架数据源",
        description: "「书架」读微信读书真实书架（含文件夹与有声书）；「笔记」只读有笔记的书。选好后点「确定」生效。",
        createActionElement: () => {
            shelfSelect = el("select", "b3-select fn__size200");
            const bookshelf = el("option", "", "书架（含文件夹）");
            bookshelf.value = "bookshelf";
            const notebooks = el("option", "", "笔记（仅有笔记的书）");
            notebooks.value = "notebooks";
            shelfSelect.append(bookshelf, notebooks);
            void getSettings().then((current) => {
                savedShelfMode = current.shelfMode;
                pendingShelfMode = current.shelfMode;
                shelfSelect.value = current.shelfMode;
            });
            // 只记选择：与 AI 三项一样，等「确定」再落盘，取消/关窗则维持原值
            shelfSelect.addEventListener("change", () => {
                pendingShelfMode = shelfSelect.value === "notebooks" ? "notebooks" : "bookshelf";
            });
            return shelfSelect;
        },
    });

    // ── 3-5. AI（OpenAI 兼容） ─────────────────────────────────────────
    setting.addItem({
        title: "AI 接口地址",
        description: "OpenAI 兼容的 baseURL，例如 https://api.deepseek.com/v1。存在「设置 → 密钥和变量」的变量 WEREAD_AI_BASE_URL，也可直接在那里改。留空表示不使用 AI 功能。",
        direction: "column",
        createActionElement: () => {
            baseUrlInput = el("input", "b3-text-field fn__block weread-settings-field");
            baseUrlInput.placeholder = "https://api.deepseek.com/v1";
            void readConfig().then((config) => {
                baseUrlInput.value = config.aiBaseURL ?? "";
            });
            return baseUrlInput;
        },
    });

    setting.addItem({
        title: "AI API Key",
        description: "该接口的密钥，与上面的微信读书 Key 无关，同样存进「密钥和变量」（名 WEREAD_AI_KEY）。留空保存表示不改动；要删除请点「清除」。",
        direction: "column",
        createActionElement: () => {
            const wrap = el("div", "weread-settings-field weread-settings-key");
            const row = el("div", "weread-settings-row");
            aiKeyInput = el("input", "b3-text-field fn__flex-1");
            aiKeyInput.type = "password";
            aiKeyInput.autocomplete = "off";
            aiKeyInput.placeholder = "sk-...";
            const clearButton = el("button", "b3-button b3-button--outline weread-settings-btn", "清除");
            clearButton.addEventListener("click", () => void clearAiKey());
            row.append(aiKeyInput, clearButton);
            wrap.append(row);
            void readConfig().then((config) => {
                aiKeyInput.placeholder = config.aiApiKey ? "已保存，留空则不修改" : "sk-...";
            });
            return wrap;
        },
    });

    setting.addItem({
        title: "AI 模型",
        description: "例如 deepseek-chat、gpt-4o-mini。存在变量 WEREAD_AI_MODEL。三项都填齐后 AI 按钮才可用。",
        direction: "column",
        createActionElement: () => {
            modelInput = el("input", "b3-text-field fn__block weread-settings-field");
            modelInput.placeholder = "deepseek-chat";
            void readConfig().then((config) => {
                modelInput.value = config.aiModel ?? "";
            });
            return modelInput;
        },
    });

    return setting;
}
