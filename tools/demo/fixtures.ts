/**
 * Demo 数据（仅用于生成文档截图，不进插件包）。
 *
 * 书名取自公版经典，阅读时长/天数/划线全是编的，封面是按书名现生成的
 * SVG 渐变图（不请求任何 CDN），所以这组截图上没有任何真实用户数据。
 */

import type {
    AuthStatus,
    BookDetail,
    BookProgress,
    BookshelfPayload,
    ChapterHighlights,
    JournalCacheState,
    JournalNote,
    JournalNoteLink,
    JournalPage,
    PopularHighlight,
    PublicReview,
    ReadingStats,
    Review,
    ShelfAlbum,
    ShelfBook,
    ShelfFolder,
} from "../../src/types.js";

/** 生成一张渐变封面，标题直接画在图上 */
function cover(title: string, from: string, to: string): string {
    const first = title.slice(0, 5);
    const second = title.slice(5, 12);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="340">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="240" height="340" fill="url(#g)"/>
<rect x="18" y="18" width="204" height="304" fill="none" stroke="#ffffff33" stroke-width="1"/>
<text x="120" y="150" text-anchor="middle" font-family="PingFang SC,Noto Sans CJK SC,sans-serif" font-size="27" font-weight="600" fill="#ffffff">${first}</text>
<text x="120" y="188" text-anchor="middle" font-family="PingFang SC,Noto Sans CJK SC,sans-serif" font-size="18" fill="#ffffffcc">${second}</text>
</svg>`;
    const bytes = new TextEncoder().encode(svg);
    let binary = "";
    bytes.forEach((byte) => {
        binary += String.fromCharCode(byte);
    });
    return `data:image/svg+xml;base64,${btoa(binary)}`;
}

const DAY = 24 * 60 * 60_000;
const now = Date.now();

/** 一本假书的进度 */
function progress(percent: number, seconds: number, finished = false): BookProgress {
    return {progress: percent, readingTime: seconds, isFinished: finished, finishTime: finished ? now - 12 * DAY : 0};
}

const RAW_BOOKS: Array<{ id: string; title: string; author: string; cat: string; from: string; to: string; pg: BookProgress; days: number; notes: number; top?: boolean }> = [
    {id: "b01", title: "红楼梦", author: "曹雪芹", cat: "文学", from: "#8e2b2b", to: "#c96a4a", pg: progress(38, 7 * 3600), days: 3, notes: 42, top: true},
    {id: "b02", title: "万历十五年", author: "黄仁宇", cat: "历史", from: "#2f4858", to: "#5a7d8c", pg: progress(100, 6 * 3600, true), days: 11, notes: 31},
    {id: "b03", title: "我与地坛", author: "史铁生", cat: "文学", from: "#3f5d4a", to: "#78a183", pg: progress(100, 4 * 3600, true), days: 20, notes: 26},
    {id: "b04", title: "苏东坡传", author: "林语堂", cat: "传记", from: "#7a4b28", to: "#b98a52", pg: progress(64, 5 * 3600), days: 1, notes: 18},
    {id: "b05", title: "月亮与六便士", author: "毛姆", cat: "小说", from: "#243b6b", to: "#4a72b8", pg: progress(100, 5 * 3600, true), days: 6, notes: 22},
    {id: "b06", title: "局外人", author: "加缪", cat: "小说", from: "#5a5147", to: "#8e8477", pg: progress(72, 3 * 3600), days: 2, notes: 12},
    {id: "b07", title: "人类简史", author: "尤瓦尔·赫拉利", cat: "历史", from: "#1f5c63", to: "#3f9ca6", pg: progress(45, 6 * 3600), days: 5, notes: 9},
    {id: "b08", title: "论语译注", author: "杨伯峻", cat: "哲学", from: "#4a3b6b", to: "#7a68a8", pg: progress(88, 4 * 3600), days: 9, notes: 34},
    {id: "b09", title: "边城", author: "沈从文", cat: "文学", from: "#2d6b5a", to: "#5aa88e", pg: progress(100, 2 * 3600, true), days: 31, notes: 15},
    {id: "b10", title: "围城", author: "钱钟书", cat: "文学", from: "#6b3a2a", to: "#a86b53", pg: progress(52, 4 * 3600), days: 4, notes: 21},
    {id: "b11", title: "小王子", author: "圣埃克苏佩里", cat: "小说", from: "#2a4b7c", to: "#5b83bd", pg: progress(100, 90 * 60, true), days: 15, notes: 11},
    {id: "b12", title: "中国哲学简史", author: "冯友兰", cat: "哲学", from: "#404a2f", to: "#7c8a5e", pg: progress(26, 3 * 3600), days: 8, notes: 7},
    {id: "b13", title: "呐喊", author: "鲁迅", cat: "文学", from: "#5c2323", to: "#9b5555", pg: progress(94, 3 * 3600), days: 13, notes: 19},
    {id: "b14", title: "沉思录", author: "马可·奥勒留", cat: "哲学", from: "#3a3a52", to: "#6e6e8e", pg: progress(58, 2 * 3600), days: 22, notes: 16},
    {id: "b15", title: "百年孤独", author: "马尔克斯", cat: "小说", from: "#6b4a1f", to: "#b08a3f", pg: progress(18, 2 * 3600), days: 27, notes: 5},
    {id: "b16", title: "瓦尔登湖", author: "梭罗", cat: "随笔", from: "#245b45", to: "#4f9670", pg: progress(100, 4 * 3600, true), days: 40, notes: 24},
];

const BOOKS: ShelfBook[] = RAW_BOOKS.map((raw) => ({
    bookId: raw.id,
    title: raw.title,
    author: raw.author,
    cover: cover(raw.title, raw.from, raw.to),
    noteCount: raw.notes,
    reviewCount: Math.round(raw.notes / 3),
    lastReadDate: now - raw.days * DAY,
    isArticle: false,
    category: raw.cat,
    publishYear: 2019,
    progress: raw.pg,
    isTop: raw.top === true,
}));

const FOLDERS: ShelfFolder[] = [
    {id: "f1", name: "文学", bookIds: ["b01", "b03", "b09", "b10", "b13"]},
    {id: "f2", name: "历史", bookIds: ["b02", "b07"]},
    {id: "f3", name: "重读", bookIds: ["b05", "b08", "b16"]},
];

const ALBUMS: ShelfAlbum[] = [{
    albumId: "a1",
    name: "古文观止·选读",
    author: "朗读：示例主播",
    cover: cover("古文观止选读", "#3f3355", "#6e5f8c"),
    trackCount: 24,
    isFinished: false,
}];

export function bookshelf(): BookshelfPayload {
    return {books: BOOKS, folders: FOLDERS, albums: ALBUMS, hasArticleCollection: true};
}

export function shelf(): ShelfBook[] {
    return BOOKS;
}

function statItem(stat: string, counts: string) {
    return {stat, counts};
}

export function stats(): ReadingStats {
    const preferCategory = [
        {categoryTitle: "文学", parentCategoryTitle: "文学", readingCount: 18, readingTime: 48 * 3600},
        {categoryTitle: "历史", parentCategoryTitle: "历史", readingCount: 11, readingTime: 32 * 3600},
        {categoryTitle: "哲学", parentCategoryTitle: "哲学", readingCount: 7, readingTime: 19 * 3600},
        {categoryTitle: "小说", parentCategoryTitle: "文学", readingCount: 6, readingTime: 15 * 3600},
        {categoryTitle: "传记", parentCategoryTitle: "传记", readingCount: 4, readingTime: 9 * 3600},
        {categoryTitle: "其他", parentCategoryTitle: "其他", readingCount: 3, readingTime: 5 * 3600},
    ];
    const preferAuthor = [
        {name: "鲁迅", count: 4, readTime: "12小时40分钟"},
        {name: "加缪", count: 3, readTime: "8小时15分钟"},
        {name: "沈从文", count: 3, readTime: "6小时05分钟"},
    ];
    const preferTime = [0, 0, 0, 0, 0, 0, 180, 900, 1500, 600, 300, 420, 1800, 1200, 700, 500, 900, 1600, 2100, 2400, 1800, 1200, 400, 120];
    // readTimes 的键是 epoch 秒，monthly/weekly 模式下按天聚合
    const readTimes: Record<string, number> = {};
    for (const [offset, seconds] of [[0, 1860], [1, 3120], [2, 540], [3, 2700], [5, 1200]] as const) {
        const day = new Date();
        day.setHours(12, 0, 0, 0);
        readTimes[String(Math.floor((day.getTime() - offset * DAY) / 1000))] = seconds;
    }
    return {
        mode: "overall",
        baseTime: 0,
        totalReadTime: 128 * 3600 + 37 * 60,
        readDays: 342,
        dayAverageReadTime: 1352,
        compare: 0.18,
        readTimes,
        registTime: 1567000000,
        readStat: [
            statItem("读过", "63"),
            statItem("读完", "18"),
            statItem("笔记", "412"),
            statItem("想法", "76"),
        ],
        readLongest: [
            {title: "红楼梦", author: "曹雪芹", cover: cover("红楼梦", "#8e2b2b", "#c96a4a"), readTime: 7 * 3600 + 600},
            {title: "万历十五年", author: "黄仁宇", cover: cover("万历十五年", "#2f4858", "#5a7d8c"), readTime: 6 * 3600},
            {title: "人类简史", author: "尤瓦尔·赫拉利", cover: cover("人类简史", "#1f5c63", "#3f9ca6"), readTime: 5 * 3600 + 1800},
        ],
        preferCategory,
        preferAuthor,
        preferTime,
        yearReport: [{year: new Date().getFullYear(), times: [8, 11, 6, 9, 14, 12, 7, 10, 16, 13, 9, 5]}],
        authorCount: 41,
        preferPublisher: [
            {name: "人民文学出版社", count: 12},
            {name: "生活·读书·新知三联书店", count: 8},
            {name: "中华书局", count: 6},
        ],
        preferCategoryWord: "偏好文学与历史",
        preferTimeWord: "偏好深夜与清晨阅读",
    };
}

/** 用固定种子造一年的热力图，保证每次出图一致 */
export function heatmap(): Record<string, number> {
    const days: Record<string, number> = {};
    let seed = 20260101;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    for (let i = 364; i >= 0; i -= 1) {
        const date = new Date(start.getTime() - i * DAY);
        seed = (seed * 1103515245 + 12345) % 2147483648;
        const roll = seed / 2147483648;
        // 约 3 / 5 的日子有阅读记录，强度分三档
        if (roll < 0.22) continue;
        const seconds = roll > 0.86 ? 7200 : roll > 0.6 ? 2700 : 900;
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        days[key] = seconds;
    }
    return days;
}

const NOTE_TEXT: Array<[string, string, string, "highlight" | "thought"]> = [
    ["b01", "第五回 游幻境指迷十二钗", "假作真时真亦假，无为有处有还无。", "highlight"],
    ["b01", "第一回 甄士隐梦幻识通灵", "满纸荒唐言，一把辛酸泪。都云作者痴，谁解其中味？", "highlight"],
    ["b01", "第五回 游幻境指迷十二钗", "读到这里才明白，全书的结构在第五回就已经写完了。", "thought"],
    ["b06", "第一部 第二章", "今天，妈妈死了。也许是昨天，我不知道。", "highlight"],
    ["b03", "我与地坛", "一个人，出生了，这就不再是一个可以辩论的问题，而只是上帝交给他的一个事实。", "highlight"],
    ["b09", "边城", "这个人也许永远不回来了，也许明天回来。", "highlight"],
];

export function journalNotes(): JournalNote[] {
    return NOTE_TEXT.map(([bookId, chapterTitle, text, kind], index) => {
        const book = BOOKS.find((item) => item.bookId === bookId) as ShelfBook;
        return {
            id: `${bookId}-${index}`,
            kind,
            bookId,
            bookTitle: book.title,
            author: book.author,
            cover: book.cover,
            chapterTitle,
            text,
            createTime: now - index * 3 * 3600,
        };
    });
}

export function journalCache(): JournalCacheState {
    return {
        notes: journalNotes(),
        totalBooks: 16,
        scannedBooks: 16,
        failedBooks: 0,
        syncing: false,
        updatedAt: now - 20 * 60_000,
        error: "",
        hasCache: true,
    };
}

export function journalPage(cursor: number): JournalPage {
    const all = journalNotes();
    return {
        notes: all.slice(cursor, cursor + 20),
        cursor: Math.min(cursor + 20, all.length),
        totalBooks: 16,
        scannedBooks: 16,
        failedBooks: 0,
        done: cursor + 20 >= all.length,
    };
}

export function bookDetail(bookId: string): BookDetail {
    const book = (BOOKS.find((item) => item.bookId === bookId) ?? BOOKS[0]) as ShelfBook;
    return {
        bookId: book.bookId,
        title: book.title,
        author: book.author,
        cover: book.cover,
        intro: "这是一段用于演示的书籍简介：书名与作者取自公版经典，进度、时长与划线均为示例数据。",
        category: book.category ?? "文学",
        publisher: "示例出版社",
        isbn: "9780000000000",
        totalWords: 236000,
        publishTime: "2019-01-01",
        ratingTitle: "好评如潮",
        ratingCount: 1284,
        ratingGood: 92,
        ratingFair: 6,
        ratingPoor: 2,
        progress: book.progress.progress,
        readingTime: book.progress.readingTime,
        isFinished: book.progress.isFinished,
    };
}

export function highlights(bookId: string): ChapterHighlights[] {
    const notes = journalNotes().filter((note) => note.bookId === bookId && note.kind === "highlight");
    if (notes.length === 0) {
        return [{
            chapterUid: 1,
            chapterIdx: 1,
            chapterTitle: "示例章节",
            level: 1,
            highlights: [{
                bookmarkId: "h0",
                chapterUid: 1,
                chapterTitle: "示例章节",
                markText: "这条示例划线用来展示排版效果。",
                colorStyle: 1,
                createTime: now - DAY,
            }],
        }];
    }
    return notes.map((note, index) => ({
        chapterUid: index + 1,
        chapterIdx: index + 1,
        chapterTitle: note.chapterTitle,
        level: 1,
        highlights: [{
            bookmarkId: `h${index}`,
            chapterUid: index + 1,
            chapterTitle: note.chapterTitle,
            markText: note.text,
            colorStyle: 1,
            createTime: note.createTime,
        }],
    }));
}

export function reviews(bookId: string): Review[] {
    const notes = journalNotes().filter((note) => note.bookId === bookId && note.kind === "thought");
    return notes.map((note, index) => ({
        reviewId: `r${index}`,
        chapterTitle: note.chapterTitle,
        content: note.text,
        createTime: note.createTime,
    }));
}

export function popular(bookId: string): PopularHighlight[] {
    void bookId;
    return [{
        bookmarkId: "p1",
        chapterUid: 5,
        chapterTitle: "第五回 游幻境指迷十二钗",
        markText: "假作真时真亦假，无为有处有还无。",
        totalCount: 12873,
    }, {
        bookmarkId: "p2",
        chapterUid: 1,
        chapterTitle: "第一回 甄士隐梦幻识通灵",
        markText: "满纸荒唐言，一把辛酸泪。",
        totalCount: 9620,
    }];
}

export function publicReviews(): PublicReview[] {
    void 0;
    return [
        {reviewId: "pr1", author: "示例读者甲", content: "结构宏大，细节耐读，适合慢慢看。", createTime: now - 30 * DAY, likeCount: 128},
        {reviewId: "pr2", author: "示例读者乙", content: "重读时关注的点完全变了，这大概就是经典。", createTime: now - 12 * DAY, likeCount: 86},
    ];
}

export function authStatus(): AuthStatus {
    return {state: "valid", masked: "wrk-****DEMO"};
}

export function noteLink(bookId: string, noteId: string): JournalNoteLink {
    return {bookId, noteId, url: `weread://reading?bId=${encodeURIComponent(bookId)}`};
}

/** demo 用的一句话 AI 结果 */
export const DEMO_AI_TEXT = `## 一句话总结
这本书的划线集中在两个主题：对既定秩序的怀疑，以及在无常里如何自处。

## 核心观点
1. **真假互为表里**：开篇那句「假作真时真亦假」，是全书的读法提示——叙事的虚实本身就是主题。
2. **兴衰的结构感**：从热闹到寥落不是偶然，线索在很早的章节就埋好了。
3. **个人的无力与体面**：人物大多知道结局，仍选择按自己的方式走完。

## 可以带走的一句
> 满纸荒唐言，一把辛酸泪。都云作者痴，谁解其中味？

（以上为演示文案，用于展示 AI 卡片的排版，不是真实生成结果。）`;
