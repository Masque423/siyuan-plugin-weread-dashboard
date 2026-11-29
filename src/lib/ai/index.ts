/**
 * AI 任务编排（移植自上游 host/ai/handler.ts）。
 *
 * 上游是一个 HTTP 流式路由；这里变成 `runAiTask(task, bookId)` 返回整段文本，
 * 由 `client/api.ts` 做“逐字回放”。素材一律取自已有的数据层函数，
 * 提示词与 PROMPT_VERSION 原样复用 `prompts.ts`（版本号也参与缓存键）。
 *
 * @module dsh-weread/src/lib/ai
 */

import type {AiTask} from "../../types.js";
import {getBook, getHighlights, getReviews, getShelf, getStats, sharedCache} from "../api.js";
import {WereadError} from "../gateway.js";
import {complete} from "./llm.js";
import {highlightsThemesPrompt, PROMPT_VERSION, shelfProfilePrompt, summaryPrompt, type PromptParts} from "./prompts.js";

const VALID_TASKS: readonly AiTask[] = ["summary", "highlights-themes", "shelf-profile"];

/** 提示词素材缓存 1 小时：同一本书连续点两次不必重拉划线 */
const PROMPT_TTL = 60 * 60_000;

/** 单本任务：元信息 + 划线 + 想法 */
async function buildBookPrompt(task: AiTask, bookId: string): Promise<PromptParts> {
    const [detail, chapters, reviews] = await Promise.all([
        getBook(bookId),
        getHighlights(bookId),
        getReviews(bookId),
    ]);
    const highlights = chapters.flatMap((chapter) => chapter.highlights.map((item) => item.markText));
    const thoughts = reviews.map((review) => review.content);

    if (task === "highlights-themes") {
        return highlightsThemesPrompt({title: detail.title, highlights});
    }
    return summaryPrompt({
        title: detail.title,
        author: detail.author,
        intro: detail.intro,
        highlights,
        reviews: thoughts,
    });
}

/** 书架画像：全年统计 + 书架书名 */
async function buildShelfProfile(): Promise<PromptParts> {
    const [stats, shelf] = await Promise.all([getStats("overall"), getShelf()]);
    return shelfProfilePrompt({
        bookCount: shelf.length,
        totalReadHours: stats.totalReadTime / 3600,
        readDays: stats.readDays,
        categories: stats.preferCategory.map((item) => item.categoryTitle).filter((name) => name !== ""),
        authors: stats.preferAuthor.map((item) => item.name).filter((name) => name !== ""),
        titles: shelf.map((book) => book.title).filter((title) => title !== ""),
    });
}

/**
 * 跑一个 AI 任务，返回完整回答。
 *
 * @param task 三个任务之一
 * @param bookId summary / highlights-themes 必填
 */
export async function runAiTask(task: AiTask, bookId?: string): Promise<string> {
    if (!VALID_TASKS.includes(task)) {
        throw new WereadError("weread/bad-request", `未知任务：${String(task)}`, 400);
    }
    if (task === "shelf-profile") {
        const prompt = await sharedCache.get(`weread:ai:${PROMPT_VERSION}:shelf-profile`, PROMPT_TTL, buildShelfProfile);
        return complete(prompt);
    }
    if (bookId === undefined || bookId === "") {
        throw new WereadError("weread/bad-request", "缺少 bookId", 400);
    }
    const prompt = await sharedCache.get(
        `weread:ai:${PROMPT_VERSION}:${task}:${bookId}`,
        PROMPT_TTL,
        () => buildBookPrompt(task, bookId),
    );
    return complete(prompt);
}
