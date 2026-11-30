/**
 * The streaming AI answer panel.
 *
 * Shared by the book detail (`summary` / `highlights-themes`) and the stats tab
 * (`shelf-profile`). It owns only its own stream state: request, accumulate,
 * abort on plugin unload, and distinguish a complete answer from a truncated one.
 *
 * 流的状态放在模块级、按 `task + bookId` 分键，而不是组件内：书籍详情的 Tab
 * 切走就会卸载组件，上游的实现里卸载即 abort，一次要等几十秒的生成白跑。
 * 现在切走只是取消订阅，生成继续跑，切回来直接看到（可能已经完成的）结果。
 * 账号换了才整体作废，见 {@link onAccountChange} 的挂接。
 * @module dsh-weread/client/aiPanel
 */

import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { ApiError, AI_INTERRUPT_MARKER, streamAi, type AiTask } from './api.js'
import { onAccountChange } from '../lib/settings.js'

export interface AiPanelProps {
  /** Which task to run. */
  readonly task: AiTask
  /** Book id, required by every task except `shelf-profile`. */
  readonly bookId?: string
  /** Button label. */
  readonly buttonLabel: string
  /** Optional helper line under the button. */
  readonly hint?: string
  /** Optional provider/model override forwarded to the host. */
  readonly provider?: string
  readonly model?: string
}

/** A minimal, safe markdown-ish renderer: headings, bullets, bold, paragraphs. */
function renderRichText(text: string): ReactNode {
  if (text === '') return null
  const lines = text.split('\n')
  const blocks: ReactNode[] = []
  let bulletBuffer: string[] = []

  const flushBullets = (): void => {
    if (bulletBuffer.length === 0) return
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="weread-ai-list">
        {bulletBuffer.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </ul>,
    )
    bulletBuffer = []
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    if (line.trim() === '') {
      flushBullets()
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading !== null) {
      flushBullets()
      const level = Math.min(4, (heading[1] ?? '#').length)
      blocks.push(
        <div key={`h-${blocks.length}`} className={`weread-ai-heading weread-ai-h${level}`}>
          {renderInline(heading[2] ?? '')}
        </div>,
      )
      continue
    }
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
    if (bullet !== null) {
      bulletBuffer.push(bullet[1] ?? '')
      continue
    }
    flushBullets()
    blocks.push(
      <p key={`p-${blocks.length}`} className="weread-ai-p">
        {renderInline(line)}
      </p>,
    )
  }
  flushBullets()
  return blocks
}

/** Render `**bold**` spans within one line. */
function renderInline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, i) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(part)
    return bold !== null ? <strong key={i}>{bold[1]}</strong> : <span key={i}>{part}</span>
  })
}

/** Detect the host's mid-stream failure marker. */
function isInterrupted(text: string): boolean {
  return text.includes(AI_INTERRUPT_MARKER)
}

/** 一个面板的流状态；每次变化整体换对象，`useSyncExternalStore` 靠引用比较 */
interface StreamState {
  readonly text: string
  readonly running: boolean
  readonly done: boolean
  readonly error: string | null
  readonly controller: AbortController | null
}

const EMPTY_STATE: StreamState = { text: '', running: false, done: false, error: null, controller: null }

/** 同时保留多少个面板的结果：够覆盖「几本书 + 统计页」，超出按最旧的淘汰 */
const MAX_STREAMS = 8

const streams = new Map<string, StreamState>()
const listeners = new Map<string, Set<() => void>>()

/** 面板身份：同一本书的同一个任务才共享结果 */
function streamKey(task: AiTask, bookId: string | undefined): string {
  return `${task}:${bookId ?? ''}`
}

function stateOf(key: string): StreamState {
  return streams.get(key) ?? EMPTY_STATE
}

function emit(key: string): void {
  const set = listeners.get(key)
  if (set === undefined) return
  for (const listener of set) listener()
}

/**
 * 写入新状态。
 *
 * 只写内存里的这一个对象再广播——组件卸载不影响生成，正是靠这一点。
 */
function patch(key: string, next: Partial<StreamState>): void {
  const merged: StreamState = { ...stateOf(key), ...next }
  if (streams.has(key)) {
    streams.delete(key)
  }
  streams.set(key, merged)
  // 超限时淘汰最久未更新的**已结束**面板：正在生成的（包括别处的）一律不动，
  // 否则会把用户还在等的结果掐掉。被淘汰的键要广播一次，让挂着的组件回到空态。
  while (streams.size > MAX_STREAMS) {
    let victimKey: string | undefined
    for (const [candidateKey, candidate] of streams) {
      if (candidateKey === key || candidate.running) continue
      victimKey = candidateKey
      break
    }
    if (victimKey === undefined) break
    streams.delete(victimKey)
    emit(victimKey)
  }
  emit(key)
}

function subscribe(key: string, listener: () => void): () => void {
  const set = listeners.get(key) ?? new Set<() => void>()
  set.add(listener)
  listeners.set(key, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(key)
  }
}

/** 起一次生成；同一面板重复点击会先废掉上一次，只保留最新的结果 */
function startStream(key: string, options: { task: AiTask; bookId?: string; provider?: string; model?: string }): void {
  stateOf(key).controller?.abort()
  const controller = new AbortController()
  patch(key, { text: '', running: true, done: false, error: null, controller })
  void streamAi(
    { task: options.task, bookId: options.bookId, provider: options.provider, model: options.model, signal: controller.signal },
    (partial) => {
      // 被新一轮顶掉后，旧流的回放不能再写回来
      if (stateOf(key).controller === controller) patch(key, { text: partial })
    },
  )
    .then((finalText) => {
      if (stateOf(key).controller !== controller) return
      patch(key, { text: finalText, running: false, done: true, controller: null })
    })
    .catch((caught: unknown) => {
      if (stateOf(key).controller !== controller) return
      const message = caught instanceof ApiError ? caught.message : String(caught)
      patch(key, { running: false, error: message, controller: null })
    })
}

/**
 * 丢弃全部面板状态。
 *
 * 两条路径会走到这里：换 Key（上一个账号的生成结果与正文都不能留给下一个账号），
 * 以及插件卸载（撤掉还在回放的定时器）。
 */
export function disposeAiStreams(): void {
  const keys = [...streams.keys()]
  for (const state of streams.values()) {
    state.controller?.abort()
  }
  streams.clear()
  // 订阅关系保留：还挂着的组件收到通知后会回到空态
  for (const key of keys) emit(key)
}

onAccountChange(disposeAiStreams)

/**
 * Render a button that streams one AI answer into a scrollable card.
 *
 * While streaming, the accumulated text is shown live (a typing effect falls out
 * of chunk-by-chunk updates). Re-running resets the card. Unmounting does **not**
 * abort: the stream lives in the module store, so switching tabs and coming back
 * shows the finished answer instead of an empty card.
 */
export function AiPanel({ task, bookId, buttonLabel, hint, provider, model }: AiPanelProps): ReactNode {
  const key = streamKey(task, bookId)
  const subscribeToKey = useCallback((listener: () => void) => subscribe(key, listener), [key])
  const snapshot = useCallback(() => stateOf(key), [key])
  const { text, running, error, done } = useSyncExternalStore(subscribeToKey, snapshot, snapshot)

  const run = useCallback(() => {
    startStream(key, { task, bookId, provider, model })
  }, [key, task, bookId, provider, model])

  const interrupted = done && isInterrupted(text)

  return (
    <div className="weread-ai">
      <div className="weread-ai-toolbar">
        <button type="button" className="weread-btn weread-btn-primary" onClick={run} disabled={running}>
          {running ? '生成中…' : buttonLabel}
        </button>
        {hint !== undefined ? <span className="weread-ai-hint">{hint}</span> : null}
      </div>
      {error !== null ? <div className="weread-error">{error}</div> : null}
      {text === '' && !running && error === null ? (
        <p className="weread-empty weread-empty-inline">
          {done ? 'AI 未返回内容' : '点击上方按钮生成内容'}
        </p>
      ) : null}
      {text !== '' ? (
        <div className="weread-ai-output" aria-live="polite">
          {renderRichText(text)}
          {running ? <span className="weread-ai-caret">▍</span> : null}
          {interrupted ? <p className="weread-ai-interrupted">生成中断，可重试。</p> : null}
        </div>
      ) : null}
    </div>
  )
}
