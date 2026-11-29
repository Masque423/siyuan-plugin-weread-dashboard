const path = require("path");
const fs = require("fs");
const webpack = require("webpack");
const {EsbuildPlugin} = require("esbuild-loader");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const CopyPlugin = require("copy-webpack-plugin");
const ZipPlugin = require("zip-webpack-plugin");
const pluginManifest = require("./plugin.json");

const root = __dirname;

const packageImagePatterns = ["icon", "preview"]
    .map((field) => pluginManifest[field])
    .filter((fileName) => fileName && fs.existsSync(path.resolve(root, fileName)))
    .map((fileName) => ({from: fileName, to: "./dist/"}));

module.exports = (env, argv) => {
    const production = argv.mode === "production";
    const plugins = [
        new MiniCssExtractPlugin({
            filename: production ? "dist/index.css" : "index.css",
        }),
    ];

    if (production) {
        plugins.push(
            new webpack.BannerPlugin({
                banner: () => fs.readFileSync(path.resolve(root, "LICENSE")).toString(),
            }),
        );
        plugins.push(
            new CopyPlugin({
                patterns: [
                    ...packageImagePatterns,
                    {from: "README.md", to: "./dist/", noErrorOnMissing: true},
                    // README 里引用的截图，一起带上，安装后看文档不会出现裂图
                    {from: "docs/", to: "./dist/docs/", noErrorOnMissing: true},
                    {from: "plugin.json", to: "./dist/"},
                    {from: "src/i18n/", to: "./dist/i18n/"},
                ],
            }),
        );
        plugins.push(
            new ZipPlugin({
                filename: "package.zip",
                algorithm: "gzip",
                include: [/dist/],
                pathMapper: (assetPath) => assetPath.replace("dist/", ""),
            }),
        );
    } else {
        // 开发模式：产物直接落在项目根目录，思源里用软链接指向本目录即可热更新
        plugins.push(
            new CopyPlugin({
                patterns: [{from: "src/i18n/", to: "./i18n/"}],
            }),
        );
    }

    return {
        mode: argv.mode || "development",
        watch: !production,
        devtool: production ? false : "eval-source-map",
        output: {
            filename: "[name].js",
            path: root,
            // 直接导出 default（插件类本身），与思源插件加载器约定一致
            library: {type: "commonjs2", export: "default"},
        },
        externals: {
            siyuan: "siyuan",
        },
        entry: {
            [production ? "dist/index" : "index"]: "./src/index.tsx",
        },
        optimization: {
            minimize: production,
            minimizer: [new EsbuildPlugin()],
        },
        // 插件包从本地加载，不经过网络传输，webpack 的体积告警在这里没有意义
        performance: {hints: false},
        resolve: {
            extensions: [".ts", ".tsx", ".js", ".json"],
            // 上游源码内部统一写 `./entry.js` 这种 ESM 风格相对导入，
            // 实际文件是 .ts/.tsx，这里做扩展名映射，保持源码零改动。
            extensionAlias: {
                ".js": [".ts", ".tsx", ".js"],
            },
        },
        module: {
            rules: [
                {
                    test: /\.tsx?$/,
                    include: [path.resolve(root, "src")],
                    use: [
                        {
                            loader: "esbuild-loader",
                            options: {
                                target: "es2020",
                                jsx: "automatic",
                            },
                        },
                    ],
                },
                {
                    test: /\.css$/,
                    include: [path.resolve(root, "src")],
                    // client/styles.css 由 client/styles.ts 以字符串形式注入 <style>，
                    // 因此这里按原始文本导出，而不是走 css-loader 打包。
                    type: "asset/source",
                },
                {
                    test: /\.scss$/,
                    include: [path.resolve(root, "src")],
                    use: [
                        MiniCssExtractPlugin.loader,
                        "css-loader",
                        "sass-loader",
                    ],
                },
            ],
        },
        plugins,
    };
};
