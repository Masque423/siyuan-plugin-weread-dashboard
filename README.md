# 微信读书看板 · 思源笔记插件

把 [dsh-weread](https://github.com/zhaohongxuan/dsh-weread) 移植为思源笔记插件：在思源里点顶栏图标即可查看今日阅读、书架、笔记回顾、读书墙与阅读统计。

> 当前进度：第 3 步（前端 UI 已迁入）。五个 Tab 可切换、样式跟随思源主题；数据层还是桩，各 Tab 会显示同步/加载错误，第 4 步接入真实数据。

## 安装

1. `pnpm install`
2. `pnpm run build`，得到 `package.zip`
3. 思源 → 设置 → 集市 → 已下载 → 安装包，选择 `package.zip`

## 开发

```bash
pnpm install
pnpm run dev   # watch 构建，产物落在项目根目录
```

把项目根目录软链接到思源工作空间插件目录，重启或在「集市 → 已下载」里启用：

```bash
ln -s "$(pwd)" ~/SiYuan/data/plugins/wechat-read-siyuan
```

## 目录

```
plugin.json        插件清单（名称需与插件目录名一致）
src/index.tsx      插件入口：addTab / addTopBar / openTab
src/panel.tsx      看板 UI（React）
src/index.scss     样式，--dsw-* 映射到思源 --b3-* 主题变量
src/i18n/          文案
webpack.config.js  dev 输出到根目录，build 输出 dist/ + package.zip
```

## 致谢与许可

- 界面与数据逻辑源自 [zhaohongxuan/dsh-weread](https://github.com/zhaohongxuan/dsh-weread)，MIT。
- 本项目同样以 MIT 协议发布，详见 `LICENSE`。
