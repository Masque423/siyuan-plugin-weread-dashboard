import {useEffect, useState} from "react";
import {callAgent, probeForwardProxy, WereadError} from "./lib/gateway";
import {getAuthState, saveApiKey} from "./lib/settings";

type Phase = "idle" | "running" | "ok" | "fail";

interface ShelfSyncPayload {
    books?: unknown[];
    archive?: unknown[];
}

/** 从 /shelf/sync 的返回里抽出可读的概览 */
function summarize(json: unknown): {lines: [string, string][]; sample: string[]} {
    const payload = (json ?? {}) as ShelfSyncPayload;
    const books = Array.isArray(payload.books) ? payload.books : [];
    const archive = Array.isArray(payload.archive) ? payload.archive : [];
    const titles = books.slice(0, 3).map((item) => {
        const book = item as {title?: unknown};
        return typeof book.title === "string" ? book.title : "(无标题)";
    });
    return {
        lines: [
            ["书架书籍", `${books.length} 本`],
            ["归档", `${archive.length} 本`],
        ],
        sample: titles,
    };
}

/** 按错误码给出下一步提示，而不是把原始报错甩给用户 */
function hintOf(error: WereadError): string {
    switch (error.code) {
        case "weread/no-key":
            return "先在下面填入微信读书 App「我 → 设置 → 微信读书 Skill」里的 Key。";
        case "weread/unauthorized":
            return "Key 可能填错、已过期或被重置。重新去微信读书 App 生成一个再试。";
        case "weread/blocked":
            return "Key 本身没被拒，是当前网络的出口 IP 被微信读书风控。换网络（比如手机热点）或给思源配代理再试。";
        case "weread/timeout":
            return "请求超过 30 秒。网络慢或书架很大，稍后重试；若长期如此，需要改为分批请求。";
        case "weread/parse":
            return "返回的不是 JSON，通常是网关被劫持或代理返回了 HTML，检查网络代理。";
        case "siyuan/forward":
            return "请求卡在思源内核这一层，先确认思源能正常访问外网（设置 → 关于里能检查更新）。";
        default:
            return error.code.startsWith("weread/") ? "微信读书返回了业务错误，可稍后重试。" : "未知错误。";
    }
}

export function ConnectionCard() {
    const [phase, setPhase] = useState<Phase>("idle");
    const [savedMask, setSavedMask] = useState("");
    const [input, setInput] = useState("");
    const [rows, setRows] = useState<[string, string][]>([]);
    const [sample, setSample] = useState<string[]>([]);
    const [raw, setRaw] = useState("");
    const [failure, setFailure] = useState<{message: string; hint: string} | null>(null);
    const [probe, setProbe] = useState<string>("");

    useEffect(() => {
        void getAuthState().then(({masked}) => setSavedMask(masked));
    }, []);

    const runTest = async () => {
        setPhase("running");
        setFailure(null);
        setRows([]);
        setSample([]);
        setRaw("");
        const started = Date.now();
        try {
            if (input.trim() !== "") {
                await saveApiKey(input);
                const {masked} = await getAuthState();
                setSavedMask(masked);
                setInput("");
            }
            const {json, meta} = await callAgent<ShelfSyncPayload>("/shelf/sync");
            const summary = summarize(json);
            setRows([
                ["接口", "/shelf/sync"],
                ["HTTP", String(meta.httpStatus)],
                ["耗时", `${meta.elapsedMs ?? Date.now() - started} ms`],
                ["响应体", `${(meta.bodyBytes / 1024).toFixed(1)} KB`],
                ...summary.lines,
            ]);
            setSample(summary.sample);
            setRaw(JSON.stringify(json).slice(0, 1200));
            setPhase("ok");
        } catch (error) {
            const wereadError = error instanceof WereadError
                ? error
                : new WereadError("unknown", String(error), 502);
            setFailure({message: wereadError.message, hint: hintOf(wereadError)});
            setRows([["错误码", wereadError.code]]);
            setPhase("fail");
        }
    };

    const runProbe = async () => {
        setProbe("探测中（约 8 秒）…");
        try {
            const result = await probeForwardProxy();
            setProbe(`成功：HTTP ${result.status}，内核耗时 ${result.elapsedMs} ms，说明 timeout=30000 生效。`);
        } catch (error) {
            setProbe(`失败：${error instanceof Error ? error.message : String(error)}`);
        }
    };

    const busy = phase === "running";

    return (
        <section className="weread-card weread-card--wide weread-conn">
            <h2 className="weread-card__title">
                第 2 步 · 连接测试
                <span className={`weread-badge weread-badge--${phase}`}>
                    {phase === "idle" ? "未测试" : phase === "running" ? "请求中" : phase === "ok" ? "已连通" : "失败"}
                </span>
            </h2>
            <p className="weread-card__desc">
                Key 存在思源的插件存储里（<code>settings</code>），只在插件内向内核代发时使用。
                {savedMask ? <> 当前已保存：<code>{savedMask}</code></> : " 当前未配置 Key。"}
            </p>

            <div className="weread-form">
                <input
                    className="b3-text-field weread-form__input"
                    type="password"
                    placeholder={savedMask ? "粘贴新 Key 可覆盖，留空则用已保存的" : "粘贴 wrk- 开头的 API Key"}
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    disabled={busy}
                />
                <button
                    type="button"
                    className="b3-button b3-button--outline weread-form__button"
                    onClick={() => void runTest()}
                    disabled={busy}
                >
                    {busy ? "请求中…" : savedMask && input.trim() === "" ? "用已保存的 Key 测试" : "保存并测试"}
                </button>
                <button
                    type="button"
                    className="b3-button b3-button--text weread-form__button"
                    onClick={() => void runProbe()}
                    disabled={busy}
                >
                    自检 30s 超时
                </button>
            </div>

            {rows.length > 0 && (
                <dl className="weread-kv">
                    {rows.map(([key, value]) => (
                        <div key={key} className="weread-kv__row">
                            <dt>{key}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
            )}

            {sample.length > 0 && (
                <p className="weread-card__desc">书架示例：{sample.join(" · ")}</p>
            )}

            {failure && (
                <div className="weread-alert">
                    <strong>{failure.message}</strong>
                    <span>{failure.hint}</span>
                </div>
            )}

            {probe && <p className="weread-card__desc">{probe}</p>}

            {raw && (
                <details className="weread-raw">
                    <summary>查看返回原文（前 1200 字符）</summary>
                    <pre>{raw}</pre>
                </details>
            )}
        </section>
    );
}
