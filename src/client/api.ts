/**
 * Typed fetch helpers over the host's `/api/weread/*` routes.
 *
 * Every route answers with the `Envelope<T>` shape, so a single `getJson` unwraps
 * success and turns a failure envelope into a thrown {@link ApiError}. AI routes
 * stream plain text instead, so they get a separate reader-based helper.
 * @module dsh-weread/client/api
 */

import {
  DEFAULT_SHELF_MODE,
  getAuthState,
  maskKey,
  readConfig,
  saveApiKey as persistApiKey,
  shelfModeOf,
  writeConfig,
} from '../lib/settings.js'
import type {
  AuthStatus,
  BookDetail,
  BookProgress,
  BookshelfPayload,
  ChapterHighlights,
  Envelope,
  JournalPage,
  JournalCacheState,
  JournalNoteLink,
  PopularHighlight,
  PublicReview,
  ReadingStats,
  ReadingStatsMode,
  Review,
  ShelfBook,
  ShelfMode,
  WereadSettings,
} from '../types.js'

/** Base path every JSON route shares. */
const BASE = '/api/weread'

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

/**
 * GET one JSON route and unwrap its envelope.
 *
 * ── 移植说明（第 3 步）──
 * 上游这里走 `fetch('/api/weread/*')`，请求由 dsh 宿主端的路由处理。
 * 思源版没有 HTTP 路由层，数据改为在插件内直接调用 `lib/` 下的网关函数，
 * 因此本文件的传输层会在第 4 步重写。在此之前所有 JSON 路由统一抛
 * `weread/not-wired`，让各 Tab 走各自的错误/空状态，而不是静默返回假数据。
 *
 * @param path - path below {@link BASE}, with any query string already encoded.
 * @param signal - optional abort signal for cancellation.
 * @returns the success value; throws {@link ApiError} on a failure envelope.
 */
async function getJson<T>(path: string, _signal?: AbortSignal): Promise<T> {
  throw new ApiError('weread/not-wired', `数据层尚未接入（${path}），第 4 步实现`)
}

/** GET `/auth/status`. 本节已接真实存储，发请求前就能判断有没有 Key。 */
export async function fetchAuthStatus(_signal?: AbortSignal): Promise<AuthStatus> {
  const {state, masked} = await getAuthState()
  return state === 'unset' ? {state} : {state, masked}
}

/** POST `/auth/key`; an empty key clears the stored credential. */
export async function saveApiKey(apiKey: string): Promise<AuthStatus> {
  const config = await persistApiKey(apiKey)
  window.dispatchEvent(new Event('weread:credentials-changed'))
  return config.apiKey === '' ? {state: 'unset'} : {state: 'unknown', masked: maskKey(config.apiKey)}
}

/** GET `/shelf`. */
export function fetchShelf(signal?: AbortSignal): Promise<ShelfBook[]> {
  return getJson<ShelfBook[]>('/shelf', signal)
}

/** GET `/bookshelf` — the book-shelf source, folders and albums included. */
export function fetchBookshelf(signal?: AbortSignal): Promise<BookshelfPayload> {
  return getJson<BookshelfPayload>('/bookshelf', signal)
}

/** GET `/settings`. 已接真实存储（shelfMode 存在 saveData('settings') 里）。 */
export async function fetchSettings(_signal?: AbortSignal): Promise<WereadSettings> {
  const {shelfMode} = await readConfig()
  return {shelfMode: shelfMode ?? DEFAULT_SHELF_MODE}
}

/** POST `/settings`; returns the settings the host stored. */
export async function saveSettings(patch: { shelfMode: ShelfMode }): Promise<WereadSettings> {
  const next = await writeConfig({shelfMode: shelfModeOf(patch.shelfMode)})
  return {shelfMode: shelfModeOf(next.shelfMode)}
}

/**
 * GET `/progress-batch` for the given book ids.
 * @returns a map of bookId → progress, missing ids omitted.
 */
export function fetchProgressBatch(
  bookIds: readonly string[],
  signal?: AbortSignal,
): Promise<Record<string, BookProgress>> {
  if (bookIds.length === 0) return Promise.resolve({})
  const list = bookIds.map((id) => encodeURIComponent(id)).join(',')
  return getJson<Record<string, BookProgress>>(`/progress-batch?bookIds=${list}`, signal)
}

/** GET `/book`. */
export function fetchBook(bookId: string, signal?: AbortSignal): Promise<BookDetail> {
  return getJson<BookDetail>(`/book?bookId=${encodeURIComponent(bookId)}`, signal)
}

/** GET `/highlights`, grouped by chapter. */
export function fetchHighlights(bookId: string, signal?: AbortSignal): Promise<ChapterHighlights[]> {
  return getJson<ChapterHighlights[]>(`/highlights?bookId=${encodeURIComponent(bookId)}`, signal)
}

/** GET `/reviews` (the user's own notes). */
export function fetchReviews(bookId: string, signal?: AbortSignal): Promise<Review[]> {
  return getJson<Review[]>(`/reviews?bookId=${encodeURIComponent(bookId)}`, signal)
}

/** GET `/popular` (community highlights). */
export function fetchPopular(bookId: string, signal?: AbortSignal): Promise<PopularHighlight[]> {
  return getJson<PopularHighlight[]>(`/popular?bookId=${encodeURIComponent(bookId)}`, signal)
}

/** GET `/public-reviews`. */
export function fetchPublicReviews(bookId: string, signal?: AbortSignal): Promise<PublicReview[]> {
  return getJson<PublicReview[]>(`/public-reviews?bookId=${encodeURIComponent(bookId)}`, signal)
}

/** GET `/stats`; baseTime is epoch seconds and leaves the signal argument intact. */
export function fetchStats(mode: ReadingStatsMode, signal?: AbortSignal, baseTime?: number): Promise<ReadingStats> {
  const query = baseTime === undefined ? '' : `&baseTime=${encodeURIComponent(String(baseTime))}`
  return getJson<ReadingStats>(`/stats?mode=${encodeURIComponent(mode)}${query}`, signal)
}

/** GET one page from a stable notebook snapshot; the first request omits it. */
export function fetchJournalPage(cursor: number, signal?: AbortSignal, snapshot?: string): Promise<JournalPage> {
  const query = snapshot === undefined ? '' : `&snapshot=${encodeURIComponent(snapshot)}`
  return getJson<JournalPage>(`/journal-notes?cursor=${encodeURIComponent(String(cursor))}${query}`, signal)
}

/** Resolve a legacy cached highlight's original location only when clicked. */
export function fetchJournalNoteLink(bookId: string, noteId: string, signal?: AbortSignal): Promise<JournalNoteLink> {
  return getJson<JournalNoteLink>(`/journal-note-link?bookId=${encodeURIComponent(bookId)}&noteId=${encodeURIComponent(noteId)}`, signal)
}

/** Read cached notes; the host starts at most one automatic sync per day. */
export function fetchJournalCache(signal?: AbortSignal): Promise<JournalCacheState> {
  return getJson<JournalCacheState>('/journal-cache', signal)
}

/** Explicit synchronization keeps the previous cache visible. */
export async function refreshJournalCache(_signal?: AbortSignal): Promise<JournalCacheState> {
  throw new ApiError('weread/not-wired', '笔记缓存同步尚未接入，第 4 步实现')
}

/** GET `/heatmap` — a `YYYY-MM-DD → seconds` map for the last `months` months. */
export function fetchHeatmap(year: number, signal?: AbortSignal): Promise<Record<string, number>> {
  return getJson<Record<string, number>>(`/heatmap?year=${encodeURIComponent(String(year))}`, signal)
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

/** 第 3 步的开关：AI 传输层尚未接入，第 6 步置为 true 并改写请求地址 */
const AI_WIRED = false

/**
 * POST `/ai` and stream the answer incrementally.
 *
 * The response is `text/plain`; each chunk may split a multi-byte character, so
 * decoding uses a `TextDecoder` in streaming mode. `onChunk` receives the growing
 * accumulated text after every non-empty delta, which drives the typing effect.
 *
 * A pre-stream failure comes back as a JSON envelope (non-OK status), reported here
 * as {@link ApiError}; a mid-stream failure arrives inside the text and is the
 * caller's to detect via {@link AI_INTERRUPT_MARKER}.
 *
 * @param options - task + optional book/provider/model and an abort signal.
 * @param onChunk - called with the full text so far after each delta.
 * @returns the complete accumulated text when the stream closes.
 */
export async function streamAi(options: AiStreamOptions, onChunk: (text: string) => void): Promise<string> {
  // 第 3 步：AI 仍指向宿主的 `/api/weread/ai`，该路由在本插件里不存在。
  // 第 6 步会把请求换成直连用户自配的 OpenAI 兼容接口，下面的流式解析逻辑可复用。
  if (!AI_WIRED) {
    throw new ApiError('weread/not-wired', 'AI 模块将在第 6 步接入')
  }
  const body: Record<string, unknown> = { task: options.task }
  if (options.bookId !== undefined) body.bookId = options.bookId
  if (options.provider !== undefined && options.model !== undefined) {
    body.provider = options.provider
    body.model = options.model
  }
  const response = await fetch(`${BASE}/ai`, {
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
      const envelope = (await response.json()) as Envelope<unknown>
      if (!envelope.ok) {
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
