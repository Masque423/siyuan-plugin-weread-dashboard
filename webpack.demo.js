/**
 * demo 构建：把 client/api.ts 换成假数据版本，输出到 /tmp/weread-demo。
 * 仅用于生成文档截图，不参与插件打包。
 */

const path = require("path");
const {EsbuildPlugin} = require("esbuild-loader");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");

const root = __dirname;
const outDir = "/tmp/weread-demo";

module.exports = {
    mode: "development",
    devtool: false,
    entry: {demo: "./tools/demo/entry.tsx"},
    output: {path: outDir, filename: "[name].js", clean: false},
    resolve: {
        extensions: [".ts", ".tsx", ".js", ".json"],
        extensionAlias: {".js": [".ts", ".tsx", ".js"]},
        alias: {
            // 面板里所有组件都以 './api.js' 引入数据层，统一换成假数据
            "./api.js": path.resolve(root, "tools/demo/mockApi.ts"),
            "siyuan": path.resolve(root, "tools/demo/siyuanMock.ts"),
        },
    },
    module: {
        rules: [
            {
                test: /\.tsx?$/,
                include: [path.resolve(root, "src"), path.resolve(root, "tools")],
                use: [{loader: "esbuild-loader", options: {target: "es2022", jsx: "automatic"}}],
            },
            {test: /\.css$/, include: [path.resolve(root, "src")], type: "asset/source"},
            {
                test: /\.scss$/,
                include: [path.resolve(root, "src")],
                use: [MiniCssExtractPlugin.loader, "css-loader", "sass-loader"],
            },
        ],
    },
    optimization: {minimize: false, minimizer: [new EsbuildPlugin()]},
    plugins: [new MiniCssExtractPlugin({filename: "[name].css"})],
};
