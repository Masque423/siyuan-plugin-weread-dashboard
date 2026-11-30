/**
 * Demo 版数据层：导出名与签名与 `src/client/api.ts` 完全一致，
 * 但全部返回 `fixtures.ts` 里的假数据。用 webpack 的 alias 顶替真模块，
 * 只用于生成文档截图。
 */

import type {
    AiStreamOptions,
    AiTask,
} from "../../src/client/api.js";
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
} from "../../src/types.js";
import * as demo from "./fixtures.js";

export class ApiError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = "ApiError";
        this.code = code;
    }
}

/** 一点点延迟，让加载态与真机接近（截图前会等够） */
const tick = (value: number) => new Promise((resolve) => setTimeout(() => resolve(value), value));

export function fetchAuthStatus(): Promise<AuthStatus> {
    return tick(0).then(() => demo.authStatus());
}

export function saveApiKey(): Promise<AuthStatus> {
    return tick(0).then(() => demo.authStatus());
}

export function fetchShelf(): Promise<ShelfBook[]> {
    return tick(20).then(() => demo.shelf());
}

export function fetchBookshelf(): Promise<BookshelfPayload> {
    return tick(20).then(() => demo.bookshelf());
}

const SETTINGS: WereadSettings = {shelfMode: "bookshelf" as ShelfMode};

/** 与真实数据层同名同值：书架 Tab 订阅它重读数据源 */
export const SHELF_MODE_CHANGED = "weread:shelf-mode-changed";

export function fetchSettings(): Promise<WereadSettings> {
    return tick(0).then(() => SETTINGS);
}

export function saveSettings(patch: { shelfMode: ShelfMode }): Promise<WereadSettings> {
    return tick(0).then(() => ({shelfMode: patch.shelfMode}));
}

export function fetchProgressBatch(bookIds: readonly string[]): Promise<Record<string, BookProgress>> {
    const out: Record<string, BookProgress> = {};
    for (const book of demo.bookshelf().books) {
        if (bookIds.includes(book.bookId)) {
            out[book.bookId] = book.progress;
        }
    }
    return tick(10).then(() => out);
}

export function fetchBook(bookId: string): Promise<BookDetail> {
    return tick(30).then(() => demo.bookDetail(bookId));
}

export function fetchChapters(): Promise<unknown> {
    return tick(0).then(() => []);
}

export function fetchHighlights(bookId: string): Promise<ChapterHighlights[]> {
    return tick(20).then(() => demo.highlights(bookId));
}

export function fetchReviews(bookId: string): Promise<Review[]> {
    return tick(20).then(() => demo.reviews(bookId));
}

export function fetchPopular(bookId: string): Promise<PopularHighlight[]> {
    return tick(20).then(() => demo.popular(bookId));
}

export function fetchPublicReviews(): Promise<PublicReview[]> {
    return tick(20).then(() => demo.publicReviews());
}

export function fetchStats(_mode: ReadingStatsMode): Promise<ReadingStats> {
    return tick(40).then(() => demo.stats());
}

export function fetchJournalPage(cursor: number): Promise<JournalPage> {
    return tick(20).then(() => demo.journalPage(cursor));
}

export function fetchJournalNoteLink(bookId: string, noteId: string): Promise<JournalNoteLink> {
    return tick(0).then(() => demo.noteLink(bookId, noteId));
}

export function fetchJournalCache(): Promise<JournalCacheState> {
    return tick(30).then(() => demo.journalCache());
}

export function refreshJournalCache(): Promise<JournalCacheState> {
    return tick(30).then(() => demo.journalCache());
}

export function fetchHeatmap(): Promise<Record<string, number>> {
    return tick(40).then(() => demo.heatmap());
}

export type {AiTask, AiStreamOptions};

export const AI_INTERRUPT_MARKER = "[生成中断";

/** 演示版流式：直接把预置文案逐字吐出来 */
export async function streamAi(_options: AiStreamOptions, onChunk: (text: string) => void): Promise<string> {
    const text = demo.DEMO_AI_TEXT;
    const step = Math.max(1, Math.ceil(text.length / 60));
    onChunk("");
    for (let shown = step; shown <= text.length; shown += step) {
        onChunk(text.slice(0, shown));
        await new Promise((resolve) => setTimeout(resolve, 24));
    }
    onChunk(text);
    return text;
}
