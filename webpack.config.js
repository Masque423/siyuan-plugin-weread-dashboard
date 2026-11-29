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
        resolve: {
            extensions: [".ts", ".tsx", ".js", ".json"],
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
