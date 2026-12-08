/**
 * 业务层：原 `/api/weread/*` 路由表的功能等价实现。
 *
 * 上游每个路由都接收一个 `Request`、返回 `Response`，由 dsh 的连接层负责
 * HTTP 与鉴权。思源插件没有这一层，所以这里把每个路由改成普通 async 函数：
 * 参数直接传，成功返回值，失败抛 {@link WereadError}。前端 `client/api.ts`
 * 负责把错误转成 UI 用的 `ApiError`。
 *
 * 缓存策略、并发上限、快照 id、错误分类全部照抄上游，不做“顺手优化”。
 * 唯一的结构性差异：没有 `request.signal`（内核 forwardProxy 不支持中断），
 * 需要兼容签名的函数保留 `signal` 参数但忽略它。
 *
 * @module dsh-weread/src/lib/api
 */

import type {
    AuthStatus,
    BookDetail,
    BookProgress,
    BookshelfPayload,
    ChapterHighlights,
    JournalCacheState,
    JournalNoteLink,
    JournalPage,
    PopularHighlight,
    PublicReview,
    ReadingStats,
    ReadingStatsMode,
    Review,
    ShelfBook,
    ShelfMode,
} from '../types.js'
import { callAgent, validateKey, WereadError } from './gateway.js'
import { maskKey, onAccountChange, readConfig, saveApiKey as persistApiKey, shelfModeOf, writeConfig } from './settings.js'
import { createCache } from './store/cache.js'
import { createJournalCache, createJournalPluginStorage, journalAccount } from './store/journalCache.js'
import { sha256Hex } from './util/sha256.js'
import {
    fetchAllMineReviews,
    fetchJournalPage,
    journalBooks,
    journalHighlightId,
    parseJournalCursor,
    resolveJournalNoteLink,
} from './weread/journal.js'
import { fetchAllNotebooks } from './weread/paginate.js'
import {
    groupHighlightsByChapter,
    parseBookDetail,
    parseChapters,
    parseHighlights,
    parsePopularHighlights,
    parseProgress,
    parsePublicReviews,
    parseReadingStats,
    parseReviews,
    parseShelfBook,
    parseShelfSync,
} from './weread/parse.js'

/** 插件进程内的 LRU + TTL 缓存（原 store/cache.ts，额外加了按条件作废） */
const cache = createCache()

/** AI 模块需要复用同一份缓存（提示词素材与它拉的高亮/统计是同几个键） */
export const sharedCache = cache

/**
 * 清空进程内缓存。
 *
 * 各 Tab 的缓存都有 TTL（书架 5min / 统计 10min / 热力图 30min / 书详情 1h /
 * 热门划线 24h）。面板的「刷新」只是重挂载组件，组件重挂载后照样命中缓存，
 * 所以不清这一层的话，用户在 TTL 内点刷新看到的是同一份数据。
 */
export function invalidateAll(): void {
    cache.invalidatePrefix('weread:')
}

/**
 * 只作废统计类缓存（阅读时长 10min / 热力图 30min）。
 *
 * 「刷新今日」只需要重拉今天的时长，不该把书架、书墙、书籍详情一起清掉。
 */
export function invalidateStats(): void {
    cache.invalidatePrefix('weread:stats:')
    cache.invalidatePrefix('weread:heatmap:')
}

/** 只作废两个书架列表缓存（书架模式 / 笔记模式各一个）。 */
export function invalidateBookshelf(): void {
    cache.invalidate('weread:shelf')
    cache.invalidate('weread:bookshelf')
}

/**
 * 作废某一本书的全部缓存：元信息 / 章节 / 划线 / 笔记 / 热门划线 / 公开书评 /
 * 进度，以及 AI 提示词素材和笔记原文链接（这两类键里带账号或版本号，只能按后缀匹配）。
 *
 * 书籍详情的「重新加载」必须走这里：只重跑 effect 的话，五个 fetch 全命中 TTL，
 * 按钮在 TTL 内等于摆设。
 */
export function invalidateBook(bookId: string): void {
    if (bookId === '') {
        return
    }
    for (const key of [
        `weread:book:${bookId}`,
        `weread:chapters:${bookId}`,
        `weread:highlights:${bookId}`,
        `weread:reviews:dto:all:${bookId}`,
        `weread:popular:${bookId}`,
        `weread:public:${bookId}`,
        `weread:progress:${bookId}`,
    ]) {
        cache.invalidate(key)
    }
    const suffix = `:${bookId}`
    cache.invalidateWhere((key) =>
        (key.startsWith('weread:ai:') || key.startsWith('weread:journal:links:')) && key.endsWith(suffix))
}

/**
 * 书架数据源变更事件。
 *
 * 书架 Tab 只在挂载时读一次数据源，而它一旦访问过就一直挂着（保活），
 * 所以在设置里切换后必须通知它重读，否则「切换后立即生效」是假的。
 */
export const SHELF_MODE_EVENT = 'weread:shelf-mode-changed'

/**
 * 换 Key 之后：进程内缓存全是上一个账号的数据，必须整体作废。
 *
 * 这既是正确性问题（会把 A 的书架显示成 B 的），也是隐私问题（换账号后
 * 旧账号的书名仍留在面板上）。事件沿用 `weread:credentials-changed`，
 * 面板收到后会重置并重新拉一轮。
 */
onAccountChange(() => {
    cache.clear()
    window.dispatchEvent(new Event('weread:credentials-changed'))
})

/** 每批进度请求的并发上限（与上游一致） */
const PROGRESS_CONCURRENCY = 4

/**
 * 以最多 `limit` 个并发跑完 `items`。
 * 失败由 worker 自己兜住，避免一本书拖垮整批。
 */
async function mapLimit<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
    let cursor = 0
    const runners = Array.from({length: Math.min(limit, items.length)}, async () => {
        for (; ;) {
            const index = cursor
            cursor += 1
            if (index >= items.length) {
                return
            }
            await worker(items[index] as T)
        }
    })
    await Promise.all(runners)
}

/** 账号切换后必须中止旧账号的同步，否则会把两个账号的笔记混在一起 */
function ensureAccount(apiKey: string): Promise<void> {
    return readConfig().then(({apiKey: current}) => {
        if (current !== apiKey) {
            throw new WereadError("weread/account-changed", "账号已更换，请重新同步", 409)
        }
    })
}

/** 用指定账号发起调用：每次调用前后都校验账号没变 */
const accountCall = (apiKey: string) => async (api: string, params: Record<string, unknown>) => {
    await ensureAccount(apiKey)
    return callAgent(api, params)
}

const journalCache = createJournalCache({
    storage: createJournalPluginStorage(),
    assertAccount: (apiKey) => ensureAccount(apiKey),
    fetchBooks: async (apiKey) => journalBooks(await fetchAllNotebooks(undefined, accountCall(apiKey))),
    fetchPage: (books, cursor, apiKey) => fetchJournalPage(books, cursor, accountCall(apiKey)),
})

// ── Auth ──────────────────────────────────────────────────────────────

/**
 * 当前 Key 的授权状态。未配置直接返回 unset；已配置时懒探一次（60s 缓存）。
 */
export async function getAuthStatus(): Promise<AuthStatus> {
    const {apiKey} = await readConfig()
    if (apiKey === '') {
        return {state: 'unset'}
    }
    const verdict = await cache.get('weread:auth:valid', 60_000, () => validateKey())
    const message =
        verdict === 'invalid'
            ? 'API Key 无效或已过期，请在设置中更新'
            : verdict === 'blocked'
                ? 'API Key 有效，但当前网络出口被微信读书风控拦截（403），请改用可访问微信读书的代理'
                : verdict === 'unknown'
                    ? '无法确认 API Key 状态（网络异常），请稍后重试'
                    : undefined
    return {
        state: verdict === 'valid' ? 'valid' : verdict === 'invalid' ? 'invalid' : 'unknown',
        masked: maskKey(apiKey),
        message,
    }
}

/** 保存 Key 并立即校验，返回可展示的状态 */
export async function setApiKey(apiKey: string): Promise<AuthStatus> {
    const next = apiKey.trim()
    cache.invalidatePrefix('weread:')
    const stored = await persistApiKey(next)
    if (next === '') {
        return {state: 'unset'}
    }
    const masked = maskKey(stored.apiKey)
    const verdict = await validateKey()
    if (verdict === 'valid') {
        return {state: 'valid', masked}
    }
    if (verdict === 'blocked') {
        return {state: 'valid', masked, message: 'API Key 已保存且有效，但当前网络出口被微信读书风控拦截（403），请配置可访问微信读书的代理'}
    }
    if (verdict === 'invalid') {
        return {state: 'invalid', masked, message: 'API Key 无效，请检查后重试'}
    }
    return {state: 'unknown', masked, message: '无法确认 API Key 状态（网络异常），已保存，请稍后重试'}
}

// ── Shelf ─────────────────────────────────────────────────────────────

/** 笔记模式：`/user/notebooks` 全量分页后的书架行 */
export async function getShelf(): Promise<ShelfBook[]> {
    const books = await cache.get('weread:shelf', 5 * 60_000, () => fetchAllNotebooks())
    return books.map(parseShelfBook)
}

/** 书架模式：`/shelf/sync` 一次返回全部（含文件夹与有声书） */
export async function getBookshelf(): Promise<BookshelfPayload> {
    return cache.get('weread:bookshelf', 5 * 60_000, async () => parseShelfSync(await callAgent('/shelf/sync', {})))
}

/** 书架数据源（bookshelf / notebooks） */
export async function getSettings(): Promise<{ shelfMode: ShelfMode }> {
    const {shelfMode} = await readConfig()
    return {shelfMode: shelfModeOf(shelfMode)}
}

/**
 * 切换书架数据源。
 * 两个列表缓存都属于刚被改掉的那个模式，必须一起失效。
 */
export async function setShelfMode(mode: ShelfMode): Promise<{ shelfMode: ShelfMode }> {
    if (mode !== 'notebooks' && mode !== 'bookshelf') {
        throw new WereadError('weread/bad-request', 'shelfMode 只能是 notebooks 或 bookshelf', 400)
    }
    const next = await writeConfig({shelfMode: mode})
    cache.invalidate('weread:shelf')
    cache.invalidate('weread:bookshelf')
    // 设置面板走的是这里（不是 client/api 的 saveSettings），事件必须在这一层派发
    window.dispatchEvent(new Event(SHELF_MODE_EVENT))
    return {shelfMode: shelfModeOf(next.shelfMode)}
}

// ── Journal cache ─────────────────────────────────────────────────────

/**
 * 笔记缓存。首次调用触发全量扫描（带进度），24h 内只做增量。
 * @param refresh true 表示用户主动刷新（POST 语义），false 表示读取（GET 语义）
 */
export async function getJournalCache(refresh = false): Promise<JournalCacheState> {
    const {apiKey} = await readConfig()
    if (apiKey === '') {
        throw new WereadError('weread/no-key', '未配置微信读书 API Key', 401)
    }
    return journalCache.get(apiKey, refresh)
}

// ── Journal pages ─────────────────────────────────────────────────────

/**
 * 笔记流分页。`snapshot` 把同一批书籍列表钉在 30 分钟缓存里，
 * 保证翻页过程中上游顺序变化不会导致重复/漏项。
 */
export async function getJournalNotes(cursorRaw: number | null, snapshotRaw?: string): Promise<JournalPage & { snapshot: string }> {
    const cursor = parseJournalCursor(cursorRaw === null ? null : String(cursorRaw))
    if (snapshotRaw !== undefined && !/^[a-f0-9]{32}$/.test(snapshotRaw)) {
        throw new WereadError('weread/bad-request', 'snapshot 参数无效', 400)
    }
    let snapshot = snapshotRaw
    let books: Array<Record<string, unknown>>
    if (snapshot !== undefined) {
        books = await cache.get(`weread:journal:snapshot:${snapshot}`, 30 * 60_000, async () => {
            throw new WereadError('weread/journal-snapshot-expired', '笔记列表快照已过期，请从第一页重新加载', 409)
        })
    } else {
        books = journalBooks(await cache.get('weread:journal:notebooks:raw', 5 * 60_000, () => fetchAllNotebooks()))
        snapshot = sha256Hex(JSON.stringify(books)).slice(0, 32)
        books = await cache.get(`weread:journal:snapshot:${snapshot}`, 30 * 60_000, async () => books)
    }
    const key = `weread:journal:page:${snapshot}:${cursor}`
    const value = await cache.get(key, 5 * 60_000, async () => ({...await fetchJournalPage(books, cursor), snapshot}))
    // 结果不完整仍对本次调用可用，但要立刻失效，好让下次重试失败的那几本
    if (value.failedBooks > 0) {
        cache.invalidate(key)
    }
    return value
}

/** 用书签列表定位一条旧笔记的原文链接（按账号 + 书缓存 24h） */
export async function getJournalNoteLink(bookId: string, noteId: string): Promise<JournalNoteLink> {
    if (bookId === '' || noteId === '') {
        throw new WereadError('weread/bad-request', 'bookId 和 noteId 必须各提供一次', 400)
    }
    journalHighlightId(bookId, noteId)
    const {apiKey} = await readConfig()
    if (apiKey === '') {
        throw new WereadError('weread/no-key', '未配置微信读书 API Key', 401)
    }
    const account = journalAccount(apiKey)
    const raw = await cache.get(`weread:journal:links:${account}:${bookId}`, 24 * 60 * 60_000, async () => {
        await ensureAccount(apiKey)
        const value = await callAgent('/book/bookmarklist', {bookId})
        await ensureAccount(apiKey)
        return value
    })
    await ensureAccount(apiKey)
    return resolveJournalNoteLink(bookId, noteId, raw)
}

// ── Progress ──────────────────────────────────────────────────────────

/**
 * 批量取阅读进度。笔记本列表没有可靠进度，书架渲染后按可见卡片分批请求。
 *
 * 失败的书**不写缓存**：这里的缓存是 5 分钟，一旦把一次失败当成“进度 0”
 * 存进去，用户刷新、重开面板看到的都还是 0，只能等它自然过期。所以让
 * producer 抛出，`cache.get` 不会落盘，本次结果里也省略这个 bookId，
 * 卡片保持原样（书架那边把进度当渐进增强）。
 */
export async function getProgressBatch(bookIds: readonly string[]): Promise<Record<string, BookProgress>> {
    const out: Record<string, BookProgress> = {}
    await mapLimit(bookIds, PROGRESS_CONCURRENCY, async (bookId) => {
        try {
            out[bookId] = await cache.get(`weread:progress:${bookId}`, 5 * 60_000, async () =>
                parseProgress(await callAgent('/book/getprogress', {bookId})))
        } catch {
            // 单本失败不影响整批；下次渲染会重新尝试
        }
    })
    return out
}

// ── Book detail ───────────────────────────────────────────────────────

function requireBookId(bookId: string | undefined): string {
    if (bookId === undefined || bookId === '') {
        throw new WereadError('weread/bad-request', '缺少 bookId 参数', 400)
    }
    return bookId
}

export async function getBook(bookId: string): Promise<BookDetail> {
    const id = requireBookId(bookId)
    return cache.get(`weread:book:${id}`, 60 * 60_000, async () => {
        const [infoRaw, progressRaw] = await Promise.all([
            callAgent('/book/info', {bookId: id}),
            callAgent('/book/getprogress', {bookId: id}).catch(() => ({})),
        ])
        return parseBookDetail(infoRaw, parseProgress(progressRaw))
    })
}

export async function getChapters(bookId: string): Promise<unknown> {
    const id = requireBookId(bookId)
    return cache.get(`weread:chapters:${id}`, 60 * 60_000, async () => parseChapters(await callAgent('/book/chapterinfo', {bookId: id})))
}

// ── Highlights / reviews / popular ────────────────────────────────────

export async function getHighlights(bookId: string): Promise<ChapterHighlights[]> {
    const id = requireBookId(bookId)
    return cache.get(`weread:highlights:${id}`, 10 * 60_000, async () =>
        groupHighlightsByChapter(parseHighlights(await callAgent('/book/bookmarklist', {bookId: id}), id)))
}

export async function getReviews(bookId: string): Promise<Review[]> {
    const id = requireBookId(bookId)
    return cache.get(`weread:reviews:dto:all:${id}`, 10 * 60_000, async () => parseReviews(await fetchAllMineReviews(id)))
}

export async function getPopular(bookId: string): Promise<PopularHighlight[]> {
    const id = requireBookId(bookId)
    return cache.get(`weread:popular:${id}`, 24 * 60 * 60_000, async () =>
        parsePopularHighlights(await callAgent('/book/bestbookmarks', {bookId: id, chapterUid: 0}), id))
}

export async function getPublicReviews(bookId: string): Promise<PublicReview[]> {
    const id = requireBookId(bookId)
    return cache.get(`weread:public:${id}`, 60 * 60_000, async () =>
        parsePublicReviews(await callAgent('/review/list', {bookId: id, reviewListType: 0, count: 30})))
}

// ── Stats ─────────────────────────────────────────────────────────────

const STATS_MODES = ['weekly', 'monthly', 'annually', 'overall'] as const

export async function getStats(modeRaw: string, baseTime?: number): Promise<ReadingStats> {
    const mode: ReadingStatsMode = STATS_MODES.includes(modeRaw as ReadingStatsMode) ? modeRaw as ReadingStatsMode : 'overall'
    return cache.get(`weread:stats:${mode}:${baseTime ?? ''}`, 10 * 60_000, async () => {
        const params: Record<string, unknown> = {mode}
        if (baseTime !== undefined) {
            params.baseTime = baseTime
        }
        return parseReadingStats(await callAgent('/readdata/detail', params), mode)
    })
}

/**
 * 热力图结果。
 *
 * `failedMonths` 是拉取失败的月份（`YYYY-MM`）。整年全失败时本函数直接抛错，
 * 不会返回一份空表——否则 UI 会把「网络抖动」显示成「全年 0 阅读」，用户无从分辨。
 */
export interface HeatmapResult {
    /** `YYYY-MM-DD` → 阅读秒数，只含成功取回的月份 */
    readonly days: Record<string, number>
    /** 拉取失败的月份，按时间升序 */
    readonly failedMonths: readonly string[]
    /** 本次请求的月份总数 */
    readonly months: number
}

/**
 * 阅读热力图：`/readdata/detail?mode=monthly&baseTime=…` 只返回一个月，
 * 所以按年逐月回走并合并成 `YYYY-MM-DD → 秒`。传 year 取该自然年 12 个月，
 * 否则取最近 months 个月。
 */
export async function getHeatmap(year?: number, monthsRaw = 12): Promise<HeatmapResult> {
    const months = Number.isFinite(monthsRaw) ? Math.min(24, Math.max(1, monthsRaw)) : 12
    const cacheKey = year !== undefined ? `weread:heatmap:y${year}` : `weread:heatmap:m${months}`
    const value = await cache.get(cacheKey, 30 * 60_000, async (): Promise<HeatmapResult> => {
        let targets: Date[]
        if (year !== undefined && Number.isFinite(year)) {
            targets = Array.from({length: 12}, (_, m) => new Date(year, m, 1))
        } else {
            const now = new Date()
            const anchor = new Date(now.getFullYear(), now.getMonth(), 1)
            targets = Array.from({length: months}, (_, i) => new Date(anchor.getFullYear(), anchor.getMonth() - i, 1))
        }
        const days: Record<string, number> = {}
        const failed: string[] = []
        await mapLimit(targets, 3, async (monthStart) => {
            const baseTime = Math.floor(monthStart.getTime() / 1000)
            let raw: unknown = {}
            try {
                raw = await callAgent('/readdata/detail', {mode: 'monthly', baseTime})
            } catch {
                // 单月失败不拖垮整年，但必须记账：静默吞掉会让 UI 得出「0 天」的结论
                failed.push(`${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}`)
                return
            }
            const readTimes = ((raw as Record<string, unknown>).readTimes ?? {}) as Record<string, unknown>
            for (const [ts, sec] of Object.entries(readTimes)) {
                const seconds = Number(sec)
                if (!Number.isFinite(seconds) || seconds <= 0) {
                    continue
                }
                const d = new Date(Number(ts) * 1000)
                if (Number.isNaN(d.getTime())) {
                    continue
                }
                // 只保留目标年份内的日期，避免月份跨年时串到隔壁
                if (year !== undefined && Number.isFinite(year) && d.getFullYear() !== year) {
                    continue
                }
                const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                days[key] = (days[key] ?? 0) + seconds
            }
        })
        if (failed.length >= targets.length) {
            throw new WereadError('weread/heatmap-failed', '热力图数据获取失败（网络或接口异常），请稍后重试', 502)
        }
        return {days, failedMonths: failed.sort(), months: targets.length}
    })
    // 残缺结果不留在缓存里，否则用户点重试也要等 30 分钟 TTL
    if (value.failedMonths.length > 0) {
        cache.invalidate(cacheKey)
    }
    return value
}
