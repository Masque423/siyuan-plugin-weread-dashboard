/**
 * 微信读书 Agent Gateway 客户端（移植自上游 host/weread/gateway.ts）。
 *
 * 唯一改动是传输层：上游用 undici + 可选 ProxyAgent，这里改成思源内核的
 * `/api/network/forwardProxy` 代发，绕开浏览器 CORS。
 *
 * 错误语义完整保留：
 *   401 → Key 无效/过期；403 → 出口被风控（Key 可能有效）；非 2xx → HTTP 错误；
 *   errcode != 0 → 业务错误。
 */

import {fetchSyncPost} from "siyuan";
import {readConfig} from "./settings";

const GATEWAY_URL = "https://i.weread.qq.com/api/agent/gateway";
const SKILL_VERSION = "1.0.3";

/**
 * forwardProxy 的默认超时只有 7s，笔记接口在全量同步时明显不够。
 * 已实测：内核接受 30000（8s 延迟的请求能正常返回）。
 */
export const FORWARD_TIMEOUT_MS = 30000;

/** Agent 接口的分页大小（上游约定） */
export const PAGE_SIZE = 100;

/** 结构化错误，带上游的错误码 */
export class WereadError extends Error {
    readonly code: string;
    readonly status: number;
    readonly detail?: unknown;

    constructor(code: string, message: string, status = 502, detail?: unknown) {
        super(message);
        this.name = "WereadError";
        this.code = code;
        this.status = status;
        this.detail = detail;
    }
}

/** 内核 forwardProxy 的返回体 */
interface ForwardProxyData {
    url?: string;
    status: number;
    contentType?: string;
    body: string;
    elapsed?: number;
}

/** 一次调用的附加信息，给设置页/调试用 */
export interface AgentMeta {
    /** 上游 HTTP 状态码 */
    httpStatus: number;
    /** 内核记录的耗时（毫秒） */
    elapsedMs?: number;
    /** 响应体字节数 */
    bodyBytes: number;
    /** 响应 Content-Type */
    contentType: string;
}

export interface AgentResult<T> {
    json: T;
    meta: AgentMeta;
}

export interface CallOptions {
    /** 覆盖默认超时；调试时可调小 */
    timeoutMs?: number;
}

/** 读取 Key，未配置时抛出可识别错误 */
async function requireApiKey(): Promise<string> {
    const {apiKey} = await readConfig();
    const key = apiKey.trim();
    if (key === "") {
        throw new WereadError("weread/no-key", "未配置微信读书 API Key", 401);
    }
    return key;
}

/** 判断内核错误信息是否属于超时 */
function isTimeoutMessage(message: string): boolean {
    return /deadline exceeded|timeout|timed out/i.test(message);
}

/**
 * 调用一个 Agent API 并返回解析后的 JSON 与元信息。
 *
 * @param apiName 形如 `/shelf/sync`
 * @param params 平铺的业务参数，与 api_name 同级展开
 */
export async function callAgentWithMeta<T = unknown>(
    apiName: string,
    params: Record<string, unknown> = {},
    options: CallOptions = {},
): Promise<AgentResult<T>> {
    const key = await requireApiKey();
    const timeoutMs = options.timeoutMs ?? FORWARD_TIMEOUT_MS;

    let response: {code: number; msg: string; data?: unknown};
    try {
        response = await fetchSyncPost("/api/network/forwardProxy", {
            url: GATEWAY_URL,
            method: "POST",
            timeout: timeoutMs,
            contentType: "application/json",
            headers: [{
                Authorization: `Bearer ${key}`,
                accept: "application/json, text/plain, */*",
            }],
            payload: {api_name: apiName, skill_version: SKILL_VERSION, ...params},
            payloadEncoding: "json",
            responseEncoding: "text",
        });
    } catch (error) {
        throw new WereadError("siyuan/forward", `调用思源内核代发失败：${String(error)}`, 502);
    }

    // 内核层失败：网络不可达、DNS 失败、超时等，data 为 null
    if (response.code !== 0) {
        const message = response.msg || "未知错误";
        if (isTimeoutMessage(message)) {
            throw new WereadError(
                "weread/timeout",
                `请求微信读书超时（${Math.round(timeoutMs / 1000)}s），可能是网络较慢或书太多。${message}`,
                504,
            );
        }
        throw new WereadError("siyuan/forward", `思源内核代发失败：${message}`, 502);
    }

    const data = response.data as ForwardProxyData;
    if (!data || typeof data.status !== "number") {
        throw new WereadError("siyuan/forward", "思源内核返回了无法识别的代发结果", 502, data);
    }

    const meta: AgentMeta = {
        httpStatus: data.status,
        elapsedMs: data.elapsed,
        bodyBytes: typeof data.body === "string" ? data.body.length : 0,
        contentType: data.contentType ?? "",
    };

    // 401 = Key 无效；403 = Key 可能有效，但出口 IP 被风控。两者必须分开报。
    if (data.status === 401) {
        throw new WereadError("weread/unauthorized", "API Key 无效或已过期", 401, meta);
    }
    if (data.status === 403) {
        throw new WereadError(
            "weread/blocked",
            "微信读书拒绝了当前网络出口（风控 403）。Key 可能有效，但本机出口 IP 被限制。",
            403,
            meta,
        );
    }
    if (data.status < 200 || data.status >= 300) {
        throw new WereadError("weread/http", `微信读书接口返回 HTTP ${data.status}`, 502, meta);
    }

    let json: unknown;
    try {
        json = JSON.parse(data.body);
    } catch (error) {
        const snippet = (data.body || "").slice(0, 200);
        throw new WereadError("weread/parse", `微信读书返回非 JSON：${String(error)}｜${snippet}`, 502, meta);
    }

    const errcode = (json as {errcode?: unknown})?.errcode;
    if (typeof errcode === "number" && errcode !== 0) {
        const errmsg = (json as {errmsg?: unknown})?.errmsg;
        throw new WereadError(
            `weread/${errcode}`,
            typeof errmsg === "string" && errmsg !== "" ? errmsg : `微信读书错误码 ${errcode}`,
            200,
            meta,
        );
    }

    return {json: json as T, meta};
}

/** Key 有效性判定：与上游一致，区分「无效」「风控」「未知」 */
export type KeyVerdict = "valid" | "invalid" | "blocked" | "unknown";

/** 轻量探针，走 `/_list`，不会拉全量数据 */
export async function validateKey(): Promise<KeyVerdict> {
    try {
        await callAgent("/_list");
        return "valid";
    } catch (error) {
        if (error instanceof WereadError) {
            if (error.code === "weread/unauthorized") {
                return "invalid";
            }
            if (error.code === "weread/blocked") {
                return "blocked";
            }
        }
        return "unknown";
    }
}

/**
 * 直接打一次 forwardProxy，不经过微信读书。
 * 用于确认内核是否按传入的 timeout 执行（传 30s 时，8s 延迟的请求能正常返回）。
 */
export async function probeForwardProxy(
    url = "https://httpbin.org/delay/8",
    timeoutMs = FORWARD_TIMEOUT_MS,
): Promise<{status: number; elapsedMs?: number; bodyBytes: number}> {
    const started = Date.now();
    const response = await fetchSyncPost("/api/network/forwardProxy", {
        url,
        method: "GET",
        timeout: timeoutMs,
        contentType: "application/json",
        headers: [{accept: "application/json, text/plain, */*"}],
        payload: {},
        payloadEncoding: "json",
        responseEncoding: "text",
    });
    if (response.code !== 0) {
        throw new WereadError(
            isTimeoutMessage(response.msg || "") ? "siyuan/timeout" : "siyuan/forward",
            response.msg || `HTTP 探测失败（${Date.now() - started}ms）`,
            502,
        );
    }
    const data = response.data as ForwardProxyData;
    return {
        status: data.status,
        elapsedMs: data.elapsed,
        bodyBytes: typeof data.body === "string" ? data.body.length : 0,
    };
}

/**
 * 与上游 `callAgent` 同签名：返回解析后的 JSON 本体。
 *
 * 上游的解析/分页/笔记流都直接消费这个返回值，签名保持 `Promise<T>`
 * 才能让那些文件零改动。需要 HTTP 状态等元信息时用 {@link callAgentWithMeta}。
 *
 * 第三个参数在 `paginate.ts` / `journal.ts` 里传的是 AbortSignal（上游用它中断
 * 请求）；内核 forwardProxy 不支持中断，这里保留参数位置并忽略。
 */
export function callAgent<T = unknown>(
    apiName: string,
    params: Record<string, unknown> = {},
    _signalOrOptions?: AbortSignal | CallOptions,
): Promise<T> {
    return callAgentWithMeta<T>(apiName, params).then((result) => result.json)
}
