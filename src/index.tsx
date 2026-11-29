import {Plugin, openTab} from "siyuan";
import {createRoot, type Root} from "react-dom/client";
import {WereadPanel} from "./client/entry.js";
import {injectStyles} from "./client/styles.js";
import {bindStorage} from "./lib/storage";
import "./index.scss";

const TAB_TYPE = "dashboard";

const ICON_SYMBOLS = `<symbol id="iconWeread" viewBox="0 0 32 32">
<path d="M16 22.6c-2.2-1.4-5-2.1-8.2-2.1-.8 0-1.3-.5-1.3-1.3V8.1c0-.8.5-1.3 1.3-1.3 2.9 0 5.6.7 7.6 2 1.4-.9 3-1.5 4.6-1.8v2.1c-1.3.3-2.5.8-3.6 1.5v9.6c1-.5 2-1 3.1-1.3V22.6zm3.4 0v-3.1c2.4.2 4.6.8 6.3 1.8-2 1.5-3.3 3.5-3.9 5.9-1.9-.9-3.1-2.5-3.1-4.6h.7z"/>
<path d="M25.1 9.2c-1.6 0-2.9 1.3-2.9 2.9 0 1.6 1.3 2.9 2.9 2.9s2.9-1.3 2.9-2.9c0-1.6-1.3-2.9-2.9-2.9zm0 1.6c.7 0 1.3.6 1.3 1.3s-.6 1.3-1.3 1.3-1.3-.6-1.3-1.3.6-1.3 1.3-1.3z"/>
</symbol>`;

export default class WeReadPlugin extends Plugin {
    declare i18n: Record<string, string>;
    private root: Root | null = null;
    private mountElement: HTMLElement | null = null;

    async onload() {
        // loadData/saveData 是 Plugin 实例方法，注入给 lib/storage 使用
        bindStorage(this);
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
                element.classList.add("weread-host");
                plugin.mountPanel(element);
            },
            destroy() {
                plugin.unmountPanel();
            },
        });

        this.addTopBar({
            icon: "iconWeread",
            title: this.t("openDashboard", "打开微信读书看板"),
            position: "right",
            callback: () => this.openDashboard(),
        });
    }

    async onunload() {
        this.unmountPanel();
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

    private mountPanel(element: HTMLElement) {
        if (this.mountElement !== element) {
            this.unmountPanel();
        }
        this.mountElement = element;
        if (!this.root) {
            this.root = createRoot(element);
        }
        this.root.render(<WereadPanel />);
    }

    private unmountPanel() {
        this.root?.unmount();
        this.root = null;
        this.mountElement = null;
    }

    /** 读取 i18n 文案，缺失时回退到中文默认值 */
    private t(key: string, fallback: string): string {
        return this.i18n?.[key] || fallback;
    }
}
