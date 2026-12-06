import {Plugin, openTab} from "siyuan";
import {createRoot, type Root} from "react-dom/client";
import {WereadPanel} from "./client/entry.js";
import {disposeAiStreams} from "./client/aiPanel.js";
import {injectStyles} from "./client/styles.js";
import {bindSecrets} from "./lib/secrets";
import {bindStorage} from "./lib/storage";
import {readConfig} from "./lib/settings";
import {createSettingsPanel} from "./settingsPanel";
import "./index.scss";

const TAB_TYPE = "dashboard";

/**
 * 这里传的 id 不是随便的标识，它就是「自定义模型类型」：
 * - addTab 注册的键是 `plugin.name + type`
 * - openTab 的 custom.id 会原样存成 customModelType
 * - 恢复时靠 `type.startsWith(pluginName)` 判断归属
 * 所以必须写成 name + type，写死成别的值会得到
 * 「此页签的插件暂不可用或无法确定归属」。
 */

/** 离开超过这个时长再回来，主动刷新一次数据，避免看到过期内容 */
const FRESH_MS = 5 * 60_000;

/** 关掉的标签页最多留几个实例（再开新的按最旧释放），分屏反复开关也不会越攒越多 */
const MAX_PARKED = 3;

/**
 * 顶栏 / 标签页用的图标。
 *
 * 顶栏按 16px 渲染，实心色块在这里会压过思源内置的那圈细线图标，所以做成
 * 线条的「摊开的书」：两页 + 中缝，线宽换算到 16px 约 1.2px，与内置图标同重。
 * 颜色不写死，交给 currentColor，亮暗主题自动跟随。
 */
const ICON_SYMBOLS = `<symbol id="iconWeread" viewBox="0 0 32 32">
<g fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" transform="translate(2.2,2.1) scale(1.15)">
<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
<path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
</g>
</symbol>`;

/**
 * 一个标签页里的面板实例。
 *
 * 分屏会让同一个插件类型同时存在多个标签页，全局只有一个 React 树时，第二块
 * 分屏挂载会把整棵树从第一块搬走，左边留下空白。所以这里一个标签页一棵树。
 *
 * 关标签页时思源**不会**调 addTab 的 destroy（实测：没有回调），host 被移除后
 * 实例只是变成“挂空”，树本身还在。下次挂载时按 host 是否还在文档里把这种实例
 * 收养回来——重开是秒开，和原来「保活」的观感一致。
 */
interface PanelInstance {
    /** 当前所在的标签页元素；标签页被关掉后指向已移除的节点 */
    host: HTMLElement | null;
    /** 自建挂载点（React 树挂在这上面，不直接挂在思源的标签页元素上） */
    element: HTMLElement;
    root: Root;
    /** 上一次真正挂在标签页上的时刻；0 表示从没挂过 */
    mountedAt: number;
}

export default class WeReadPlugin extends Plugin {
    declare i18n: Record<string, string>;
    /** 标签页元素 → 实例 */
    private readonly panels = new WeakMap<HTMLElement, PanelInstance>();
    /** 所有活着的实例（含标签页已关掉的），卸载时统一释放 */
    private readonly live = new Set<PanelInstance>();

    async onload() {
        // loadData/saveData 是 Plugin 实例方法，注入给 lib/storage 使用
        bindStorage(this);
        // getSecret 读内核下发的「密钥和变量」仓库，注入给 lib/secrets
        bindSecrets(this);
        // addIcons 只往已有的 <defs> 里追加，重载插件后同名 id 的 symbol 会出现两份，
        // <use href="#iconWeread"> 解析到排在前面的旧那份，图标就"改了但没变"。
        // 先把上次注入的容器整个摘掉，保证文档里只有一份。
        document.querySelector(`svg[data-name="${this.name}"]`)?.remove();
        this.addIcons(ICON_SYMBOLS);
        // 面板样式原样取自上游 styles.css（全部限定在 .weread-* 作用域内），
        // 以 <style> 注入而不是塞进 index.css，这样上游样式文件可以零改动。
        injectStyles();

        const plugin = this;

        this.addTab({
            type: TAB_TYPE,
            init() {
                const element = (this as unknown as {element: HTMLElement}).element;
                if (!element) {
                    return;
                }
                plugin.attachPanel(element);
            },
        });

        this.addTopBar({
            icon: "iconWeread",
            title: this.t("openDashboard", "打开微信读书看板"),
            position: "right",
            contextMenu: (menu) => {
                menu.addItem({
                    icon: "iconSettings",
                    label: this.t("openSettings", "微信读书设置"),
                    click: () => this.openSetting(),
                });
            },
            callback: () => this.openDashboard(),
        });

        // 思源原生设置面板：API Key 校验、书架数据源、AI 三项
        this.setting = createSettingsPanel();
    }

    async onunload() {
        for (const panel of [...this.live]) {
            this.releasePanel(panel);
        }
        // 面板状态在模块级，卸载时要一并撤掉，否则回放定时器还在跑
        disposeAiStreams();
        // 插件被禁用/卸载时把自己注入的样式一起撤掉，避免残留污染
        document.querySelector('style[data-plugin="dsh-weread"]')?.remove();
    }

    /** 顶栏图标点击：打开（或聚焦已打开的）看板标签页 */
    openDashboard() {
        openTab({
            app: this.app,
            custom: {
                icon: "iconWeread",
                title: this.t("dashboardTitle", "微信读书看板"),
                id: this.name + TAB_TYPE,
                data: {},
            },
        });
    }

    /**
     * 挂载面板。
     *
     * React 树挂在自建的 `.weread-panel-mount` 上，而不是直接挂在思源给的
     * 标签页元素上——这样关掉标签页时整棵树还能留着，重开直接搬回来：
     * 组件状态、已解码的封面、画好的热力图都在，不会“每次重开都重新加载”。
     */
    private attachPanel(host: HTMLElement) {
        host.classList.add("weread-host");
        const existing = this.panels.get(host);
        if (existing !== undefined) {
            this.mountInto(existing, host);
            return;
        }
        const panel = this.takeParked() ?? this.createPanel();
        this.mountInto(panel, host);
        this.pruneParked(panel);
    }

    /** 新建一棵面板树（还没挂到标签页上） */
    private createPanel(): PanelInstance {
        const element = document.createElement("div");
        element.className = "weread-panel-mount";
        const root = createRoot(element);
        root.render(<WereadPanel />);
        const panel: PanelInstance = {host: null, element, root, mountedAt: 0};
        this.live.add(panel);
        return panel;
    }

    /** 挂到标签页上；离开太久再回来时先让数据重拉一轮 */
    private mountInto(panel: PanelInstance, host: HTMLElement) {
        if (panel.mountedAt > 0 && Date.now() - panel.mountedAt > FRESH_MS) {
            // 离开太久，数据可能过期。先过一遍 readConfig：面板不在的时候 Key
            // 可能被改过，它会把上一个账号的缓存作废并自己派发一次变更事件；
            // 这里再派发一次只是为了强制重拉（reset 是幂等的）。
            void readConfig().then(() => {
                window.dispatchEvent(new Event("weread:credentials-changed"));
            });
        }
        if (panel.host !== null && panel.host !== host) {
            this.panels.delete(panel.host);
        }
        panel.host = host;
        panel.mountedAt = Date.now();
        host.appendChild(panel.element);
        this.panels.set(host, panel);
    }

    /** 找一个标签页已经关掉（host 不在文档里）的实例收养，重开就是秒开 */
    private takeParked(): PanelInstance | undefined {
        let best: PanelInstance | undefined;
        for (const panel of this.live) {
            if (panel.host === null || panel.host.isConnected) {
                continue;
            }
            if (best === undefined || panel.mountedAt < best.mountedAt) {
                best = panel;
            }
        }
        return best;
    }

    /** 关掉的实例留几个就够，其余释放，避免反复开关分屏越攒越多 */
    private pruneParked(current: PanelInstance) {
        const parked: PanelInstance[] = [];
        for (const panel of this.live) {
            if (panel === current || panel.host === null || panel.host.isConnected) {
                continue;
            }
            parked.push(panel);
        }
        parked.sort((a, b) => a.mountedAt - b.mountedAt);
        while (parked.length > MAX_PARKED) {
            const victim = parked.shift();
            if (victim !== undefined) {
                this.releasePanel(victim);
            }
        }
    }

    /** 真正卸载一棵 React 树并清理节点 */
    private releasePanel(panel: PanelInstance) {
        panel.root.unmount();
        panel.element.remove();
        if (panel.host !== null) {
            this.panels.delete(panel.host);
            panel.host = null;
        }
        this.live.delete(panel);
    }

    /** 读取 i18n 文案，缺失时回退到中文默认值 */
    private t(key: string, fallback: string): string {
        return this.i18n?.[key] || fallback;
    }
}
