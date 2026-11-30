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

/** 关掉标签页后保留面板实例的时长：这段时间内重开是秒开 */
const KEEP_ALIVE_MS = 10 * 60_000;

/** 离开超过这个时长再回来，主动刷新一次数据，避免看到过期内容 */
const FRESH_MS = 5 * 60_000;

const ICON_SYMBOLS = `<symbol id="iconWeread" viewBox="0 0 32 32">
<path d="M16 22.6c-2.2-1.4-5-2.1-8.2-2.1-.8 0-1.3-.5-1.3-1.3V8.1c0-.8.5-1.3 1.3-1.3 2.9 0 5.6.7 7.6 2 1.4-.9 3-1.5 4.6-1.8v2.1c-1.3.3-2.5.8-3.6 1.5v9.6c1-.5 2-1 3.1-1.3V22.6zm3.4 0v-3.1c2.4.2 4.6.8 6.3 1.8-2 1.5-3.3 3.5-3.9 5.9-1.9-.9-3.1-2.5-3.1-4.6h.7z"/>
<path d="M25.1 9.2c-1.6 0-2.9 1.3-2.9 2.9 0 1.6 1.3 2.9 2.9 2.9s2.9-1.3 2.9-2.9c0-1.6-1.3-2.9-2.9-2.9zm0 1.6c.7 0 1.3.6 1.3 1.3s-.6 1.3-1.3 1.3-1.3-.6-1.3-1.3.6-1.3 1.3-1.3z"/>
</symbol>`;

export default class WeReadPlugin extends Plugin {
    declare i18n: Record<string, string>;
    private root: Root | null = null;
    /** React 树的常驻挂载点，在标签页元素与隐藏容器之间搬家 */
    private mountElement: HTMLElement | null = null;
    /** 面板已关闭时的隐藏容器 */
    private holder: HTMLElement | null = null;
    private releaseTimer: number | null = null;
    private detachedAt = 0;

    async onload() {
        // loadData/saveData 是 Plugin 实例方法，注入给 lib/storage 使用
        bindStorage(this);
        // getSecret 读内核下发的「密钥和变量」仓库，注入给 lib/secrets
        bindSecrets(this);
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
            destroy() {
                plugin.detachPanel();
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
        this.releasePanel();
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
     * 标签页元素上——这样关掉标签页时可以把整棵树搬进隐藏容器保住，
     * 重开时再搬回来：组件状态、已解码的封面、画好的热力图都还在，
     * 不会出现“每次重开都重新加载”的观感。
     */
    private attachPanel(host: HTMLElement) {
        host.classList.add("weread-host");
        if (this.releaseTimer !== null) {
            window.clearTimeout(this.releaseTimer);
            this.releaseTimer = null;
        }
        if (this.mountElement === null) {
            this.mountElement = document.createElement("div");
            this.mountElement.className = "weread-panel-mount";
            this.root = createRoot(this.mountElement);
            this.root.render(<WereadPanel />);
        } else if (this.detachedAt > 0 && Date.now() - this.detachedAt > FRESH_MS) {
            // 离开太久，数据可能过期：让面板重新拉一轮（命中缓存的会立刻返回）。
            // 先过一遍 readConfig：面板关着的时候 Key 可能被改过，它会把
            // 上一个账号的缓存作废并自己派发一次变更事件，这里再派发一次只是
            // 为了强制重拉（reset 是幂等的）。
            void readConfig().then(() => {
                window.dispatchEvent(new Event("weread:credentials-changed"));
            });
        }
        this.detachedAt = 0;
        host.appendChild(this.mountElement);
    }

    /** 标签页关闭：保留实例到隐藏容器，超时才释放 */
    private detachPanel() {
        if (this.mountElement === null) {
            return;
        }
        if (this.holder === null) {
            this.holder = document.createElement("div");
            this.holder.className = "weread-holder";
            this.holder.style.display = "none";
            document.body.appendChild(this.holder);
        }
        this.holder.appendChild(this.mountElement);
        this.detachedAt = Date.now();
        if (this.releaseTimer !== null) {
            window.clearTimeout(this.releaseTimer);
        }
        this.releaseTimer = window.setTimeout(() => this.releasePanel(), KEEP_ALIVE_MS);
    }

    /** 真正卸载 React 树并清理常驻节点 */
    private releasePanel() {
        if (this.releaseTimer !== null) {
            window.clearTimeout(this.releaseTimer);
            this.releaseTimer = null;
        }
        this.root?.unmount();
        this.root = null;
        this.mountElement?.remove();
        this.mountElement = null;
        this.holder?.remove();
        this.holder = null;
        this.detachedAt = 0;
    }

    /** 读取 i18n 文案，缺失时回退到中文默认值 */
    private t(key: string, fallback: string): string {
        return this.i18n?.[key] || fallback;
    }
}
