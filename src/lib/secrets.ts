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
 * 正因为「整表替换」，这里的失败模式是灾难性的：只要现读拿到的是一份不完整或错误的
 * 清单，提交就等于把别人的密钥全删了，而且不可恢复。所以写入链路上有三道闸：
 * 1. 只信内核读出来的清单；退回页面镜像时，镜像必须确实存在——表都没下发就放弃写入，
 *    但「下发了空表」是可信的「本来就一条都没有」（见 {@link currentItems}）。
 * 2. 内核返回空表、而镜像里明明有条目 → 判定为降权/脱敏读取，放弃写入。
 * 3. 提交前比对前后两份清单，除本次显式删除的条目外不允许少任何一条（{@link assertNothingLost}）。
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

/** 变量条目 */
interface VariableItem {
    name: string;
    value: string;
}

/**
 * 现读失败、镜像也不可信时抛出。
 *
 * 这时唯一安全的选择是「这次不写」：整表替换一旦提交，用户其他插件的 Key 就没了。
 * 报错文案要说清是保护性中止，否则用户会以为只是网络抖动。
 */
export class StoreUnavailableError extends Error {
    constructor(what: "密钥" | "变量") {
        super(
            `读取不到当前的${what}清单，为避免覆盖其他插件的${what}，本次保存已取消。` +
            `请稍后重试；确需修改请到「设置 → 密钥和变量」里手动操作。`,
        );
        this.name = "StoreUnavailableError";
    }
}

/** 内核下发的配置里那份镜像，写完之后同步过去，本会话内 getSecret 才能立刻读到 */
interface ConfigMirror {
    config?: {
        secrets?: {items?: SecretItem[]};
        variables?: {items?: VariableItem[]};
    }
}

/** 读内存镜像里的密钥条目（内核下发的那份） */
function mirroredItems(): SecretItem[] {
    const items = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config?.secrets?.items;
    return Array.isArray(items) ? items : [];
}

/** 读内存镜像里的变量条目 */
function mirroredVariables(): VariableItem[] {
    const items = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config?.variables?.items;
    return Array.isArray(items) ? items : [];
}

/**
 * 镜像里这张表是否**存在**。
 *
 * 必须和「存在但为空」区分开：内核下发了 `{items: []}` 说明密钥库里本来就没有条目，
 * 可以安全地整表写入；而 `config.secrets` 整个缺失说明这次读取不可信，必须中止。
 * 两者都表现为 `mirroredItems()` 返回空数组，只看长度会把它们混为一谈。
 */
function mirroredSecretsPresent(): boolean {
    const secrets = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config?.secrets;
    return secrets !== undefined && Array.isArray(secrets.items);
}

/** 变量表的镜像是否存在（语义同 {@link mirroredSecretsPresent}） */
function mirroredVariablesPresent(): boolean {
    const variables = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config?.variables;
    return variables !== undefined && Array.isArray(variables.items);
}

/**
 * 整表替换前的最后一道闸。
 *
 * 提交的表里若少了「既不是本次新增、也不是本次显式删除」的条目，说明合并逻辑退化了，
 * 直接中止。丢别人的密钥不可逆，宁可这次保存失败。
 */
function assertNothingLost<T extends {name: string}>(
    before: readonly T[],
    after: readonly T[],
    allowedRemovals: readonly string[],
    what: string,
): void {
    const kept = new Set(after.map((item) => item.name));
    const lost = before
        .map((item) => item.name)
        .filter((name) => !kept.has(name) && !allowedRemovals.includes(name));
    if (lost.length > 0) {
        throw new Error(`合并${what}时发现另有 ${lost.length} 条会丢失（合并逻辑异常），已中止本次保存`);
    }
}

/**
 * 读当前全部密钥条目。
 *
 * 优先问内核实况（`/api/setting/getSection` 返回明文），而不是用页面里的镜像：
 * 用户可能开着两个窗口、或者别的插件刚改过密钥库，用旧镜像整表提交会把别人
 * 新写的记录冲掉。
 *
 * 接口不可用时**只**退回到一份确实存在且非空的镜像；镜像为空或根本没有，
 * 就抛 {@link StoreUnavailableError} 放弃写入——拿「什么都没有」去整表提交，
 * 等于把用户的密钥库清空。同样地，内核返回空表但镜像里明显有条目时，说明这次
 * 读取被降权或脱敏了（非管理员会话不返回凭据），也不能当作「本来是空的」。
 */
async function currentItems(): Promise<SecretItem[]> {
    try {
        const response = await fetchSyncPost("/api/setting/getSection", {namespace: "secrets"});
        const items = (response as {data?: {conf?: {secrets?: {items?: SecretItem[]}}}})
            ?.data?.conf?.secrets?.items;
        if (Array.isArray(items)) {
            const cleaned = items.map((item) => ({
                name: String(item.name ?? ""),
                value: String(item.value ?? ""),
                allowedHosts: item.allowedHosts ?? [],
            })).filter((item) => item.name !== "");
            if (cleaned.length === 0 && mirroredItems().length > 0) {
                throw new StoreUnavailableError("密钥");
            }
            return cleaned;
        }
    } catch (error) {
        if (error instanceof StoreUnavailableError) {
            throw error;
        }
        // 接口本身不可用（网络/内核拒绝）：往下走镜像兜底
    }
    const mirrored = mirroredItems();
    if (mirrored.length > 0) {
        return mirrored;
    }
    // 镜像存在且确实是空表：用户从来没存过密钥（新装、或内核没有 getSection 的版本），
    // 这时允许整表写入，否则第一次保存 Key 会永远卡在「读取不到清单」。
    if (mirroredSecretsPresent()) {
        return [];
    }
    throw new StoreUnavailableError("密钥");
}

/**
 * 提交成功后把内核那份表整体同步进页面镜像。
 *
 * `getSecret` 读的就是 `window.siyuan.config.secrets.items`，不同步的话本会话内
 * 读到的还是旧值（例如刚保存的新 Key 校验的却是旧 Key）。整体替换而不是逐条改，
 * 是为了让镜像与内核保持一致——逐条改会漏掉刚才顺手删掉的那几条。
 */
function mirrorItems(items: readonly SecretItem[]): void {
    const config = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config;
    if (config === undefined) {
        return;
    }
    const next = items.map((item) => ({
        name: item.name,
        value: item.value,
        allowedHosts: item.allowedHosts ?? [],
    }));
    const secrets = config.secrets;
    if (secrets !== undefined && Array.isArray(secrets.items)) {
        // 原地改，保持数组引用不变（思源自己的设置页也拿着这个引用）
        secrets.items.length = 0;
        secrets.items.push(...next);
        return;
    }
    config.secrets = {items: next};
}

/**
 * 写入（或清空）若干条密钥。
 *
 * ⚠️ 实测：`/api/setting/setSecrets` 是**整表替换**，不是按 name 合并——
 * 只发一条会把仓库里其他密钥全部冲掉。所以这里先现读全量、合并后再整表提交，
 * 提交前还会校验「除了这次要删的，一条都不能少」。
 *
 * @param patch 名字 → 值；值为空串表示删除
 */
export async function writeSecrets(patch: Record<string, string>): Promise<void> {
    const current = await currentItems();
    const merged = current.map((item) => ({
        name: item.name,
        value: item.value,
        // 官方 UI 保存时同样会带上 allowedHosts ?? []，漏掉它会把其他密钥的白名单清空
        allowedHosts: item.allowedHosts ?? [],
    }));
    const removed: string[] = [];
    for (const [name, value] of Object.entries(patch)) {
        const found = merged.find((item) => item.name === name);
        if (value === "") {
            if (found !== undefined) {
                removed.push(name);
                merged.splice(merged.indexOf(found), 1);
            }
            continue;
        }
        if (found === undefined) {
            merged.push({name, value, allowedHosts: []});
        } else {
            found.value = value;
        }
    }
    assertNothingLost(current, merged, removed, "密钥");
    await submit(merged);
    mirrorItems(merged);
}

/** 从密钥库彻底删掉若干条（官方 UI 的删除也是整表重写） */
export async function deleteSecrets(names: readonly string[]): Promise<void> {
    const current = await currentItems();
    const kept = current
        .filter((item) => !names.includes(item.name))
        .map((item) => ({name: item.name, value: item.value, allowedHosts: item.allowedHosts ?? []}));
    assertNothingLost(current, kept, names, "密钥");
    await submit(kept);
    mirrorItems(kept);
}

/**
 * 现读全部变量。
 *
 * 与密钥同一套规矩：内核实况优先；接口不可用时只有镜像确实非空才敢继续，
 * 否则放弃写入（变量同样是整表替换）。
 */
async function currentVariables(): Promise<VariableItem[]> {
    try {
        const response = await fetchSyncPost("/api/setting/getSection", {namespace: "variables"});
        const items = (response as {data?: {conf?: {variables?: {items?: VariableItem[]}}}})
            ?.data?.conf?.variables?.items;
        if (Array.isArray(items)) {
            const cleaned = items
                .map((item) => ({name: String(item.name ?? ""), value: String(item.value ?? "")}))
                .filter((item) => item.name !== "");
            if (cleaned.length === 0 && mirroredVariables().length > 0) {
                throw new StoreUnavailableError("变量");
            }
            return cleaned;
        }
    } catch (error) {
        if (error instanceof StoreUnavailableError) {
            throw error;
        }
        // 接口本身不可用：往下走镜像兜底
    }
    const mirrored = mirroredVariables();
    if (mirrored.length > 0) {
        return mirrored;
    }
    if (mirroredVariablesPresent()) {
        return [];
    }
    throw new StoreUnavailableError("变量");
}

/** 提交成功后把整份变量表同步进页面镜像（`getVariable` 读的就是它） */
function mirrorVariables(items: readonly VariableItem[]): void {
    const config = (window as unknown as {siyuan?: ConfigMirror}).siyuan?.config;
    if (config === undefined) {
        return;
    }
    const next = items.map((item) => ({name: item.name, value: item.value}));
    const variables = config.variables;
    if (variables !== undefined && Array.isArray(variables.items)) {
        variables.items.length = 0;
        variables.items.push(...next);
        return;
    }
    config.variables = {items: next};
}

/** 写入（或删除）若干变量；整表提交，其余变量原样保留 */
export async function writeVariables(patch: Record<string, string | null>): Promise<void> {
    const current = await currentVariables();
    const removed = Object.entries(patch)
        .filter(([, value]) => value === null)
        .map(([name]) => name);
    const merged = current
        .filter((item) => !removed.includes(item.name))
        .map((item) => ({name: item.name, value: item.value}));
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
    assertNothingLost(current, merged, removed, "变量");
    let response: {code: number, msg: string};
    try {
        response = await fetchSyncPost("/api/setting/setVariables", {items: merged});
    } catch (error) {
        throw new Error(`写入变量失败：${String(error)}`);
    }
    if (response.code !== 0) {
        throw new Error(`写入变量失败：${response.msg || "未知错误"}`);
    }
    mirrorVariables(merged);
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
