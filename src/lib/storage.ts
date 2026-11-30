/**
 * 插件存储适配器。
 *
 * 思源的 `loadData` / `saveData` 是 Plugin 实例方法（名字绑定到插件目录），
 * 不能直接 import 使用。这里由 index.tsx 在 onload 时把实例注入进来，
 * 其余模块只依赖这层薄封装，便于单测和后续换存储。
 */

interface StorageAdapter {
    loadData(name: string): Promise<unknown>;
    saveData(name: string, content: unknown): Promise<unknown>;
}

let adapter: StorageAdapter | null = null;

/** 绑定插件实例（onload 时调用一次） */
export function bindStorage(target: StorageAdapter): void {
    adapter = target;
}

/** 读取存储；不存在或解析失败时返回 null */
export async function readStorage<T>(name: string): Promise<T | null> {
    if (!adapter) {
        return null;
    }
    try {
        const data = await adapter.loadData(name);
        return (data === undefined || data === null ? null : data) as T | null;
    } catch {
        return null;
    }
}

/**
 * 严格读取：内核报错向上抛。
 *
 * `readStorage` 把“文件不存在”和“读取失败”都压成 null，对缓存来说这两种
 * 情况必须分开——不存在可以记住，读失败记住就会把用户配置当成默认值。
 */
export async function readStorageStrict<T>(name: string): Promise<T | null> {
    if (!adapter) {
        throw new Error("插件存储尚未就绪");
    }
    const data = await adapter.loadData(name);
    return (data === undefined || data === null ? null : data) as T | null;
}

/** 写入存储；存储未就绪时抛错，避免静默丢数据 */
export async function writeStorage(name: string, content: unknown): Promise<void> {
    if (!adapter) {
        throw new Error("插件存储尚未就绪");
    }
    await adapter.saveData(name, content);
}
