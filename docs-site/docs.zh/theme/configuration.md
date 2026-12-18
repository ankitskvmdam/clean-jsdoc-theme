---
title: 配置
group: Using the Theme
order: 4
---

# 配置

每个主题选项都位于 `jsdoc.json` 中的 `opts` 之下（对于 TypeDoc，则位于
`typedoc.json` 中的 `cleanJsdocTheme` 块之下——参见下方的 JSDoc vs
TypeDoc）。构建的其余部分如何设置，请参阅
[JSDoc Getting Started](/theme/jsdoc-getting-started) 和 [TypeDoc Getting
Started](/theme/typedoc-getting-started)；本页记录的是主题自身的选项。

下方每个选项都以选项卡形式展示了两种工具的代码片段——选择与你的设置相匹配的那一个即可。

> [!WARNING]
> 拼写错误的选项默认只会**警告**（并附带“did you mean?”提示）——构建会继续进行。
> 在 JSDoc 中，这指与主题选项名相近的名字（`opts` 与 JSDoc 及其插件共用，因此其他
> 未知键不会提示）；在 TypeDoc 中，指 `cleanJsdocTheme` 里的任何未知键。将
> [`strict`](#strict) 设为启用，可把选项警告变为会使构建失败的错误。

> [!TIP]
> 没有看到这里记录的某个选项？请确保你使用的是主题的**最新版本**——新选项会定期发布，
> 构建中缺少某个选项通常意味着已安装的版本早于该选项。

## JSDoc vs TypeDoc

本页的每个选项对于两种工具都是相同的——只是**放置位置**
不同。在 JSDoc 中，主题选项位于 `opts` 之下；在 TypeDoc 中，则位于
`cleanJsdocTheme` 之下。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)" value="JSDoc (jsdoc.json)">

主题选项位于 **`opts`** 之下，与 JSDoc 自身的选项并列：

```json5
{
  source: { include: ["./src", "./README.md"] },
  plugins: ["plugins/markdown"],
  opts: {
    destination: "dist",
    recurse: true,
    template: "node_modules/clean-jsdoc-theme/dist",
    // ↓ theme options
    siteName: "My Library",
    sectionOrder: ["Getting Started", "Classes", "Modules"],
    clubSidebarItems: true,
    copyPage: { enabled: true, actions: ["copy", "view", "claude"] },
  },
}
```

</tab>

<tab label="TypeDoc (typedoc.json)" value="TypeDoc (typedoc.json)">

主题作为插件加载，并被选作一种输出；它的选项位于
**`cleanJsdocTheme`** 之下：

```json5
{
  entryPoints: ["src/index.ts"],
  plugin: ["@clean-jsdoc-theme/typedoc"],
  outputs: [{ name: "clean-jsdoc-theme", path: "dist" }],
  // ↓ theme options
  cleanJsdocTheme: {
    siteName: "My Library",
    sectionOrder: ["Getting Started", "Classes", "Modules"],
    clubSidebarItems: true,
    copyPage: { enabled: true, actions: ["copy", "view", "claude"] },
  },
}
```

</tab>

</tabs>

选项名称和取值是完全相同的——只是命名空间不同：
**`opts`**（JSDoc）与 **`cleanJsdocTheme`**（TypeDoc）。有一个例外：
[`outputSourceFiles`](#outputsourcefiles) 和
[`sourceLinkToComment`](#sourcelinktocomment) 这两个选项位于 JSDoc 的
`templates.default` 之下，且仅 JSDoc 可用。

## 站点与标识

### `siteName`

页眉中显示的标题——可以是纯文本，也可以是一张 logo 图片。

**预期值：** 一个字符串，或一个 logo 集合对象。logo 集合的键都是
字符串：`light` 和 `dark` 是各主题下使用的 logo URL（或本地路径），`default`
是未提供主题专属 logo 时的回退值，而 `alt` 是图片加载失败时显示的文本（也会被屏幕阅读器读取）。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { siteName: "My Library" }
// or a logo that swaps with the theme:
opts: {
  siteName: {
    light: "./assets/logo.svg",
    dark: "./assets/logo-dark.svg",
    alt: "My Library",
  },
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { siteName: "My Library" }
// or a logo that swaps with the theme:
cleanJsdocTheme: {
  siteName: {
    light: "./assets/logo.svg",
    dark: "./assets/logo-dark.svg",
    alt: "My Library",
  },
}
```

</tab>

</tabs>

默认值为你的包的 `name`。

### `basePath`

渲染器为每个内部链接和资源添加前缀的站点根路径——当站点托管在
某个子路径而非域名根目录下时，请设置它。

**预期值：** 一个字符串路径。默认值为 `""`（在根目录提供服务）。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { basePath: "/my-library" } // served at example.com/my-library/
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { basePath: "/my-library" } // served at example.com/my-library/
```

</tab>

</tabs>

### `siteUrl`

你站点的公开 base URL。设置后，构建会在 output root 生成一个
**`sitemap.xml`**——每个页面一条记录（不含隐藏的 source-viewer 页面）——你可以
将它提交给搜索引擎，或在 `robots.txt` 中引用。不设置则不生成 sitemap。

**预期值：** 一个绝对的 `http(s)` URL。每个页面的 URL 只使用它的 **origin**；
部署子路径来自 [`basePath`](#basepath)，因此两者绝不会重复计入——无论是裸 origin
(`https://example.com`)，还是 path 恰好等于你 `basePath` 的完整 URL
(`https://example.com/my-library`)，都会生成相同且正确的 `<loc>` 条目。不需要
sitemap 时省略它（默认）。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { siteUrl: "https://example.com", basePath: "/my-library" }
// → 生成包含 https://example.com/my-library/… URL 的 sitemap.xml
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { siteUrl: "https://example.com", basePath: "/my-library" }
```

</tab>

</tabs>

### `llmsTxt`

在 output root 生成一个 [llms.txt](https://llmstxt.org) 索引——LLM 与 AI 爬虫用它
来发现你的文档。每条记录链接到页面的 **companion Markdown**
(`<page>/index.md`)，而不是 HTML，因此模型取到的是干净的正文，而不必解析你的
布局。另一个文件 **`llms-full.txt`** 会把所有页面拼接起来，便于一次性摄取。

**预期值：** `true`（`{ full: true, api: true }` 的简写）或一个对象：

| Key | Default | 作用 |
| --- | --- | --- |
| `full` | `true` | 同时生成 `llms-full.txt`。API 站点很大时设为 `false`——它会拼接每个页面，体积可能达到数 MB。 |
| `api` | `true` | 如何处理生成的 API 页面。`true` 带描述列出，并把正文写入 `llms-full.txt`；`'index'` 仅作为索引列出（不带描述）并省略正文；`false` 则从两个文件中都排除。 |

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { siteUrl: "https://example.com", llmsTxt: true }
// → output root 下生成 llms.txt + llms-full.txt
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { siteUrl: "https://example.com", llmsTxt: { api: "index" } }
// → API 页面不带描述；llms-full.txt 只保留正文页面
```

</tab>

</tabs>

> [!WARNING]
> **必须设置 [`siteUrl`](#siteurl)。** `llms.txt` 会被单独抓取，因此其中每个链接
> 都必须是绝对 URL。没有可用的 site URL 时，构建会打印一条警告且不生成任何文件——
> 配合 [`strict`](#strict) 则直接失败。TypeDoc 用户也可以改为设置 TypeDoc 自带的
> `hostedBaseUrl`；两者都设置时以 `cleanJsdocTheme.siteUrl` 为准，并给出警告。

各 section 与你的 sidebar 分组一致，source-file 查看页永远不会被列出。渲染失败的页面
会带 warning 被跳过，并像 sitemap 一样不出现在这两个文件中。在本地化
构建中，每个 locale 都会得到带该 locale URL 的 `llms.txt`。

### `favicon`

一个指向 favicon 图片的路径。桥接器会把它复制为一个带内容哈希的
`_assets/` 资源，并向每个页面的 `<head>` 中输出一个 `<link rel="icon">`（其
`type` 由扩展名派生 —— `.svg` → `image/svg+xml`）。

**预期值：** 一个文件路径字符串（`.svg`、`.png`、`.ico`……），相对于工作
目录。省略 → 不输出 favicon 链接。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { favicon: "./assets/logo-small.svg" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { favicon: "./assets/logo-small.svg" }
```

</tab>

</tabs>

> [!TIP]
> **SVG** favicon 需要这个选项 —— 浏览器只会自动发现根目录下的
> `favicon.ico`，绝不会自动发现 SVG。一个 SVG 图标还可以通过其内部的
> `@media (prefers-color-scheme: dark)` block 来适配浅色/深色。

## 内容来源

### `readme`

一个被渲染为站点**主页**的 Markdown 文件。

**预期值：** 一个路径字符串。（根目录下的 `docs/index.md` 会覆盖它——参见
[`docs`](#docs)。）

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { readme: "./README.md" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
// JSDoc only. TypeDoc reads its own top-level `readme` option — set that
// instead. (`cleanJsdocTheme.readme` is ignored with a warning.)
```

</tab>

</tabs>

### `docs`

一个存放手写 Markdown/HTML 指南的目录，会被渲染为正文页面。
文件夹布局决定了每个页面的 URL 和侧边栏分组；每个文件的 YAML
frontmatter（`title`、`group`、`order`、`slug`、`hidden`）会覆盖
默认值，而根目录下的 `index.md` 会成为主页。

**预期值：** 一个路径字符串（一个目录）。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { docs: "./docs" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { docs: "./docs" }
```

</tab>

</tabs>

### `docGroups`

侧边栏中顶层**文档**分组的显示顺序。

**预期值：** 一个由分组标签字符串组成的数组。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { docGroups: ["Getting Started", "Guides"] }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { docGroups: ["Getting Started", "Guides"] }
```

</tab>

</tabs>

> [!TIP]
> 你正在浏览的这个站点本身就是用 `docs` 和 `docGroups` 选项构建的——它的指南
> 都是普通的 Markdown 文件，被分组到你此刻浏览的侧边栏各节中。
> 想构建类似的东西？浏览源代码：
> [docs-site on GitHub](https://github.com/ankitskvmdam/clean-jsdoc-theme/tree/master/docs-site)。

### `defaultDocGroup`

当一个文档未声明任何分组（既没有 frontmatter `group`，
也没有可读取为人类可读形式的文件夹）时所归入的分组标签。

**预期值：** 一个单独的字符串。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { defaultDocGroup: "Docs" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { defaultDocGroup: "Docs" }
```

</tab>

</tabs>

### `tutorials`

JSDoc 的 `--tutorials` 目录。每个教程都会成为一个指南页面，在侧边栏中
归入“Tutorials”分组。

**预期值：** 一个路径字符串（一个目录）。等同于 JSDoc 的 `-u` 标志。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { tutorials: "./tutorials" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
// JSDoc only. Under TypeDoc, use `projectDocuments` or `cleanJsdocTheme.docs`.
// (`cleanJsdocTheme.tutorials` is ignored with a warning.)
```

</tab>

</tabs>

## 侧边栏与导航

### `sectionOrder`

**所有**顶层侧边栏分节的顺序——既包括你的文档/类别分组，
也包括 API 类型标签（Classes、Modules……）。列出的标签按给定
顺序排在最前；任何被你省略的内容都会追加在其后。

**预期值：** 一个由分节标签字符串组成的数组。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { sectionOrder: ["Getting Started", "Guides", "Classes", "Modules"] }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
// 可接受，但在 TypeDoc 下没有效果 —— 见下方 note。
cleanJsdocTheme: { sectionOrder: ["Getting Started", "Guides", "Classes", "Modules"] }
```

</tab>

</tabs>

> [!NOTE]
> 在 **JSDoc** 下，`sectionOrder` 排序 doc/tutorial 分组以及 API kind
> sections。在 **TypeDoc** 下它**完全没有效果** —— 那个侧边栏是一种
> module/folder 层级结构，有其自身固定的顺序，其中的 doc 分组由
> [`docGroups`](#docgroups) 排序，而非 `sectionOrder`。见
> [TypeDoc flavor](/guides/structure-your-sidebar#typedoc-flavor)。

标签按书写原样精确匹配——区分大小写，并且使用英文（section 标签不会被翻译）。在
**JSDoc** 下，不指向任何 section 的标签——既不是内置的 kind 标签，也不是本次构建中的
`@category` 或 doc 分组——会被报告；若有相近的名称，还会附带 "did you mean" 提示
（`Clases` → `Classes`）。本次构建中没有页面的内置标签（如 `Events` 或 `Externals`）
没有问题，v4 的 `Global` 仍会被当作 `Globals`。开启 [`strict`](#strict) 时，该报告会
导致构建失败。在 TypeDoc 下不做任何检查，因为该选项在那里不起作用。在本地化构建中，
请让每个文档的 `group` 在所有 locale 中保持一致（见[本地化你的文档](/guides/localize-your-docs)）；
若某个 locale 的 overlay 改了分组名，列出的标签会在该 locale 中被报告为不匹配。

### `clubSidebarItems`

将相关条目（例如一个模块及其成员）归并到一个共享、
可折叠的父项之下，按第一个 `/` 之前的路径段进行分组。

**预期值：** 一个布尔值。默认值为 `false`。

> [!NOTE]
> `clubSidebarItems` 对 TypeDoc API 树没有任何效果。见
> [TypeDoc flavor](/guides/structure-your-sidebar#typedoc-flavor)。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { clubSidebarItems: true }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { clubSidebarItems: true }
```

</tab>

</tabs>

### `collapsibleSidebarSections`

让顶层侧边栏分节可折叠——每个分节标题都会变成一个可展开/折叠其条目的开关。
分节默认**展开**；访客的折叠/展开状态会按访客各自持久化保存在 `localStorage` 中。

**预期值：** `true`（或省略）→ 每个顶层分节都可折叠（**默认**）；`false` →
都不可折叠；一个 `string[]` → 仅列出的分节标签，进行**精确且区分大小写**的
匹配（`'Class'` 与 `'Classes'` **不**匹配）。这些标签就是渲染出的分节标题：
复数形式的类型标签（`Classes`、`Namespaces`、`Interfaces`、`Modules`、
`Typedefs`/`Type Aliases`、`Enumerations`、`Functions`、`Variables`、
`Globals`）、`@category` 的顶层片段、doc-group 标签、`Tutorials`，以及
`Source Files`。数组中若有条目未匹配到任何渲染出的分节，会打印一条构建警告，
列出实际可用的分节。

> [!NOTE]
> **没有函数形式**——该值在构建时被解析一次。与 `sectionOrder` /
> `clubSidebarItems` 不同，`collapsibleSidebarSections` 在 **JSDoc 和
> TypeDoc 下的行为完全一致**。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: {
  // all top-level sections collapsible (default if omitted)
  collapsibleSidebarSections: true,

  // …or only these (exact, case-sensitive labels):
  collapsibleSidebarSections: ["Namespaces", "Classes"],
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: {
  collapsibleSidebarSections: true,
  // …or only these (exact, case-sensitive labels):
  collapsibleSidebarSections: ["Namespaces", "Classes"],
}
```

</tab>

</tabs>

### `menu`

固定在侧边栏导航上方的自定义链接。

**预期值：** 一个由条目组成的数组。每个条目都是一个对象，包含 `title`、
一个 `link`（或 `href`）、一个可选的 `id`，以及一个可选的 `icon`——`lucide:<name>`
或 `simpleicons:<name>`，从 CDN 加载。还有两个可选字段用于控制链接呈现：`target`
（链接 target——外部链接默认为 `_blank`）和 `class`（合并到所渲染链接上的额外 CSS 类）。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: {
  menu: [
    { title: "Home", link: "/", icon: "lucide:home" },
    { title: "GitHub", link: "https://github.com/you/repo", icon: "simpleicons:github" },
    // 在同一标签页打开 + 加上自定义类以便通过 customCss 设置样式：
    { title: "Changelog", link: "/changelog", target: "_self", class: "menu-changelog" },
  ],
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: {
  menu: [
    { title: "Home", link: "/", icon: "lucide:home" },
    { title: "GitHub", link: "https://github.com/you/repo", icon: "simpleicons:github" },
    { title: "Changelog", link: "/changelog", target: "_self", class: "menu-changelog" },
  ],
}
```

</tab>

</tabs>

### `pageNav`

每个内容页面底部的“上一页/下一页”翻页器——两张卡片，按侧边栏阅读顺序
链接到相邻的页面。默认开启；源码查看器页面从不显示它。

**预期值：** 一个布尔值简写，或一个对象 `{ enabled }`。默认值为 `true`。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { pageNav: false }
// or the object form: opts: { pageNav: { enabled: false } }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { pageNav: false }
// or the object form: cleanJsdocTheme: { pageNav: { enabled: false } }
```

</tab>

</tabs>

## 外观与资源

### `fonts`

覆盖字体族。

**预期值：** 一个包含 `heading`、`body` 和/或 `mono` 的对象。`heading` 和
`body` 是 Google Fonts 字体族名称（会为你自动加载，并在构建时检查其是否存在）；
`mono` 是一个 CSS 字体栈。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: {
  fonts: { heading: "Fraunces", body: "Spline Sans", mono: "Spline Sans Mono" },
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: {
  fonts: { heading: "Fraunces", body: "Spline Sans", mono: "Spline Sans Mono" },
}
```

</tab>

</tabs>

### `colors` 和 `darkColors`

为主题重新配色。`colors` 是浅色模式调色板（同时也是 `:root`
默认值）；`darkColors` 是深色模式调色板，会在
`[data-theme="dark"]` 下输出。两者都会**按键**合并到内置调色板之上，因此你
可以只覆盖 `bg` 而保留其他所有默认值。

**预期值：** 一个包含以下任意键子集的对象，每个键的值都是一个 CSS 颜色字符串
（主题默认使用 [oklch](https://oklch.com)，但任何有效的 CSS 颜色都可以）：

| Key         | Role                                            |
| ----------- | ----------------------------------------------- |
| `bg`        | 页面背景                                        |
| `bgMuted`   | 弱化的表面（代码块、卡片、侧边栏）              |
| `fg`        | 正文文本                                        |
| `fgMuted`   | 次要 / 弱化文本                                 |
| `accent`    | 链接、聚焦环、主按钮                            |
| `accentFg`  | `accent` 背景上的文本/图标                      |
| `border`    | 细线和分隔线                                    |
| `codeHeaderBg`    | 代码块 header 条的背景                    |
| `codeHeaderFg`    | 代码块 header 标签文本                    |
| `codeHighlightBg` | 高亮代码行的背景（`@playground` / `highlight=`） |

这三个 `code*` 键为代码块的外壳配色 —— header 条（其背景 + `CODE`/文件名标签）
以及高亮行上的着色。它们在浅色下默认为一种中性的 `#f7f7f7` 等效色，在深色下
默认为提亮的灰色，因此你只需在匹配自定义调色板时才设置它们。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: {
  colors: { bg: "oklch(0.99 0.01 95)", accent: "oklch(0.55 0.2 250)" },
  darkColors: { bg: "oklch(0.18 0.01 250)", accent: "oklch(0.7 0.16 250)" },
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: {
  colors: { bg: "oklch(0.99 0.01 95)", accent: "oklch(0.55 0.2 250)" },
  darkColors: { bg: "oklch(0.18 0.01 250)", accent: "oklch(0.7 0.16 250)" },
}
```

</tab>

</tabs>

未知的键和非字符串值会被忽略。如果你完全省略 `darkColors`，
深色模式会回退到对 `colors` 进行合理的 bg/fg 互换。

### `shiki`

为 shiki 未内置的语言高亮代码块。`langs` 列出
[TextMate grammar](https://shiki.style/guide/load-lang) 文件（`.tmLanguage.json`）；
与某个 grammar 的 `name` 或其任一 `aliases` 匹配的代码块会用该 grammar 高亮。
`langAlias` 把额外的代码块名称映射到某个语言 id，可以是内置语言，也可以来自 `langs`。

**预期值：** 一个对象，包含可选的 `langs`（一个路径或路径数组，每个路径相对于运行
构建的目录）和 `langAlias`（`代码块名称 → 语言 id` 的对象）。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: {
  shiki: {
    langs: ["./grammars/mylang.tmLanguage.json"],
    langAlias: { ml: "mylang" },
  },
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: {
  shiki: {
    langs: ["./grammars/mylang.tmLanguage.json"],
    langAlias: { ml: "mylang" },
  },
}
```

</tab>

</tabs>

无法读取、缺少 `name`/`scopeName`，或 shiki 无法加载的 grammar 会被跳过并给出警告，
因此不会破坏未使用它的页面。指向未知语言的 alias 会被忽略并给出警告，其代码块按纯
文本显示。alias 可以指向其他 alias，也可以指向 shiki 的 `ansi` 和 `text`。`name`
中包含空格的 grammar 无法在代码块中直接使用，请为它添加 `aliases` 或一个
`langAlias` 条目。

### `scrollbar`

控制滚动条（页面以及任何可滚动面板，例如侧边栏或代码块）的呈现方式。

**预期值：** `"styled"`（默认）、`"visible"` 或 `"native"` 三者之一。

- `"styled"` —— 主题自带的细 themed overlay 滚动条，静止时不可见，仅在实际
  滚动或悬停时才绘制。
- `"visible"` —— 同样的细 themed 滚动条，但始终显示（不会在静止时隐藏）。
- `"native"` —— 不做任何滚动条样式处理 —— 使用浏览器自身、始终可见的滚动条。

默认的 overlay 在静止时会隐藏，这会导致在长页面中难以判断自己所在的位置
（[#281](https://github.com/ankitskvmdam/clean-jsdoc-theme/issues/281)）。如果
你希望滚动条始终保持可见，将 `scrollbar` 设置为 `"visible"` 或 `"native"`。该
选项在 **JSDoc 和 TypeDoc** 中均适用。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: {
  // "styled" (default) | "visible" | "native"
  scrollbar: "native",
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: {
  // "styled" (default) | "visible" | "native"
  scrollbar: "native",
}
```

</tab>

</tabs>

### `customCss` 和 `customJs`

注入到每个页面的内联 CSS/JS。自定义 CSS 在主题样式表**之后**加载
（因此会覆盖它）；自定义 JS **最后**运行。

**预期值：** 一个字符串。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { customCss: ".my-banner { color: rebeccapurple; }" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { customCss: ".my-banner { color: rebeccapurple; }" }
```

</tab>

</tabs>

### `customCssFile` 和 `customJsFile`

与上面相同，但从磁盘上的文件读取。桥接器会将每个文件复制为一个
带内容哈希的资源并链接它。

**预期值：** 一个路径字符串。
可以传入一个路径或路径数组；每个路径都相对于运行构建的目录解析。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { customCssFile: "./extra.css", customJsFile: "./extra.js" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { customCssFile: "./extra.css", customJsFile: "./extra.js" }
```

</tab>

</tabs>

### `hashCustomAssets`

自定义资源的文件名是否进行内容哈希（用于缓存失效）。设为
`false` 可保留稳定、未哈希的名称。不使用哈希时，内容不同但名称相同（不区分大小写）
的文件，例如 `css/extra.css` 和 `other/extra.css`，都会保留：按选项顺序，后面的
每个文件使用下一个可用的编号名称（`extra-1.css`、`extra-2.css`……），并且构建会发出
警告。重复列出的文件或内容完全相同的副本只写入一次。

**预期值：** 一个布尔值。默认值为 `true`。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { hashCustomAssets: false }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { hashCustomAssets: false }
```

</tab>

</tabs>

## LLM 与页面复制

### `copyPage`

每个页面的“复制页面”/“在 LLM 中打开”按钮（仅限内容页面）。

**预期值：** 一个布尔值简写，或一个对象 `{ enabled, actions }`，其中
`actions` 是 `copy`、`view`、`claude`、`chatgpt`、`perplexity` 中的任意若干项。默认
开启并包含所有 action。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { copyPage: { enabled: true, actions: ["copy", "view", "claude"] } }
// or simply: opts: { copyPage: false }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { copyPage: { enabled: true, actions: ["copy", "view", "claude"] } }
// or simply: cleanJsdocTheme: { copyPage: false }
```

</tab>

</tabs>

### `aiPrompt`

当一个页面通过“在……中打开”action 交给 LLM 时，在其前面附加的
自定义指令。

**预期值：** 一个字符串。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { aiPrompt: "You are helping a developer use My Library. " }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { aiPrompt: "You are helping a developer use My Library. " }
```

</tab>

</tabs>

## 源文件

> [!INFO]
> 这两个选项**仅 JSDoc 可用**。它们位于 `templates.default`（JSDoc 的
> 默认模板命名空间）之下，而不是 `opts` 或 `cleanJsdocTheme` 之下。

### `outputSourceFiles`

是否生成带语法高亮的源文件查看器页面，以及成员上的
`Source: file:line` 链接。

**预期值：** 一个布尔值。默认值为 `true`；设为 `false` 可同时禁用两者。

```json5
templates: { default: { outputSourceFiles: false } }
```

### `sourceLinkToComment`

`Source:` 链接的落点：符号的**声明**（默认）或其
文档**注释**。

**预期值：** 一个布尔值。默认值为 `false`（落在声明上）。

```json5
templates: { default: { sourceLinkToComment: true } }
```

### 资源是如何处理的

这一项你无需配置，但了解从你的文档和 README 中引用的本地文件是如何被
处理的很有帮助。任何你用相对路径或根相对路径链接的图片——
`![diagram](./assets/flow.svg)`——都会被复制到站点的
`_assets/` 目录下，并使用一个**内容哈希**名称（例如
`_assets/flow.3de65053.svg`），引用也会被重写以指向它。该
哈希派生自文件的字节内容，因此未改变的文件在多次构建间会保持稳定、
可缓存的 URL，而改变了的文件会自动使缓存失效。外部
（`https://…`）和 `data:` URL 则保持原样不变。

`.svg` 文件会多一个步骤：它们的标记会被直接**内联**到
页面中，而不是通过 `<img>` 加载。这使得 SVG 自身的
`[data-theme="dark"]` 样式能够跟随页面内的主题切换——而通过 `<img>` 加载的
SVG 只能感知操作系统的配色方案，永远无法感知你站点的切换状态。

logo（[`siteName`](#sitename)）以及
[`customCssFile` / `customJsFile`](#customcssfile-and-customjsfile) 都走相同的
带内容哈希的 `_assets/` 流水线。

## 本地化

这两个选项让你的站点启用**多语言**构建——每个 locale 一个静态站点，
并接入了页眉语言切换器和 `hreflang` 备用链接。它们
声明 locale；而实际的翻译工作流（提取目录、
翻译以及构建每个 locale）则通过
[`clean-jsdoc`](/packages/aadesh-overview) CLI 运行。完整的操作流程见
[Localize your docs](/guides/localize-your-docs)。没有 `locales` 的构建不会
受到影响——它的渲染结果和以前完全一样。

> [!INFO]
> 本地化**构建**目前仅 JSDoc 可用。TypeDoc 桥接器可以*提取*
> 目录，但尚不能渲染各 locale 的站点。

### `locales`

要构建的语言。

**预期值：** 一个由 `{ code, name }` 对象组成的数组（`name` 是切换器
标签），或纯 locale 代码字符串。代码大致遵循 BCP-47（`en`、`pt-BR`）。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: {
  locales: [
    { code: "en", name: "English" },
    { code: "ja", name: "日本語" },
  ],
}
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: {
  locales: [
    { code: "en", name: "English" },
    { code: "ja", name: "日本語" },
  ],
}
```

</tab>

</tabs>

### `defaultLocale`

在站点根目录渲染的语言（其他每个 locale 都落在
`/<code>` 之下）。

**预期值：** 一个出现在 [`locales`](#locales) 中的 locale 代码。可选——
默认为第一个条目。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { defaultLocale: "en" }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { defaultLocale: "en" }
```

</tab>

</tabs>

## 构建

### `strict`

让选项问题导致构建失败。默认情况下这些问题会被报告，构建会在忽略该选项的情况下继续。
设置 `strict: true` 后，任何选项警告或错误都会在写出任何文件之前中止构建，进程以
非零退出码退出——例如：

- 拼写错误的键。在 TypeDoc 中，`cleanJsdocTheme` 里的任何未知键都算；在 JSDoc 中，
  只有与主题选项名相近的拼写错误才会被标记，因为其他未知键属于 JSDoc 共用的 `opts`
  命名空间；
- 不在 Google Fonts 上的字体；
- 不可用的 `siteUrl`，包括带有子路径却没有设置 `basePath` 的 `siteUrl`（该路径会从
  每个 URL 中丢失）。在 TypeDoc 中，这也适用于被用作站点 URL 的 `hostedBaseUrl`，
  它经常带有子路径；
- 无法读取的 `footer` / `favicon` / logo / 自定义 CSS 或 JS 文件，或者不得不跳过的
  `meta` / `customCssFile` / `customJsFile` 条目；
- 不匹配任何侧边栏 section 的 `sectionOrder` 标签（JSDoc）；
- 遗留的 v4 `theme_opts` 块。

不受影响——即使在 `strict` 下，这些仍然只是警告或提示：

- 内容警告（例如注释中不成对的反引号）以及渲染失败的页面（所有页面都渲染失败的构建
  总会失败，无论是否启用 `strict`）；
- 在 JSDoc 中，像 `opts.title` 或 `opts.search` 这样的顶层 v4 选项名，因为它们可能
  属于其他 JSDoc 插件；
- 在 TypeDoc 中，像 `readme` 这样仅限 JSDoc 的选项（会被忽略，并给出
  `opts/unsupported-in-typedoc` 警告），以及把 `cleanJsdocTheme.siteUrl` 和
  `hostedBaseUrl` 设为不同的值——这是文档中说明的覆盖方式，构建只会提示最终采用哪一个。

**预期值：** 一个布尔值。默认值为 `false`。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { strict: true }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
cleanJsdocTheme: { strict: true }
```

</tab>

</tabs>

### `progress`

切换构建的进度输出（各阶段的旋转指示器）。

**预期值：** 一个布尔值。默认值为 `true`。

<tabs group="tool">

<tab label="JSDoc (jsdoc.json)">

```json5
opts: { progress: false }
```

</tab>

<tab label="TypeDoc (typedoc.json)">

```json5
// JSDoc only — TypeDoc prints its own progress output. In `cleanJsdocTheme`
// `progress` is ignored with an `opts/unsupported-in-typedoc` warning.
```

</tab>

</tabs>
