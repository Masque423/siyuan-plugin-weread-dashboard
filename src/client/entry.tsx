/**
 * The dsh-weread main panel, rendered into the center column when the sidebar
 * icon is selected.
 *
 * The center column belongs to this panel while selected. Today and retrospective
 * notes share the same book-detail navigation as the shelf and reading wall.
 * @module dsh-weread/client/entry
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BookDetailView } from './bookDetail.js'
import { BookWall } from './bookwall.js'
import { Shelf } from './shelf.js'
import { Stats } from './stats.js'
import { Today, Retrospect, JournalProvider } from './journal.js'
import { readConfig } from '../lib/settings.js'
import { invalidateAll } from '../lib/api.js'

/** The panel's top-level tabs. Settings lives in dsh's global Settings, not here. */
type PanelTab = 'today' | 'shelf' | 'retrospect' | 'wall' | 'stats'

const TABS: ReadonlyArray<{ id: PanelTab; label: string }> = [
  { id: 'today', label: '今日' },
  { id: 'shelf', label: '书架' },
  { id: 'retrospect', label: '回顾' },
  { id: 'stats', label: '统计' },
  { id: 'wall', label: '读书墙' },
]

/**
 * The panel body: a header with a refresh action, a tab bar, and the active tab.
 *
 * Bumping `refreshKey` remounts the active tab (which re-runs its fetch) — the
 * simplest way to refresh without threading a refetch callback through every
 * child. A selected book opens as a second-level view over the shelf tab.
 */
export function WereadPanel(): ReactNode {
  const [tab, setTab] = useState<PanelTab>('today')
  // 访问过的 Tab 一律保留挂载（用 hidden 藏起来），否则切走即卸载，
  // 切回来要重新拉数据、重新解码封面、重画图表，出现空白和骨架。
  const [visited, setVisited] = useState<Record<PanelTab, boolean>>({
    today: true,
    shelf: false,
    retrospect: false,
    stats: false,
    wall: false,
  })
  const [bookId, setBookId] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [credentialRevision, setCredentialRevision] = useState(0)
  /** reset 已经跑过几轮；刷新流程用它判断“账号刚被换掉” */
  const revisionRef = useRef(0)
  useEffect(() => {
    const reset = () => {
      revisionRef.current += 1
      // 换账号/久别重开：进程内缓存整份作废，否则重挂载后仍命中旧账号的数据
      invalidateAll()
      // 必须递增而不是归零：refreshKey 初值就是 0，归零时下面的 key 没有变化，
      // 保活的 Shelf / Stats / BookWall 不会重挂载，换 Key 后照样显示上一个账号的书
      setRefreshKey((value) => value + 1)
      setBookId(null)
      setCredentialRevision((value) => value + 1)
    }
    window.addEventListener('weread:credentials-changed', reset)
    return () => window.removeEventListener('weread:credentials-changed', reset)
  }, [])

  /**
   * 手动刷新。
   *
   * 先让 `readConfig()` 比一次 Key 指纹：换 Key 也可能发生在插件之外
   * （「设置 → 密钥和变量」），思源不会通知插件。变了就派发事件、作废全部缓存，
   * 上面那个 reset 已经把面板清空重拉，这里不用再刷第二次。
   * 只在用户点刷新/换 Key 时检查——不做轮询，换 Key 本身不会立刻清空界面。
   *
   * 没变也要作废缓存：组件重挂载本身不绕过 TTL，不清就只有笔记会重拉。
   */
  const refresh = useCallback(() => {
    void (async () => {
      const before = revisionRef.current
      await readConfig()
      if (revisionRef.current !== before) return
      invalidateAll()
      setBookId(null)
      setRefreshKey((n) => n + 1)
    })()
  }, [])

  const switchTab = useCallback((next: PanelTab) => {
    setTab(next)
    setVisited((previous) => (previous[next] ? previous : { ...previous, [next]: true }))
    setBookId(null)
  }, [])

  const openBook = useCallback((id: string) => setBookId(id), [])
  const closeBook = useCallback(() => setBookId(null), [])

  return (
    <JournalProvider key={credentialRevision} refreshKey={refreshKey}>
    <div className="weread-panel">
      <header className="weread-panel-head">
        <div className="weread-panel-title">
          {bookId !== null ? (
            <button type="button" className="weread-back" onClick={closeBook} aria-label="返回书架">
              ← 返回
            </button>
          ) : null}
          <span className="weread-panel-name">微信读书</span>
        </div>
        <div className="weread-panel-actions">
          <button type="button" className="weread-icon-btn" title="刷新" aria-label="刷新" onClick={refresh}>
            ⟳
          </button>
        </div>
      </header>

      {bookId === null ? (
        <nav className="weread-panel-tabs" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`weread-panel-tab${tab === item.id ? ' is-active' : ''}`}
              onClick={() => switchTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      ) : null}

      <div className="weread-panel-body">
        {visited.today ? <div hidden={bookId !== null || tab !== 'today'}>
          <Today refreshKey={refreshKey} onOpenBook={openBook} />
        </div> : null}
        {visited.retrospect ? <div hidden={bookId !== null || tab !== 'retrospect'}>
          <Retrospect refreshKey={refreshKey} onOpenBook={openBook} />
        </div> : null}
        {visited.shelf ? <div hidden={bookId !== null || tab !== 'shelf'}>
          <Shelf key={refreshKey} onOpenBook={openBook} />
        </div> : null}
        {visited.wall ? <div hidden={bookId !== null || tab !== 'wall'}>
          <BookWall key={refreshKey} refreshKey={refreshKey} onOpenBook={openBook} />
        </div> : null}
        {visited.stats ? <div hidden={bookId !== null || tab !== 'stats'}>
          <Stats key={refreshKey} />
        </div> : null}
        {bookId !== null ? (
          <BookDetailView key={`${bookId}:${refreshKey}`} bookId={bookId} onBack={closeBook} />
        ) : null}
      </div>
    </div>
    </JournalProvider>
  )
}
