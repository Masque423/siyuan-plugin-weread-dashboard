declare module "*.scss" {
    const content: Record<string, string>;
    export default content;
}

/** 上游把 styles.css 当纯文本注入 <style>，构建侧用 asset/source 导出字符串 */
declare module "*.css" {
    const content: string;
    export default content;
}
