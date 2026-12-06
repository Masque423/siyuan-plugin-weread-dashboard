/**
 * 插件配置（对应原项目 host/config.ts）。
 *
 * 字段结构沿用上游：apiKey / proxy / shelfMode / AI 三项。
 *
 * 存储分两处：
 * - **密钥**（微信读书 Key、AI Key）放思源的「密钥和变量」仓库，由内核加密后
 *   写入 conf.json，前端经 `getSecret` 读取（见 lib/secrets.ts）。
 * - **非密钥**（数据源、AI 地址与模型、代理）放 `saveData('settings')`。
 *
 * 早期版本把 Key 明文放在 settings 里，`migrateLegacyKeys()` 会在首次读取时
 * 把它们搬进密钥库并把明文字段删掉。
 */

import type {ShelfMode} from "../types.js";
import {
    deleteSecrets,
    readSecret,
    readVariable,
    SECRET_AI_KEY,
    SECRET_WEREAD_KEY,
    VARIABLE_AI_BASE_URL,
    VARIABLE_AI_MODEL,
    writeSecrets,
    writeVariables,
} from "./secrets.js";
import {readStorageStrict, writeStorage} from "./storage.js";
import {sha256Hex} from "./util/sha256.js";

const STORAGE_NAME = "settings";

/** 运行时配置：密钥已从密钥库解出，调用方无感知 */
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

/** 落盘的非密钥字段（+ 早期版本遗留的明文 Key，仅用于迁移） */
interface PersistedConfig {
    proxy?: string;
    aiBaseURL?: string;
    aiModel?: string;
    shelfMode?: ShelfMode;
    /** @deprecated 已迁到密钥库，读到就搬走 */
    apiKey?: string;
    /** @deprecated 同上 */
    aiApiKey?: string;
}

/** 书架默认数据源：真实书架（含文件夹与有声书） */
export const DEFAULT_SHELF_MODE: ShelfMode = "bookshelf";

/** 校验数据源取值，非法值回落到默认 */
export function shelfModeOf(value: unknown): ShelfMode {
    return value === "bookshelf" || value === "notebooks" ? value : DEFAULT_SHELF_MODE;
}

/** 把落盘数据收敛成合法结构，不凭空捏造字段 */
function normalize(raw: unknown): PersistedConfig {
    const parsed = (raw ?? {}) as PersistedConfig;
    const config: PersistedConfig = {};
    if (typeof parsed.proxy === "string" && parsed.proxy !== "") {
        config.proxy = parsed.proxy;
    }
    if (typeof parsed.aiBaseURL === "string" && parsed.aiBaseURL !== "") {
        config.aiBaseURL = parsed.aiBaseURL;
    }
    if (typeof parsed.aiModel === "string" && parsed.aiModel !== "") {
        config.aiModel = parsed.aiModel;
    }
    if (parsed.shelfMode === "bookshelf" || parsed.shelfMode === "notebooks") {
        config.shelfMode = parsed.shelfMode;
    }
    // 遗留明文字段原样保留，交给迁移逻辑处理
    if (typeof parsed.apiKey === "string" && parsed.apiKey.trim() !== "") {
        config.apiKey = parsed.apiKey.trim();
    }
    if (typeof parsed.aiApiKey === "string" && parsed.aiApiKey.trim() !== "") {
        config.aiApiKey = parsed.aiApiKey.trim();
    }
    return config;
}

/** 迁移只尝试一次，失败下轮再试 */
let migrationTried = false;

/**
 * 把早期版本留在 settings 里的明文 Key 搬进密钥库。
 * 密钥库读回非空时不覆盖（用户可能已经在设置里改过）。
 *
 * @returns 迁移之后应该落盘的配置（遗留字段已剔除）
 */
async function migrateLegacyKeys(stored: PersistedConfig): Promise<PersistedConfig> {
    if (migrationTried) {
        return stored;
    }
    const moved: string[] = [];
    try {
        const patch: Record<string, string> = {};
        if (stored.apiKey !== undefined && readSecret(SECRET_WEREAD_KEY) === "") {
            patch[SECRET_WEREAD_KEY] = stored.apiKey;
            moved.push("apiKey");
        }
        if (stored.aiApiKey !== undefined && readSecret(SECRET_AI_KEY) === "") {
            patch[SECRET_AI_KEY] = stored.aiApiKey;
            moved.push("aiApiKey");
        }
        if (Object.keys(patch).length > 0) {
            await writeSecrets(patch);
        }
        const variables: Record<string, string> = {};
        if (stored.aiBaseURL !== undefined && readVariable(VARIABLE_AI_BASE_URL) === "") {
            variables[VARIABLE_AI_BASE_URL] = stored.aiBaseURL;
            moved.push("aiBaseURL");
        }
        if (stored.aiModel !== undefined && readVariable(VARIABLE_AI_MODEL) === "") {
            variables[VARIABLE_AI_MODEL] = stored.aiModel;
            moved.push("aiModel");
        }
        if (Object.keys(variables).length > 0) {
            await writeVariables(variables);
        }
    } catch {
        // 密钥库暂时不可用：保留明文，下次再试
        return stored;
    }
    migrationTried = true;
    if (moved.length === 0
        && stored.apiKey === undefined && stored.aiApiKey === undefined
        && stored.aiBaseURL === undefined && stored.aiModel === undefined) {
        return stored;
    }
    // 搬完就把 settings 里的这些字段清掉，避免两处都有值
    const {apiKey: _legacy, aiApiKey: _legacyAi, aiBaseURL: _legacyUrl, aiModel: _legacyModel, ...rest} = stored;
    await writeStorage(STORAGE_NAME, rest);
    return rest;
}

/**
 * 落盘配置的内存副本。
 *
 * `readConfig()` 在每条请求路径上都会被调用（`requireApiKey`、`ensureAccount`），
 * 而 `loadData` 是一次内核 IPC。非密钥字段只由本插件的 `writeConfig` 改
 * （数据源、代理），所以读一次记住即可，写入时作废——密钥与变量仍每次都现读，
 * 那是同步内存读取，换 Key 的侦测不受影响。
 */
let persistedCache: PersistedConfig | null = null;

/** 作废落盘配置副本；`writeConfig` 写完必须调用 */
export function invalidateConfigCache(): void {
    persistedCache = null;
}

/** 是否还有待迁移的遗留明文字段 */
function hasLegacyKeys(config: PersistedConfig): boolean {
    return config.apiKey !== undefined || config.aiApiKey !== undefined
        || config.aiBaseURL !== undefined || config.aiModel !== undefined;
}

async function readPersisted(): Promise<PersistedConfig> {
    if (persistedCache !== null) {
        return persistedCache;
    }
    let raw: PersistedConfig | null;
    try {
        raw = await readStorageStrict<PersistedConfig>(STORAGE_NAME);
    } catch {
        // 内核暂时读不到：本次按默认值返回，但绝不缓存（否则用户配置会被当成默认值）
        return normalize(null);
    }
    const stored = normalize(raw);
    const migrated = await migrateLegacyKeys(stored);
    // 迁移没成功时也不能缓存，否则这次进程内再也不会重试
    if (migrationTried || !hasLegacyKeys(migrated)) {
        persistedCache = migrated;
    }
    return migrated;
}

/**
 * 账号切换（Key 变了）的侦测与通知。
 *
 * 换 Key 有两条路：本插件设置面板，以及在思源「设置 → 密钥和变量」里直接改。
 * 只有前者能自己派发事件，后者完全不受插件控制。所以判断统一放在
 * {@link readConfig} 里做——任何调用方只要读到新 Key，就说明账号变了，
 * 此时进程内缓存（书架、书详情、统计）全都是上一个账号的数据，必须整体作废。
 *
 * 指纹只存 sha256 前 16 位：够用，也不在内存里多留一份明文 Key。
 */
let apiKeyFingerprint = "";
let apiKeySeeded = false;
const accountChangeListeners: Array<() => void> = [];

/** 订阅「Key 已更换」；回调在 readConfig 内同步执行，要轻量 */
export function onAccountChange(listener: () => void): void {
    accountChangeListeners.push(listener);
}

/** 记录本次读到的 Key，返回是否发生了变化（第一次读取只播种，不算变化） */
function noteApiKey(apiKey: string): boolean {
    const next = apiKey === "" ? "" : sha256Hex(apiKey).slice(0, 16);
    const changed = apiKeySeeded && next !== apiKeyFingerprint;
    apiKeyFingerprint = next;
    apiKeySeeded = true;
    return changed;
}

/** 通知订阅者；某个订阅者出错不能连累配置读取本身 */
function notifyAccountChange(): void {
    for (const listener of accountChangeListeners) {
        try {
            listener();
        } catch {
            // 忽略：清理动作失败不该让网络请求跟着失败
        }
    }
}

/** 读取配置：非密钥字段来自存储，两个 Key 来自密钥库 */
export async function readConfig(): Promise<WereadConfig> {
    const stored = await readPersisted();
    const apiKey = readSecret(SECRET_WEREAD_KEY);
    if (noteApiKey(apiKey)) {
        notifyAccountChange();
    }
    const config: WereadConfig = {apiKey};
    if (stored.proxy !== undefined) {
        config.proxy = stored.proxy;
    }
    // AI 地址与模型存在变量库；旧版本存在 settings 里的值由 migrateLegacyKeys 搬走
    const baseURL = readVariable(VARIABLE_AI_BASE_URL) || stored.aiBaseURL;
    if (baseURL !== undefined && baseURL !== "") {
        config.aiBaseURL = baseURL;
    }
    const model = readVariable(VARIABLE_AI_MODEL) || stored.aiModel;
    if (model !== undefined && model !== "") {
        config.aiModel = model;
    }
    if (stored.shelfMode !== undefined) {
        config.shelfMode = stored.shelfMode;
    }
    const aiKey = readSecret(SECRET_AI_KEY);
    if (aiKey !== "") {
        config.aiApiKey = aiKey;
    }
    return config;
}

/**
 * 合并写入配置。
 * 传 `apiKey` / `aiApiKey` 时写的是密钥库，其余字段写 settings。
 */
export async function writeConfig(patch: Partial<WereadConfig>): Promise<WereadConfig> {
    // 密钥库是整表替换，两个 Key 必须一次提交；空串表示删除该条
    const secretPatch: Record<string, string> = {};
    const toDelete: string[] = [];
    if (patch.apiKey !== undefined) {
        const value = patch.apiKey.trim();
        if (value === "") {
            toDelete.push(SECRET_WEREAD_KEY);
        } else {
            secretPatch[SECRET_WEREAD_KEY] = value;
        }
    }
    if (patch.aiApiKey !== undefined) {
        const value = patch.aiApiKey.trim();
        if (value === "") {
            toDelete.push(SECRET_AI_KEY);
        } else {
            secretPatch[SECRET_AI_KEY] = value;
        }
    }
    if (Object.keys(secretPatch).length > 0) {
        await writeSecrets(secretPatch);
    }
    if (toDelete.length > 0) {
        await deleteSecrets(toDelete);
    }
    // AI 地址与模型写变量库（与密钥同在「设置 → 密钥和变量」，空串表示删除）
    //
    // 空串只在变量确实有值时才提交成删除：设置面板每次「确定」都会带上这两项，
    // 若用户本来就没配 AI，提交一个「删除一条不存在的变量」会白读一遍变量库，
    // 而变量库读不到时（getSection 不可用且镜像为空）整次保存都会被拒——
    // 用户只是想换个书架数据源，不该因此失败。
    const variablePatch: Record<string, string | null> = {};
    if (patch.aiBaseURL !== undefined) {
        const value = patch.aiBaseURL.trim();
        if (value !== "") {
            variablePatch[VARIABLE_AI_BASE_URL] = value;
        } else if (readVariable(VARIABLE_AI_BASE_URL) !== "") {
            variablePatch[VARIABLE_AI_BASE_URL] = null;
        }
    }
    if (patch.aiModel !== undefined) {
        const value = patch.aiModel.trim();
        if (value !== "") {
            variablePatch[VARIABLE_AI_MODEL] = value;
        } else if (readVariable(VARIABLE_AI_MODEL) !== "") {
            variablePatch[VARIABLE_AI_MODEL] = null;
        }
    }
    if (Object.keys(variablePatch).length > 0) {
        await writeVariables(variablePatch);
    }

    const persistedPatch: PersistedConfig = {};
    if (patch.proxy !== undefined) {
        persistedPatch.proxy = patch.proxy;
    }
    if (patch.shelfMode !== undefined) {
        persistedPatch.shelfMode = patch.shelfMode;
    }
    // 只有真要改落盘字段时才碰 settings。读失败时宁可这次保存失败，也不拿
    // 「空配置 + 本次补丁」去覆盖——那会把用户已有的数据源/代理写丢。
    if (Object.keys(persistedPatch).length > 0) {
        let current: PersistedConfig;
        try {
            current = normalize(await readStorageStrict<PersistedConfig>(STORAGE_NAME));
        } catch (error) {
            throw new Error(`读取插件配置失败，为避免覆盖已有设置，本次保存已取消：${String(error)}`);
        }
        const merged = normalize({...current, ...persistedPatch});
        delete merged.apiKey;
        delete merged.aiApiKey;
        delete merged.aiBaseURL;
        delete merged.aiModel;
        await writeStorage(STORAGE_NAME, merged);
    }
    // 落盘配置变了：内存副本必须作废，否则后面的 readConfig 还读旧值
    invalidateConfigCache();
    return readConfig();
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
