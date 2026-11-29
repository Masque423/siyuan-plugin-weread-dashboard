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
export function fetchHeatmap(year: number, _signal?: Signal): Promise<Record<string, number>> {
  return call(() => backend.getHeatmap(year))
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

/** 第 4 步的开关：AI 传输层尚未接入，第 6 步置为 true 并改写请求地址 */
const AI_WIRED = false

/**
 * POST `/ai` and stream the answer incrementally.
 *
 * 第 6 步会把请求换成直连用户自配的 OpenAI 兼容接口；下面的流式解析逻辑
 * （chunk 可能切断多字节字符，用 TextDecoder 的 streaming 模式）可以直接复用。
 *
 * @param options - task + optional book/provider/model and an abort signal.
 * @param onChunk - called with the full text so far after each delta.
 * @returns the complete accumulated text when the stream closes.
 */
export async function streamAi(options: AiStreamOptions, onChunk: (text: string) => void): Promise<string> {
  if (!AI_WIRED) {
    throw new ApiError('weread/not-wired', 'AI 模块将在第 6 步接入')
  }
  const body: Record<string, unknown> = { task: options.task }
  if (options.bookId !== undefined) body.bookId = options.bookId
  if (options.provider !== undefined && options.model !== undefined) {
    body.provider = options.provider
    body.model = options.model
  }
  const response = await fetch('/api/weread/ai', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: options.signal,
  })

  // Errors before the first byte are JSON envelopes, not a text stream.
  const contentType = response.headers.get('content-type') ?? ''
  if (!response.ok || contentType.includes('application/json')) {
    let message = `AI 生成失败（HTTP ${response.status}）`
    let code = 'weread/ai-failed'
    try {
      const envelope = (await response.json()) as { ok: boolean; error?: { code: string; message: string } }
      if (!envelope.ok && envelope.error) {
        message = envelope.error.message
        code = envelope.error.code
      }
    } catch {
      // Keep the generic message; the status is already meaningful.
    }
    throw new ApiError(code, message)
  }

  if (response.body === null) {
    throw new ApiError('weread/ai-failed', 'AI 响应没有可读取的流')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      const delta = decoder.decode(value, { stream: true })
      if (delta === '') continue
      text += delta
      onChunk(text)
    }
    // Flush any trailing partial multi-byte sequence.
    const tail = decoder.decode()
    if (tail !== '') {
      text += tail
      onChunk(text)
    }
  } finally {
    reader.releaseLock()
  }
  return text
}
