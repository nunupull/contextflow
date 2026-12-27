<div align="center">
  <img src="public/icon/128.png" width="72" height="72" alt="">
  <h1>ContextFlow</h1>
  <p>结合全文语境进行双语网页翻译的 Chrome / Edge 扩展，内置点词词典、原位词义标注与本地生词本。</p>
  <p><a href="./README.en.md">English</a> · <a href="https://nunupull.github.io/contextflow/">在线交互预览</a> · <a href="https://github.com/nunupull/contextflow/releases">下载预构建包</a> · <a href="./llms.txt">llms.txt</a> · <a href="#为什么做这个项目">为什么做这个项目</a> · <a href="#快速安装">快速安装</a> · <a href="#支持的接口">支持的接口</a></p>
</div>

<table>
  <tr>
    <th width="50%">翻译前 · 含数学公式与交互选项卡片的原页</th>
    <th width="50%">翻译后 · 双语对照、公式保留与原位词义标注</th>
  </tr>
  <tr>
    <td><a href="docs/images/before-stem-cards.png"><img src="docs/images/before-stem-cards.png" alt="翻译前界面：包含行内与独立数学公式、短题干输入框及底部可点击专题选择卡片的英文页面"></a></td>
    <td><a href="docs/images/after-stem-cards.png"><img src="docs/images/after-stem-cards.png" alt="翻译后界面：完整保留所有数学公式与输入框交互，题干与选项卡片均生成双语对照，已查单词旁带有简短中文词义标注"></a></td>
  </tr>
  <tr>
    <th width="50%">长文阅读 · 单击查词与当前语境释义</th>
    <th width="50%">本地生词本 · 阅读原句记录、闪卡与多格式导出</th>
  </tr>
  <tr>
    <td><a href="docs/images/click-word-dictionary.png"><img src="docs/images/click-word-dictionary.png" alt="长文双语对照界面中单击单词弹出词典卡，同时显示音标发音、双解词典与结合本文语境的确切词义"></a></td>
    <td><a href="docs/images/wordbook.png"><img src="docs/images/wordbook.png" alt="生词本页面，展示音标发音、本文语境释义、双解词典、阅读原句记录及多格式导出按钮"></a></td>
  </tr>
</table>

上图来自扩展实际运行界面。

## 为什么做这个项目

长期在浏览器里读英文深度长文（如人文社科评论、学术综述、工程文档）的人，通常会同时打开两三款工具，但体验依然割裂：

1. **普通双语翻译缺少整篇文章的上下文记忆。** 浏览器自带翻译会直接覆盖原文，无法对照；而常规逐段翻译模式下，模型每次只看到零散的几句话，像哲学文章里的 `agency`、技术文档里的特定概念，在开头和结尾常常被翻成不同的中文词。
2. **主流商业插件把「体裁专家 + 全文语境精翻」锁在订阅付费墙内。** 即便用户已经自己申请并填写了 DeepSeek 或 OpenAI 的 API Key，很多插件依然不允许免费开启全文上下文关联能力；同时为了覆盖更多场景，把视频字幕、PDF、悬浮广告入口全部塞进同一个面板，常驻气泡和侧边大图标还容易遮挡网页排版。
3. **「读文章」和「查词记单词」被拆在两个互不相通的插件里。** 遇到想确认用法的生词，需要再装一个划词词典插件；查完关掉弹窗后页面上没有任何阅读痕迹，生词本里也只记了一个孤零零的单词，事后复习时完全想不起来当初是在哪篇文章、哪句话里遇到的。

ContextFlow 存在的意义，是面向外刊与专业资料阅读者，把**「结合全文语境的双语对照阅读 → 顺手单击查词并在原词旁留下语境词义痕迹 → 自动连同原句出处沉淀到本地生词本复习」**收敛进一个职责单一、界面克制的扩展里：完全使用你自己的 API Key 本地直连，不设会员锁，也不混入任何与网页阅读无关的冗余模块。

### 与常见方案的对比

| 对比维度 | 浏览器自带网页翻译 | 主流商业双语翻译扩展 | 独立划词词典 / 生词扩展 | ContextFlow |
| --- | --- | --- | --- | --- |
| 全文主题理解与跨段术语统一 | 整页机翻，直接覆盖原文 | 通常属于付费会员独占功能，自带密钥亦受限 | 仅针对单词或单句，不做整页上下文统合 | 自有 API Key 直接开启全文主题与术语锁定，并固定提示词前缀利用接口缓存省费 |
| 专业体裁适配 | 统一通用模型 | 内置领域专家（部分绑定会员） | 无体裁区分 | 内置人文社科、编程技术、学术论文等 18 类提示词，支持按域名自定义规则 |
| 阅读中查词与原位留痕 | 不支持 | 多数仅提供整句划词翻译，无权威双解与生词本 | 查词弹窗关闭后无痕迹，或自动满屏标出所有生词干扰视线 | 单击目标词弹出柯林斯/有道双解与本句确切词义，仅在查过的词旁留下简短词义痕迹 |
| 生词本与语境复习 | 无 | 无或仅基础收藏 | 常只记录单词本身，脱离文章上下文 | 自动记录查词频次、原句双语快照与文章链接，内置正反面闪卡并支持导出 Anki / Markdown |
| 复杂排版与现代 Web 应用兼容 | 易破坏代码或公式文本 | 偶有漏翻交互式选项卡片 | 不涉及整页排版 | 保留超链接、首字下沉、行内代码与数学公式，支持控制台可点击选择卡片及严格 CSP 页面 |
| 界面打扰程度 | 地址栏入口 | 常驻进度条或较大侧边图标，功能入口繁杂 | 常驻浮标 | 只做网页阅读，底部进度提示 2 秒自动隐身，侧边「译」按钮默认贴边半隐且可点 `×` 直接关闭 |

## 可以做什么

- **全文语境双语翻译。** 翻译整页前先提取文章主题和专有名词表，减少长文前后译名不一致的情况。分段请求复用固定的系统提示词前缀，便于命中各家大模型接口的提示词缓存。内置人文社科、编程技术、学术论文、新闻、财经等常见体裁提示词，也可按域名绑定自定义提示词。
- **保留原有排版与公式。** 保留段落内的超链接、斜体、加粗、行内代码和数学公式，跳过独立代码块。支持在「双语对照」与「仅看译文」之间切换，提供左线对照、无边框段落、虚线标注和悬停显字四种译文样式，可随时按 `Alt+A` 还原原文。
- **点词词典与原位词义留痕。** 点击外文单词可查看柯林斯/有道双解词典、英美音标、发音以及结合当前句子的释义，并可在原词旁留下简短中文词义标注（可选行内标签或词顶小字样式），自动归入本地生词本。选中词组或长句时可呼出划词翻译浮层。
- **本地生词本与复习导出。** 自动记录每次查词所在的原句、对应译文、网页标题与链接，统计重复查词次数。支持关键词检索、重点标星、已掌握标记与正反面闪卡复习，可导出为 Anki 制表符文件（`.tsv`）、Markdown（`.md`）、Excel 兼容的 `.csv` 或 `.json` 备份。

## 快速安装

适用于新版 **Chrome** 或 **Microsoft Edge**（Manifest V3）。

### 方式一：直接下载预构建包（无需安装 Node.js）

1. 前往 [GitHub Releases](https://github.com/nunupull/contextflow/releases) 下载最新版本的 `contextflow-v1.0.1-chrome-mv3.zip`（或对应版本的 `*-chrome-mv3.zip`），解压到本地任意目录。
2. 在 Chrome 地址栏打开 `chrome://extensions`（Edge 打开 `edge://extensions`），开启右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择刚才解压出的目录（该目录下直接包含 `manifest.json`）即可完成安装。

### 方式二：从源码构建

本地构建需要安装 Node.js 22.12 或更高版本（推荐 Node.js 24 LTS）。

1. 克隆仓库并执行构建：

```bash
git clone https://github.com/nunupull/contextflow.git
cd contextflow
npm ci && npm run build
```

2. 在 Chrome 地址栏打开 `chrome://extensions`（Edge 打开 `edge://extensions`），开启右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择仓库下构建生成的 **`.output/chrome-mv3`** 文件夹。

### 配置密钥与开始翻译

1. 点击浏览器工具栏中的扩展图标，填入所用模型接口的 API Key（默认选中 DeepSeek，连接本机 Ollama 时无需填写密钥）并保存。
2. 打开外文网页，按快捷键 `Alt+A`、点击弹窗中的「翻译当前网页」，或移至页面右侧边缘点击自动收拢的「译」侧边按钮（悬停后也可点左上角 `×` 隐藏该按钮）即可开始翻译。安装前已打开的旧标签页无需手动刷新。

## 支持的接口

扩展本身不附带后端服务，需要在设置中填写自己的接口密钥或连接本机模型。可在「扩展设置 -> 翻译服务」中切换接口、修改模型名称并测试连通性。

| 接口服务 | 默认地址 | 预置模型示例 | 说明 |
| --- | --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-flash`, `deepseek-v4-pro` | OpenAI 兼容格式，支持服务端前缀缓存与关闭冗余思考链 |
| OpenAI | `https://api.openai.com/v1` | `gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`, `gpt-5.4-mini` | OpenAI 官方接口，自动适配 `max_completion_tokens` 与 `cached_tokens` 统计 |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-helium`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.5-flash-lite` | Gemini 原生接口，默认最小化思考延迟以加快响应 |
| Anthropic Claude | `https://api.anthropic.com/v1` | `claude-haiku-5-5`, `claude-sonnet-5-6`, `claude-opus-5-6` | Anthropic Messages 接口，请求附带临时缓存标记 |
| 硅基流动 SiliconFlow | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V4.1-Flash`, `deepseek-ai/DeepSeek-V4-Pro`, `Qwen/Qwen3.8-27B`, `zai-org/GLM-5.3-Flash` | OpenAI 兼容格式 |
| Groq | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, `llama-3.3-70b-versatile` | OpenAI 兼容格式 |
| Ollama（本地） | `http://127.0.0.1:11434/v1` | `qwen3.5:9b`, `qwen3.8:27b`, `qwen4:35b-a3b`, `gemma3:12b` | 连接本机模型服务，无需填写 API Key |
| 自定义 OpenAI 兼容 | 用户自行填写 | 任意模型名 | 适用于 OpenRouter、LiteLLM、vLLM 等兼容接口，自动协商参数字段 |

## 常见问题

| 情况 | 处理方式 |
| --- | --- |
| 按 `Alt+A` 没有反应 | 快捷键可能与系统或其他扩展冲突，可在 `chrome://extensions/shortcuts`（或 `edge://extensions/shortcuts`）中重新指定。浏览器内置页面（`chrome://`、`edge://`、扩展商店页）受浏览器限制无法注入脚本。 |
| 连接本机 Ollama 报错 | 浏览器扩展请求带有 `chrome-extension://` 来源头，启动 Ollama 前请设置环境变量 `OLLAMA_ORIGINS=*` 并重启 Ollama 服务。 |
| 接口提示 401 / 429 或超时 | 在扩展设置页点击「测试连接」，检查密钥、接口地址和模型名称是否正确；若遇到接口限流或长文耗时较久，可换用响应更快的轻量模型。 |
| 单击单词未弹出词典卡 | 在弹窗或设置页「排版与交互」中确认点词查词已开启。页面上的超链接、按钮、输入框与代码块默认不触发单击查词，以免影响正常页面操作。 |
| 想强制刷新已缓存的译文 | 已译段落会按模型、提示词与当前文章语境指纹缓存在本地以便重读时复用。若想强制重新生成同一语境下的译文，可在设置页「缓存与用量」中清空翻译缓存后重新翻译。 |

## 数据如何处理

接口密钥、自定义提示词与界面偏好保存在浏览器的 `chrome.storage.local` 中；文章译文缓存、查词记录与生词本保存在本机 `IndexedDB` 中。触发翻译时，扩展读取当前页面正文文本，并由浏览器后台脚本直接发往你所配置的模型接口，不经过任何第三方中转服务器。点词查词时，基础词典释义与发音请求公开词典接口（有道词典 / Free Dictionary API），当前句子的语境释义发往你配置的模型接口。

## 从源码构建

项目基于 [WXT](https://wxt.dev/)、React 19 与 TypeScript 构建。`entrypoints/` 存放 MV3 后台脚本（`background.ts`）、页面内容脚本（`webpage.content/`）、工具栏弹窗（`popup/`）和设置与生词本页面（`options/`）。`src/core/` 包含正文段落扫描、行内标签保护与还原、体裁识别、术语提取、分段翻译和生词本导出逻辑；`src/providers/` 为各家大模型与词典接口适配层；`src/storage/` 封装本地配置与 `IndexedDB` 存储；`tests/` 包含 Vitest 单元测试和基于本地模拟服务的 Playwright 端到端检查。

在仓库根目录使用 Node.js 22.12 或更高版本（推荐 Node.js 24 LTS）运行以下命令：

```bash
# 类型检查
npm run typecheck

# 运行单元测试
npm test

# 构建 Chrome / Edge MV3 扩展包（输出到 .output/chrome-mv3）
npm run build

# 运行 Playwright 端到端检查（需先完成构建）
node tests/e2e/verify.mjs
```

## 协同工作流工具

本项目属于一套职责单一、本地优先、基于开放明文格式（`.md`、`.tsv`、`.srt`、`.pdf`、`.canvas`）衔接的个人阅读与写作工具链（完整总索引见 [nunupull.github.io](https://nunupull.github.io/)）：

| 使用场景 | 项目 | 衔接方式 |
| --- | --- | --- |
| 在线外文网页精读 | **ContextFlow**（本仓库） | 全文语境双语翻译、公式保留、单击原位留痕与本地生词本（导出 `.tsv` / `.md`） |
| 观看外语公开课与访谈 | [SubFlow](https://github.com/nunupull/subflow) | 无字幕视频实时转写、碎轴自动字幕按句意重断句与本地音视频多格式字幕导出 |
| 打印或平板批注外刊 | [Foreign Press PDF](https://github.com/nunupull/foreign-press-pdf) | 将英文长文排成带当页对齐词汇栏、结构图与长难句解析的双语 LaTeX 精读讲义 |
| 纸质文献与板书离线光学扫描 | [OrthoScan](https://github.com/nunupull/ortho-scan) | 零依赖物理光学三维透视寻边、曲面书脊展平、泊松消影与光谱分墨，直出 `~34 KB/页` 可检索 MRC PDF |
| 文献摘录、白板理结构与长文成稿 | [Cure](https://github.com/nunupull/cure) | 基于本机 `node:sqlite` 与 Yjs 的二维白板与连续长文双向同步写作应用 |
| 桌面耳机声学调音与盲测 | [Meteor Studio](https://github.com/nunupull/meteor-studio) | 32 段双精度 PEQ、响度对齐盲测与 Equalizer APO 全局桥接工具 |

## 许可证

项目源码采用 [MIT 许可证](LICENSE)。
