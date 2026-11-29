/**
 * 插件配置（对应原项目 host/config.ts）。
 *
 * 字段结构沿用上游：apiKey / proxy / shelfMode / AI 三项。
 * 差别只有一处——上游把配置写进 $DSH_HOME 下的 JSON 文件（mode 600），
 * 这里换成思源的 saveData('settings')。
 */

import type {ShelfMode} from "../types";
import {readStorage, writeStorage} from "./storage";

const STORAGE_NAME = "settings";

/** 持久化的配置结构，字段名与上游保持一致 */
export interface WereadConfig {
    /** 微信读书 Agent API 的 Bearer Key，未配置时为空串 */
    apiKey: string;
    /** 可选出口代理（上游支持，插件内暂不生效，留作提示用） */
    proxy?: string;
    /** AI 接口：OpenAI 兼容的 baseURL / key / model */
    aiBaseURL?: string;
    aiApiKey?: string;
    aiModel?: string;
    /** 书架数据源，缺省时用 bookshelf */
    shelfMode?: ShelfMode;
}

/** 未配置时的默认值 */
const EMPTY: WereadConfig = {apiKey: ""};

/** 书架默认数据源：真实书架（含文件夹与有声书） */
export const DEFAULT_SHELF_MODE: ShelfMode = "bookshelf";

/** 校验数据源取值，非法值回落到默认 */
export function shelfModeOf(value: unknown): ShelfMode {
    return value === "bookshelf" || value === "notebooks" ? value : DEFAULT_SHELF_MODE;
}

/** 把任意来源的数据收敛成合法配置，不凭空捏造字段 */
function normalize(raw: unknown): WereadConfig {
    const parsed = (raw ?? {}) as Partial<WereadConfig>;
    const config: WereadConfig = {apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : ""};
    if (typeof parsed.proxy === "string" && parsed.proxy !== "") {
        config.proxy = parsed.proxy;
    }
    if (typeof parsed.aiBaseURL === "string" && parsed.aiBaseURL !== "") {
        config.aiBaseURL = parsed.aiBaseURL;
    }
    if (typeof parsed.aiApiKey === "string" && parsed.aiApiKey !== "") {
        config.aiApiKey = parsed.aiApiKey;
    }
    if (typeof parsed.aiModel === "string" && parsed.aiModel !== "") {
        config.aiModel = parsed.aiModel;
    }
    if (parsed.shelfMode === "bookshelf" || parsed.shelfMode === "notebooks") {
        config.shelfMode = parsed.shelfMode;
    }
    return config;
}

/** 读取配置，缺失或损坏时返回空配置 */
export async function readConfig(): Promise<WereadConfig> {
    return normalize(await readStorage<Partial<WereadConfig>>(STORAGE_NAME));
}

/** 合并写入配置，返回写入后的完整配置 */
export async function writeConfig(patch: Partial<WereadConfig>): Promise<WereadConfig> {
    const next = normalize({...await readConfig(), ...patch});
    await writeStorage(STORAGE_NAME, next);
    return next;
}

/** 保存 API Key；传空串表示清除 */
export async function saveApiKey(apiKey: string): Promise<WereadConfig> {
    return writeConfig({apiKey: apiKey.trim()});
}

/** 展示用的打码 Key：保留前缀与末 4 位 */
export function maskKey(key: string): string {
    if (key === "") {
        return "";
    }
    return `wrk-****${key.length > 4 ? key.slice(-4) : ""}`;
}

/** 当前 Key 的展示状态（不发请求） */
export type AuthState = "unset" | "unknown";

export async function getAuthState(): Promise<{state: AuthState; masked: string}> {
    const {apiKey} = await readConfig();
    return apiKey === "" ? {state: "unset", masked: ""} : {state: "unknown", masked: maskKey(apiKey)};
}
