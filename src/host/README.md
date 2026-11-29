# 上游参考代码（待退役）

这个目录是上游 dsh-weread 的 Node 宿主侧源码，原样保留用于对照：

- `weread/parse.ts`、`weread/paginate.ts`、`weread/journal.ts`、`store/cache.ts`、
  `store/journalCache.ts` 已迁到 `src/lib/`，`routes.ts` 已改写成 `src/lib/api.ts`。
- `config.ts` 由 `src/lib/settings.ts` 取代，`weread/gateway.ts` 由 `src/lib/gateway.ts` 取代。
- `ai/` 尚未移植（第 6 步重写为自配 OpenAI 兼容接口），所以这里暂时还在。

本目录不参与打包，也在 `tsconfig.json` 的 `exclude` 里，避免 Node 类型依赖影响前端类型检查。
`ai/` 移植完成后整目录删除。
