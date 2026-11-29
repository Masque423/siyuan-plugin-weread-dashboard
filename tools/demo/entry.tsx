/**
 * demo 构建的入口：只渲染面板，不依赖思源运行时。
 */

import {createRoot} from "react-dom/client";
import {WereadPanel} from "../../src/client/entry.js";
import {injectStyles} from "../../src/client/styles.js";
import "../../src/index.scss";

injectStyles();

const root = document.getElementById("root");
if (root) {
    createRoot(root).render(<WereadPanel />);
}
