/**
 * 前端数据层。
 *
 * 上游这里是通过 `fetch('/api/weread/*')` 打宿主的 HTTP 路由；思源插件没有
 * 路由层，所以本文件改为直接调用 `lib/api.ts` 里的函数。对外导出的名字与
 * 签名保持与上游一致，UI 组件不需要任何改动。
 *
 * 错误统一成 {@link ApiError}：`WereadError`（网关/业务错误）原样带出 code，
 * 其他异常归为 `weread/internal`——各 Tab 靠 code 决定展示哪句提示。
 *
 * @module dsh-weread/src/client/api
 */

import * as backend from '../lib/api.js'
import {runAiTask} from '../lib/ai/index.js'
import { WereadError } from '../lib/gateway.js'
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
  WereadSettings,
} from '../types.js'

/** A failure surfaced from an envelope, carrying the host's own code. */
export class ApiError extends Error {
  /** Host error code, e.g. `weread/bad-key`. */
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

/** 把业务异常翻译成 UI 认识的错误；未知异常也要带一个可判断的 code */
async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof WereadError) {
      throw new ApiError(error.code, error.message)
    }
    throw new ApiError('weread/internal', error instanceof Error ? error.message : String(error))
  }
}

/**
 * 中断信号。
 *
 * 内核 forwardProxy 不支持请求中断，所以这里忽略 signal —— 保留参数是为了
 * 不修改调用方（各 Tab 传了 signal，但取消只会让结果被丢弃）。
 */
type Signal = AbortSignal | undefined

/** GET `/auth/status`. */
export function fetchAuthStatus(_signal?: Signal): Promise<AuthStatus> {
  return call(() => backend.getAuthStatus())
}

/** POST `/auth/key`; an empty key clears the stored credential. */
export async function saveApiKey(apiKey: string): Promise<AuthStatus> {
  const status = await call(() => backend.setApiKey(apiKey))
  window.dispatchEvent(new Event('weread:credentials-changed'))
  return status
}

/** GET `/shelf`. */
export function fetchShelf(_signal?: Signal): Promise<ShelfBook[]> {
  return call(() => backend.getShelf())
}

/** GET `/bookshelf` — the book-shelf source, folders and albums included. */
export function fetchBookshelf(_signal?: Signal): Promise<BookshelfPayload> {
  return call(() => backend.getBookshelf())
}

/** GET `/settings`. */
export function fetchSettings(_signal?: Signal): Promise<WereadSettings> {
  return call(() => backend.getSettings())
}

/**
 * 书架数据源变更事件名。
 *
 * 书架 Tab 访问过就一直挂着（保活），只在挂载时读一次设置；设置里切换数据源后
 * 靠这个事件让它重读，否则要等用户手动点刷新。
 */
export const SHELF_MODE_CHANGED = backend.SHELF_MODE_EVENT

/** POST `/settings`; returns the settings the host stored. */
export function saveSettings(patch: { shelfMode: ShelfMode }): Promise<WereadSettings> {
  return call(() => backend.setShelfMode(patch.shelfMode))
}

/**
 * GET `/progress-batch` for the given book ids.
 * @returns a map of bookId → progress, missing ids omitted.
 */
export function fetchProgressBatch(bookIds: readonly string[], _signal?: Signal): Promise<Record<string, BookProgress>> {
  if (bookIds.length === 0) return Promise.resolve({})
  return call(() => backend.getProgressBatch(bookIds))
}

/** GET `/book?bookId=`. */
export function fetchBook(bookId: string, _signal?: Signal): Promise<BookDetail> {
  return call(() => backend.getBook(bookId))
}

/** GET `/chapters?bookId=`. */
export function fetchChapters(bookId: string, _signal?: Signal): Promise<unknown> {
  return call(() => backend.getChapters(bookId))
}

/** GET `/highlights?bookId=`. */
export function fetchHighlights(bookId: string, _signal?: Signal): Promise<ChapterHighlights[]> {
  return call(() => backend.getHighlights(bookId))
}

/** GET `/reviews?bookId=`. */
export function fetchReviews(bookId: string, _signal?: Signal): Promise<Review[]> {
  return call(() => backend.getReviews(bookId))
}

/** GET `/popular?bookId=`. */
export function fetchPopular(bookId: string, _signal?: Signal): Promise<PopularHighlight[]> {
  return call(() => backend.getPopular(bookId))
}

/** GET `/public-reviews?bookId=`. */
export function fetchPublicReviews(bookId: string, _signal?: Signal): Promise<PublicReview[]> {
  return call(() => backend.getPublicReviews(bookId))
}

/** GET `/stats?mode=&baseTime=`. */
export function fetchStats(mode: ReadingStatsMode, _signal?: Signal, baseTime?: number): Promise<ReadingStats> {
  return call(() => backend.getStats(mode, baseTime))
}

/** GET `/journal-notes?cursor=&snapshot=`. */
export function fetchJournalPage(cursor: number, _signal?: Signal, snapshot?: string): Promise<JournalPage> {
  return call(() => backend.getJournalNotes(cursor, snapshot))
}

/** GET `/journal-note-link?bookId=&noteId=`. */
export function fetchJournalNoteLink(bookId: string, noteId: string, _signal?: Signal): Promise<JournalNoteLink> {
  return call(() => backend.getJournalNoteLink(bookId, noteId))
}

/** Read cached notes; the host starts at most one automatic sync per day. */
export function fetchJournalCache(_signal?: Signal): Promise<JournalCacheState> {
  return call(() => backend.getJournalCache(false))
}

/** Explicit synchronization keeps the previous cache visible. */
export function refreshJournalCache(_signal?: Signal): Promise<JournalCacheState> {
  return call(() => backend.getJournalCache(true))
}

/** GET `/heatmap?year=`. */
export function fetchHeatmap(year: number, _signal?: Signal): Promise<backend.HeatmapResult> {
  return call(() => backend.getHeatmap(year))
}

/**
 * 局部刷新用的缓存作废。
 *
 * 组件重挂载 / 重跑 effect 都绕不过 TTL，所以「刷新今日」「重新加载」这类按钮
 * 必须先作废对应键，否则在 TTL 内点了等于没点。
 */
export function invalidateStats(): void {
  backend.invalidateStats()
}

/** 只作废书架列表缓存（两个数据源各一个键）。 */
export function invalidateBookshelf(): void {
  backend.invalidateBookshelf()
}

/** 作废某一本书的全部缓存：详情页「重新加载」用。 */
export function invalidateBook(bookId: string): void {
  backend.invalidateBook(bookId)
}

/** AI task names the streaming route accepts. */
export type AiTask = 'summary' | 'highlights-themes' | 'shelf-profile'

/** Options common to every AI stream request. */
export interface AiStreamOptions {
  readonly task: AiTask
  readonly bookId?: string
  readonly provider?: string
  readonly model?: string
  readonly signal?: AbortSignal
}

/**
 * The marker the host appends when a stream fails after it has started sending
 * bytes. Callers detect it to distinguish a truncated answer from a complete one.
 */
export const AI_INTERRUPT_MARKER = '[生成中断'

/** 回放参数：总时长控制在 1.6s 左右，长文按比例加快，短回答也不会一串蹦出来 */
const REPLAY_TOTAL_MS = 1600;
const REPLAY_TICK_MS = 24;

/**
 * 跑一个 AI 任务并把结果显示出来。
 *
 * ── 移植说明 ──
 * 上游是真流式（宿主把 token 直接转发成 text/plain 分块）。插件里只能走内核
 * forwardProxy，它不支持流式，所以先拿整段文本，再按字符匀速回放给 onChunk，
 * 让面板的“逐字出现”效果与上游一致。代价是首个字要等整段生成完。
 *
 * 中途 abort 只会停止回放（请求本身无法中断），返回已显示的部分。
 *
 * @param options - task + 可选 bookId，以及 abort signal
 * @param onChunk - 每次推进时收到“到目前为止的全文”
 * @returns 最终显示的文本
 */
export async function streamAi(options: AiStreamOptions, onChunk: (text: string) => void): Promise<string> {
  const text = await call(() => runAiTask(options.task, options.bookId));
  if (text === '') {
    throw new ApiError('weread/ai-empty', 'AI 没有返回内容，换个模型或稍后重试');
  }

  const step = Math.max(1, Math.ceil(text.length / Math.max(1, Math.floor(REPLAY_TOTAL_MS / REPLAY_TICK_MS))));
  let shown = 0;
  onChunk('');
  while (shown < text.length) {
    if (options.signal?.aborted === true) break;
    shown = Math.min(text.length, shown + step);
    onChunk(text.slice(0, shown));
    await new Promise((resolve) => setTimeout(resolve, REPLAY_TICK_MS));
  }
  return text.slice(0, shown);
}
