import {useState} from "react";
import {ConnectionCard} from "./connectionCard";

const TABS = ["今日", "书架", "回顾", "统计", "读书墙"] as const;

const CHECKLIST = [
    "顶栏出现微信读书图标，点击能打开本标签页",
    "标签页可关闭再打开，不报错（打开开发者工具看 Console 无红字）",
    "切换思源浅色/深色主题，下方色块与文字跟随变化",
    "缩窄窗口 / 移动端下不出现横向滚动条",
];

export function WereadPanel() {
    const [active, setActive] = useState<string>(TABS[0]);

    return (
        <div className="weread-panel">
            <header className="weread-header">
                <svg className="weread-header__logo" aria-hidden="true">
                    <use href="#iconWeread"/>
                </svg>
                <div className="weread-header__text">
                    <h1 className="weread-header__title">微信读书看板</h1>
                    <p className="weread-header__subtitle">骨架 v0.1.0 · 数据未接入</p>
                </div>
            </header>

            <nav className="weread-tabs" role="tablist">
                {TABS.map((tab) => (
                    <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={active === tab}
                        className={`weread-tabs__item${active === tab ? " is-active" : ""}`}
                        onClick={() => setActive(tab)}
                    >
                        {tab}
                    </button>
                ))}
            </nav>

            <main className="weread-body">
                <ConnectionCard />

                <section className="weread-card">
                    <h2 className="weread-card__title">{active} · 占位</h2>
                    <p className="weread-card__desc">
                        第 1 步只验证插件外壳：标签页能打开、React 能挂载、样式跟随思源主题。
                        真实数据在后续步骤接入。
                    </p>

                    <ul className="weread-checklist">
                        {CHECKLIST.map((item) => (
                            <li key={item} className="weread-checklist__item">
                                <span className="weread-checklist__dot" aria-hidden="true"/>
                                {item}
                            </li>
                        ))}
                    </ul>
                </section>

                <section className="weread-card">
                    <h2 className="weread-card__title">主题探针</h2>
                    <div className="weread-swatches">
                        <span className="weread-swatch weread-swatch--bg">背景</span>
                        <span className="weread-swatch weread-swatch--surface">Surface</span>
                        <span className="weread-swatch weread-swatch--primary">主色</span>
                        <span className="weread-swatch weread-swatch--error">警示</span>
                    </div>
                    <p className="weread-card__desc">
                        这四个色块全部取自 <code>--b3-theme-*</code>，若切换主题后颜色变化，说明变量映射正确。
                    </p>
                </section>
            </main>
        </div>
    );
}
