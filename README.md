# 微信读书看板 · 思源笔记插件

在思源笔记里看微信读书：点一下顶栏图标，今日在读、书架、笔记回顾、读书墙、阅读统计都在一个面板里，数据直接来自微信读书官方接口，不需要额外后端。

> 移植自 [zhaohongxuan/dsh-weread](https://github.com/zhaohongxuan/dsh-weread)（MIT）。界面与解析逻辑基本原样保留，宿主层从 dsh 换成了思源。

> 非官方插件，与腾讯 / 微信读书无关联。数据来自微信读书官方开放的 Skill 接口。

## 截图

| 今日 | 书架 |
| --- | --- |
| ![今日](docs/today.jpg) | ![书架](docs/shelf.jpg) |

| 统计 | 读书墙 |
| --- | --- |
| ![统计](docs/stats.jpg) | ![读书墙](docs/wall.jpg) |

![书籍详情与 AI 总结](docs/ai.jpg)

> 截图由 `pnpm run shots` 用示例数据渲染生成（书名取公版经典，阅读时长与划线均为虚构），不含任何真实账号信息。

## 功能

- **今日**：今天的阅读/收听时长、今日划线与想法、今天翻开的书、旧句重逢
- **书架**：真实书架（含文件夹与有声书）或「仅有笔记的书」两种数据源，可按在读/读完/有笔记筛选、按最近阅读/进度/书名排序，点卡片进详情
- **书籍详情**：划线（分章节）、我的想法、热门划线、公开书评、阅读进度，一键「去阅读」
- **回顾**：日历 + 那年今日，按天翻你的读书笔记
- **统计**：累计时长/天数/读完本数、阅读热力图、分类环形图、时段偏好、偏爱作者与出版社
- **读书墙**：按年份和月份排的书墙
- **AI**（可选）：单本总结、划线主题归纳、整架阅读画像，走你自己配置的 OpenAI 兼容接口

## 安装

### 从集市

思源 → 设置 → 集市 → 搜索「微信读书看板」→ 安装并启用。

### 手动安装

1. 下载 `package.zip`
2. 思源 → 设置 → 集市 → 已下载 → 右上角「安装包」→ 选择该 zip
3. 启用插件，顶栏会出现一个书本图标（线性、跟随主题色）

## 配置

右键顶栏的书本图标 → **微信读书设置**（或 设置 → 集市 → 已下载 → 微信读书看板 → 设置）。

### 微信读书 API Key（必需）

1. 打开微信读书 App →「我」→ 设置 → **微信读书 Skill**
2. 复制 `wrk-` 开头的 Key（也可以在 [weread.qq.com/api/skills/apikeyGet](https://weread.qq.com/api/skills/apikeyGet) 获取）
3. 粘进设置里点「保存并校验」，状态行会显示「已授权 · wrk-****XXXX」

Key 存进思源自带的「设置 → 密钥和变量」（名称 `WEREAD_API_KEY`、`WEREAD_AI_KEY`）：内核加密后写入 `conf/conf.json`，插件目录里不落明文。

保存 Key 由插件自己完成，**一般不需要手动进密钥库填写**。想在别处查看或修改时：设置里搜「密钥」→ 编辑对应的 `WEREAD_API_KEY` / `WEREAD_AI_KEY`。其中「允许的主机」只影响思源自己的 `{{secrets.X}}` 模板替换，留空不影响本插件（插件是用 `getSecret()` 直接取值后自己发请求）。

### AI（可选）

三个字段都填齐才会启用 AI 按钮：

| 字段 | 例子 |
| --- | --- |
| 接口地址 | `https://api.deepseek.com/v1`（OpenAI 兼容，末尾一般带 `/v1`） |
| API Key | `sk-...` |
| 模型 | `deepseek-flash`、`deepseek-pro` 等 |

三样都存进思源的「设置 → 密钥和变量」，可以在这个页面统一查看和修改（命名固定）：

| 存什么 | 存在哪 | 名称 |
| --- | --- | --- |
| API Key | 密钥（加密） | `WEREAD_AI_KEY` |
| 接口地址 | 变量（明文） | `WEREAD_AI_BASE_URL` |
| 模型 | 变量（明文） | `WEREAD_AI_MODEL` |

插件设置里也能直接填这三项，写的是同一份数据，不存在两处配置哪个生效的问题。

请求经思源内核代发，因此不要求接口支持 CORS。副作用是**拿不到流式输出**：回答会先整段生成，再逐字显示（详见「已知限制」）。

### 书架数据源

- **书架**：微信读书真实书架，含文件夹与有声书
- **笔记**：只列有笔记的书，适合只看在读过的

切换后点设置面板右下角「确定」生效（与其他设置项一致）。

## 数据与隐私

- 所有请求都在你的机器上发起：思源内核 `forwardProxy` 代发到 `i.weread.qq.com`（或你配置的 AI 接口）
- 两个 Key 与 AI 接口地址/模型都在思源的「密钥和变量」仓库里（Key 由内核加密落盘），插件自己的 settings 只存书架数据源与代理
- 笔记缓存存在工作空间内（`data/storage/petal/siyuan-plugin-weread-dashboard/journal-cache`），24 小时内只做增量同步；缓存按账号隔离，换 Key 后只会读到新账号的记录，旧账号的数据不会再显示
- 插件不收集任何统计信息，不连接除上述接口外的任何地址

## 已知限制

- **移动端不支持**：思源移动端不提供自定义页签 API（`addTab` 在移动端返回 `undefined`），本插件只注册桌面端与浏览器桌面端
- **AI 非真流式**：内核 `forwardProxy` 不支持流式响应，只能整段返回后回放；生成时间长时前半段是空等
- **「去阅读」不一定能跳转**：走的是 `weread://reading?bId=` 自定义协议，取决于系统是否注册了该协议的处理器（上游 dsh 版同样如此）
- 书架模式下封面直连微信读书 CDN，网络不通时显示书名首字兜底

## 开发

```bash
pnpm install
pnpm run dev        # watch 构建，产物落在项目根目录
pnpm run build      # 生产构建，输出 dist/ 与 package.zip
pnpm run test:types # tsc --noEmit
pnpm run check:ui   # 打开本机思源前端，逐 Tab 截图并报告容器尺寸/控制台报错
```

把项目根目录软链接到工作空间的插件目录，改代码后重载插件即可：

```bash
ln -s "$(pwd)" ~/SiYuan/data/plugins/siyuan-plugin-weread-dashboard
```

`check:ui` 需要思源正在运行（默认 `http://127.0.0.1:6806`），以及本机装有 Chrome；它用 `playwright-core` 直接复用系统 Chrome，不额外下载浏览器。

### 目录

```
plugin.json            插件清单（name 必须与插件目录名一致）
src/index.tsx          插件入口：addTab / addTopBar / 设置面板 / 面板保活
src/settingsPanel.ts   思源原生设置面板
src/client/            面板 UI（React，来自上游；api.ts / shelf.tsx / aiPanel.tsx 有改动）
src/lib/api.ts         业务层：上游 routes.ts 的函数化版本
src/lib/gateway.ts     微信读书网关（走 forwardProxy）
src/lib/ai/            AI 任务、提示词、OpenAI 兼容客户端
src/lib/store/         内存 LRU 缓存 + 笔记缓存
src/lib/weread/        解析 / 分页 / 笔记流（上游原样）
src/index.scss         宿主适配：--dsw-* → --b3-* 主题映射、容器尺寸补丁
tools/check-ui.mjs     界面自检脚本
```

## 致谢与许可

- 界面、解析、提示词来源于 [zhaohongxuan/dsh-weread](https://github.com/zhaohongxuan/dsh-weread)，MIT，版权归原作者
- 本项目同样以 MIT 发布，详见 [LICENSE](./LICENSE)
