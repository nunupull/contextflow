# 安全策略 / Security Policy

## 支持的版本

我们仅为当前最新的 `main` 分支及最新发布的修订版本提供安全修复。

## 报告安全漏洞

如果您发现了安全问题（例如潜在的 XSS、DOM 注入、提示词注入绕过、权限越界或敏感信息暴露），请勿在公开 Issue 中直接披露利用细节。

请通过 GitHub Security Advisories（仓库页面 `Security -> Advisories -> Report a vulnerability`）提交私密报告，并尽量附带：

1. 受影响的扩展版本号与浏览器版本；
2. 最小复现 HTML 样例或操作步骤；
3. 预期行为与实际影响范围。

我们会在确认复现后优先修复并在新版本发布说明中致谢（除非报告者要求匿名）。

## 安全设计原则

- 译文重建采用纯 DOM API（`createDocumentFragment` / `createTextNode` / `cloneNode`），不向页面执行不安全的 `innerHTML` 赋值，兼容严格 CSP 与 Trusted Types 页面。
- 所有发版均经过自动化密钥与敏感路径脱敏扫描（`npm run verify:release`）。
