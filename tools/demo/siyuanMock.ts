/**
 * demo 构建里顶替 'siyuan' 模块的最小实现。
 * 面板本身不直接用 siyuan API，但 styles.ts / 组件链上可能有引用，
 * 这里给一个够用的空实现，避免打包解析失败。
 */

export class Plugin {
}

export class Setting {
}

export function showMessage(): void {
}

export function openTab(): void {
}

export async function fetchSyncPost(): Promise<{ code: number, msg: string, data: unknown }> {
    return {code: 0, msg: "", data: null};
}

export async function loadData(): Promise<unknown> {
    return undefined;
}

export async function saveData(): Promise<unknown> {
    return undefined;
}
