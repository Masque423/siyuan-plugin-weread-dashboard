/**
 * 思源的「密钥和变量」仓库。
 *
 * 为什么用它：插件自己的 `saveData` 落在
 * `data/storage/petal/<plugin>/settings`，是**明文**，任何人拿到工作空间目录
 * 都能直接读到微信读书 Key 和 AI Key。思源的密钥库由内核加密后写入
 * `conf/conf.json`（实测落盘是 32 字节密文，不是明文），前端通过
 * `plugin.getSecret(name)` 拿到运行时明文，这是官方给插件放密钥的位置。
 *
 * 内核只提供 `POST /api/setting/setSecrets`（merge 语义），没有删除接口；
 * 删除 = 把值写成空串。
 *
 * @module dsh-weread/src/lib/secrets
 */

import {fetchSyncPost} from "siyuan";

/** 微信读书 API Key 在密钥库里的名字 */
export const SECRET_WEREAD_KEY = "WEREAD_API_KEY";

/** AI 接口 Key 在密钥库里的名字 */
export const SECRET_AI_KEY = "WEREAD_AI_KEY";

/** 由 index.tsx 注入 Plugin 实例（它的 getSecret 读的是内核下发的配置） */
interface SecretReader {
    getSecret(name: string): string;
}

let reader: SecretReader | null = null;

export function bindSecrets(target: SecretReader): void {
    reader = target;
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

/** 内核下发的配置里那份镜像，写完之后同步过去，本会话内 getSecret 才能立刻读到 */
interface ConfigMirror {
    config?: {secrets?: {items?: Array<{name: string, value: string}>}}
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
    const current = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config?.secrets?.items ?? [];
    const merged = current.map((item) => ({name: item.name, value: item.value}));
    for (const [name, value] of Object.entries(patch)) {
        const found = merged.find((item) => item.name === name);
        if (found === undefined) {
            merged.push({name, value});
        } else {
            found.value = value;
        }
    }
    let response: {code: number, msg: string};
    try {
        response = await fetchSyncPost("/api/setting/setSecrets", {items: merged});
    } catch (error) {
        throw new Error(`写入密钥库失败：${String(error)}`);
    }
    if (response.code !== 0) {
        throw new Error(`写入密钥库失败：${response.msg || "未知错误"}`);
    }
    for (const [name, value] of Object.entries(patch)) {
        mirrorSecret(name, value);
    }
}

/** 写入单条密钥（内部走整表合并） */
export async function writeSecret(name: string, value: string): Promise<void> {
    await writeSecrets({[name]: value});
}
