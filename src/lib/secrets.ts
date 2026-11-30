/**
 * 思源的「密钥和变量」仓库。
 *
 * 为什么用它：插件自己的 `saveData` 落在
 * `data/storage/petal/<plugin>/settings`，是**明文**，任何人拿到工作空间目录
 * 都能直接读到微信读书 Key 和 AI Key。思源的密钥库由内核加密后写入
 * `conf/conf.json`（实测落盘是 32 字节密文，不是明文），前端通过
 * `plugin.getSecret(name)` 拿到运行时明文，这是官方给插件放密钥的位置。
 *
 * 与「变量」的分工：密文（需要藏起来的值）放密钥库，非敏感的配置放变量库
 * （`WEREAD_AI_BASE_URL` / `WEREAD_AI_MODEL` 这类），两者都在「设置 → 密钥和变量」
 * 这同一个页面里，用户一处配完。
 *
 * 两个写入接口的语义都是**整表替换**而不是按名合并（实测：只发一条会冲掉其余全部），
 * 所以写入前必须现读全量、客户端合并后再提交。密钥它没有单独的删除接口，
 * 删一条 = 整表重写时把它排除掉。
 *
 * @module dsh-weread/src/lib/secrets
 */

import {fetchSyncPost} from "siyuan";

/** 微信读书 API Key 在密钥库里的名字 */
export const SECRET_WEREAD_KEY = "WEREAD_API_KEY";

/** AI 接口 Key 在密钥库里的名字 */
export const SECRET_AI_KEY = "WEREAD_AI_KEY";

/** AI 接口地址在变量库里的名字（非敏感，明文存放） */
export const VARIABLE_AI_BASE_URL = "WEREAD_AI_BASE_URL";

/** AI 模型名在变量库里的名字 */
export const VARIABLE_AI_MODEL = "WEREAD_AI_MODEL";

/** 由 index.tsx 注入 Plugin 实例（它的 getSecret 读的是内核下发的配置） */
interface SecretReader {
    getSecret(name: string): string;
    getVariable(name: string): string;
}

let reader: SecretReader | null = null;

export function bindSecrets(target: SecretReader): void {
    reader = target;
}

/** 读取变量明文；没绑定或读取失败时返回空串 */
export function readVariable(name: string): string {
    if (reader === null || typeof reader.getVariable !== "function") {
        return "";
    }
    try {
        return (reader.getVariable(name) ?? "").trim();
    } catch {
        return "";
    }
}

/** 读取密钥明文；没绑定或读取失败时返回空串 */
export function readSecret(name: string): string {
    if (reader === null) {
        return "";
    }
    try {
        return (reader.getSecret(name) ?? "").trim();
    } catch {
        return "";
    }
}

/** 已存的密钥条目（含白名单），整表提交时必须原样带回 */
interface SecretItem {
    name: string;
    value: string;
    allowedHosts?: string[] | null;
}

/** 内核下发的配置里那份镜像，写完之后同步过去，本会话内 getSecret 才能立刻读到 */
interface ConfigMirror {
    config?: {secrets?: {items?: SecretItem[]}}
}

/** 读内存镜像里的密钥条目（内核下发的那份） */
function mirroredItems(): SecretItem[] {
    const items = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config?.secrets?.items;
    return Array.isArray(items) ? items : [];
}

/**
 * 读当前全部密钥条目。
 *
 * 优先问内核实况（`/api/setting/getSection` 返回明文），而不是用页面里的镜像：
 * 用户可能开着两个窗口、或者别的插件刚改过密钥库，用旧镜像整表提交会把别人
 * 新写的记录冲掉。接口不可用时退回镜像。
 */
async function currentItems(): Promise<SecretItem[]> {
    try {
        const response = await fetchSyncPost("/api/setting/getSection", {namespace: "secrets"});
        const items = (response as {data?: {conf?: {secrets?: {items?: SecretItem[]}}}})
            ?.data?.conf?.secrets?.items;
        if (Array.isArray(items)) {
            return items.map((item) => ({
                name: String(item.name ?? ""),
                value: String(item.value ?? ""),
                allowedHosts: item.allowedHosts ?? [],
            })).filter((item) => item.name !== "");
        }
    } catch {
        // 读不到就用镜像兜底
    }
    return mirroredItems();
}

function mirrorSecret(name: string, value: string): void {
    const siyuan = (window as unknown as {siyuan?: ConfigMirror}).siyuan;
    const items = siyuan?.config?.secrets?.items;
    if (!Array.isArray(items)) {
        return;
    }
    const found = items.find((item) => item.name === name);
    if (found !== undefined) {
        found.value = value;
        return;
    }
    items.push({name, value});
}

/**
 * 写入（或清空）若干条密钥。
 *
 * ⚠️ 实测：`/api/setting/setSecrets` 是**整表替换**，不是按 name 合并——
 * 只发一条会把仓库里其他密钥全部冲掉。所以这里先读内存里的镜像、合并后再整表提交。
 *
 * @param patch 名字 → 值；值为空串表示删除
 */
export async function writeSecrets(patch: Record<string, string>): Promise<void> {
    const merged = (await currentItems()).map((item) => ({
        name: item.name,
        value: item.value,
        // 官方 UI 保存时同样会带上 allowedHosts ?? []，漏掉它会把其他密钥的白名单清空
        allowedHosts: item.allowedHosts ?? [],
    }));
    for (const [name, value] of Object.entries(patch)) {
        const found = merged.find((item) => item.name === name);
        if (found === undefined) {
            merged.push({name, value, allowedHosts: []});
        } else {
            found.value = value;
        }
    }
    await submit(merged);
    for (const [name, value] of Object.entries(patch)) {
        mirrorSecret(name, value);
    }
}

/** 从密钥库彻底删掉若干条（官方 UI 的删除也是整表重写） */
export async function deleteSecrets(names: readonly string[]): Promise<void> {
    const kept = (await currentItems())
        .filter((item) => !names.includes(item.name))
        .map((item) => ({name: item.name, value: item.value, allowedHosts: item.allowedHosts ?? []}));
    await submit(kept);
    const items = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config?.secrets?.items;
    if (Array.isArray(items)) {
        const remaining = items.filter((item) => !names.includes(item.name));
        items.length = 0;
        items.push(...remaining);
    }
}

/** 变量条目 */
interface VariableItem {
    name: string;
    value: string;
}

/** 现读全部变量（内核实况优先，失败退回页面镜像） */
async function currentVariables(): Promise<VariableItem[]> {
    try {
        const response = await fetchSyncPost("/api/setting/getSection", {namespace: "variables"});
        const items = (response as {data?: {conf?: {variables?: {items?: VariableItem[]}}}})
            ?.data?.conf?.variables?.items;
        if (Array.isArray(items)) {
            return items
                .map((item) => ({name: String(item.name ?? ""), value: String(item.value ?? "")}))
                .filter((item) => item.name !== "");
        }
    } catch {
        // 读不到就用镜像兜底
    }
    const mirrored = (window as unknown as {siyuan?: {config?: {variables?: {items?: VariableItem[]}}}})
        .siyuan?.config?.variables?.items;
    return Array.isArray(mirrored) ? mirrored : [];
}

/** 写入（或删除）若干变量；整表提交，其余变量原样保留 */
export async function writeVariables(patch: Record<string, string | null>): Promise<void> {
    const current = await currentVariables();
    const merged = current.filter((item) => {
        const next = patch[item.name];
        return next !== null; // null 表示删除
    });
    for (const [name, value] of Object.entries(patch)) {
        if (value === null) {
            continue;
        }
        const found = merged.find((item) => item.name === name);
        if (found === undefined) {
            merged.push({name, value});
        } else {
            found.value = value;
        }
    }
    let response: {code: number, msg: string};
    try {
        response = await fetchSyncPost("/api/setting/setVariables", {items: merged});
    } catch (error) {
        throw new Error(`写入变量失败：${String(error)}`);
    }
    if (response.code !== 0) {
        throw new Error(`写入变量失败：${response.msg || "未知错误"}`);
    }
    const mirrored = (window as unknown as {siyuan?: {config?: {variables?: {items?: VariableItem[]}}}})
        .siyuan?.config?.variables?.items;
    if (Array.isArray(mirrored)) {
        mirrored.length = 0;
        mirrored.push(...merged);
    }
}

/** 整表提交 */
async function submit(items: SecretItem[]): Promise<void> {
    let response: {code: number, msg: string};
    try {
        response = await fetchSyncPost("/api/setting/setSecrets", {items});
    } catch (error) {
        throw new Error(`写入密钥库失败：${String(error)}`);
    }
    if (response.code !== 0) {
        throw new Error(`写入密钥库失败：${response.msg || "未知错误"}`);
    }
}

/** 写入单条密钥（内部走整表合并） */
export async function writeSecret(name: string, value: string): Promise<void> {
    await writeSecrets({[name]: value});
}
