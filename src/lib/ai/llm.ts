/**
 * AI 接口客户端（OpenAI 兼容）。
 *
 * 上游走 dsh 的 `ctx.llm` 服务（provider 级抽象 + 流式 token）。思源插件没有
 * 这层，改为直连用户在设置里自配的 OpenAI 兼容接口，走内核 forwardProxy 代发
 * （浏览器直连会撞 CORS，OpenAI 一类服务也不发 CORS 头）。
 *
 * 代价：forwardProxy 不支持流式，只能拿到整段响应；"逐字出现"的观感由
 * `client/api.ts` 的 streamAi 回放实现。这比真流式多一次完整等待，但换来
 * 不依赖任何后端、也不要求用户配 CORS。
 *
 * @module dsh-weread/src/lib/ai/llm
 */

import {fetchSyncPost} from "siyuan";
import {WereadError} from "../gateway.js";
import {readConfig} from "../settings.js";

/** 生成一次回答允许的最长等待（毫秒） */
const AI_TIMEOUT_MS = 120_000;

export interface AiConfig {
    /** 形如 https://api.deepseek.com/v1，末尾斜杠会被去掉 */
    baseURL: string;
    apiKey: string;
    model: string;
}

/** 读取 AI 配置；三项缺一就抛可读错误，UI 会直接展示这句话 */
export async function readAiConfig(): Promise<AiConfig> {
    const config = await readConfig();
    const baseURL = (config.aiBaseURL ?? "").trim().replace(/\/+$/, "");
    const apiKey = (config.aiApiKey ?? "").trim();
    const model = (config.aiModel ?? "").trim();
    const missing = [
        baseURL === "" ? "接口地址" : "",
        apiKey === "" ? "API Key" : "",
        model === "" ? "模型" : "",
    ].filter((item) => item !== "");
    if (missing.length > 0) {
        throw new WereadError(
            "weread/ai-unconfigured",
            `AI 还没配好：缺少 ${missing.join("、")}。请在「微信读书设置」里补齐。`,
            400,
        );
    }
    return {baseURL, apiKey, model};
}

/** 从 OpenAI 兼容响应里取出正文 */
function extractContent(json: unknown): string {
    const choices = (json as {choices?: unknown})?.choices;
    if (!Array.isArray(choices) || choices.length === 0) {
        return "";
    }
    const message = (choices[0] as {message?: unknown})?.message as {content?: unknown} | undefined;
    const content = message?.content;
    if (typeof content === "string") {
        return content;
    }
    // 少数实现返回分段数组：把文本片段拼起来
    if (Array.isArray(content)) {
        return content
            .map((part) => (typeof part === "string" ? part : typeof (part as {text?: unknown})?.text === "string" ? (part as {text: string}).text : ""))
            .join("");
    }
    return "";
}

/**
 * 调一次 chat/completions，返回完整回答。
 *
 * @param prompt system + user 两段消息
 */
export async function complete(prompt: {system?: string; user: string}): Promise<string> {
    const {baseURL, apiKey, model} = await readAiConfig();
    const messages: Array<{ role: "system" | "user"; content: string }> = [];
    if (prompt.system !== undefined && prompt.system !== "") {
        messages.push({role: "system", content: prompt.system});
    }
    messages.push({role: "user", content: prompt.user});

    let response: {code: number; msg: string; data?: unknown};
    try {
        response = await fetchSyncPost("/api/network/forwardProxy", {
            url: `${baseURL}/chat/completions`,
            method: "POST",
            timeout: AI_TIMEOUT_MS,
            contentType: "application/json",
            headers: [{
                Authorization: `Bearer ${apiKey}`,
                accept: "application/json",
            }],
            payload: {model, messages, stream: false, temperature: 0.7},
            payloadEncoding: "json",
            responseEncoding: "text",
        });
    } catch (error) {
        throw new WereadError("weread/ai-network", `AI 请求发不出去：${String(error)}`, 502);
    }

    if (response.code !== 0) {
        const message = response.msg || "未知错误";
        if (/deadline exceeded|timeout/i.test(message)) {
            throw new WereadError("weread/ai-timeout", `AI 接口 ${Math.round(AI_TIMEOUT_MS / 1000)} 秒内没有返回，可能内容太长或网络较慢。`, 504);
        }
        throw new WereadError("weread/ai-network", `思源内核代发失败：${message}`, 502);
    }

    const data = response.data as {status?: number; body?: string} | null;
    const status = typeof data?.status === "number" ? data.status : 0;
    const body = typeof data?.body === "string" ? data.body : "";

    if (status === 401 || status === 403) {
        throw new WereadError("weread/ai-unauthorized", `AI 接口拒绝了密钥（HTTP ${status}），请检查设置里的 API Key。`, 401);
    }
    if (status === 404) {
        throw new WereadError("weread/ai-notfound", "AI 接口 404：请确认「接口地址」是否以 /v1 结尾、模型名是否存在。", 404);
    }
    if (status < 200 || status >= 300) {
        throw new WereadError("weread/ai-http", `AI 接口返回 HTTP ${status}：${body.slice(0, 200)}`, 502);
    }

    let json: unknown;
    try {
        json = JSON.parse(body);
    } catch {
        throw new WereadError("weread/ai-parse", `AI 返回的不是 JSON：${body.slice(0, 200)}`, 502);
    }

    const text = extractContent(json).trim();
    if (text === "") {
        const errmsg = (json as {error?: {message?: unknown}})?.error?.message;
        throw new WereadError(
            "weread/ai-empty",
            typeof errmsg === "string" ? `AI 没有返回内容：${errmsg}` : "AI 没有返回内容，换个模型或稍后重试。",
            502,
        );
    }
    return text;
}
