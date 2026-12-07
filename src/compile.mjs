import fs from "node:fs";
import path from "node:path";
import { buildStylesheet, loadEditorTheme, loadSiteTheme } from "./theme.mjs";

const SAFE_URL_RE = /^(?:https?:\/\/|mailto:|tel:|\/|#|\.{1,2}\/)/i;

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function normalizeBasePath(basePath) {
  if (!basePath || basePath === "/") return "";
  const trimmed = basePath.trim().replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}` : "";
}

export function normalizeUri(uri) {
  if (!uri || uri === "/") return "/";
  const clean = `/${uri.replace(/^\/+|\/+$/g, "")}/`;
  return clean === "//" ? "/" : clean;
}

function defaultUriForDoc(doc) {
  if (doc.uri) return normalizeUri(doc.uri);
  if (doc.kind === "page") {
    return doc.slug === "home" ? "/" : `/${doc.slug}/`;
  }
  const kindPlurals = { post: "posts", caseStudy: "case-studies" };
  const folder = kindPlurals[doc.kind] ?? doc.kind;
  return `/${folder}/${doc.slug}/`;
}

function slugify(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function safeHref(rawUrl, ctx, fallback = "#") {
  const url = String(rawUrl ?? "").trim();
  if (!url || !SAFE_URL_RE.test(url)) return fallback;
  if (url.startsWith("/") && !url.startsWith("//")) {
    return withBasePath(url, ctx.basePath);
  }
  return url;
}

export function withBasePath(rootRelativePath, basePath) {
  const cleanPath = rootRelativePath.startsWith("/") ? rootRelativePath : `/${rootRelativePath}`;
  return `${basePath}${cleanPath}`;
}

function resolveLinkTarget(link, ctx) {
  if (!link) return "";
  if (typeof link === "string") return safeHref(link, ctx, "");
  if (link.docId && ctx.byId.has(link.docId)) {
    return withBasePath(ctx.byId.get(link.docId).uri, ctx.basePath);
  }
  if (link.url) return safeHref(link.url, ctx, "");
  return "";
}

function resolveAssetSrc(asset, ctx) {
  const src = String(asset?.src ?? "").trim();
  if (!src) return "";
  if (/^(?:https?:\/\/|data:image\/)/i.test(src)) return src;
  const clean = src.replace(/^\.\//, "").replace(/^\/+/, "");
  return withBasePath(`/${clean}`, ctx.basePath);
}

function collectJsonFiles(rootDir) {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "media") {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".json")) files.push(full);
    }
  };
  walk(rootDir);
  return files.sort();
}

function loadContentGraphDocuments(contentDir) {
  const docs = [];
  let settings = null;
  for (const filePath of collectJsonFiles(contentDir)) {
    const graph = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (graph?.doc?.schema !== "content-graph/0.1") continue;
    if (graph.doc.kind === "settings") {
      settings = graph.doc;
      continue;
    }
    docs.push({
      filePath,
      graph,
      doc: graph.doc,
      nodes: graph.nodes ?? {},
      assets: graph.assets ?? {},
      uri: defaultUriForDoc(graph.doc),
    });
  }
  return { docs, settings };
}

function spanPlainText(spans) {
  if (!Array.isArray(spans)) return "";
  return spans.map((s) => (typeof s?.text === "string" ? s.text : "")).join("");
}

function applyMarks(html, marks) {
  if (!Array.isArray(marks)) return html;
  let out = html;
  for (const mark of marks) {
    if (mark === "strong") out = `<strong>${out}</strong>`;
    else if (mark === "em") out = `<em>${out}</em>`;
    else if (mark === "code") out = `<code>${out}</code>`;
    else if (mark === "sup") out = `<sup>${out}</sup>`;
    else if (mark === "sub") out = `<sub>${out}</sub>`;
    else if (mark === "s") out = `<s>${out}</s>`;
    else if (mark === "underline") out = `<u>${out}</u>`;
    else if (mark === "kbd") out = `<kbd>${out}</kbd>`;
    else if (mark === "highlight" || String(mark).startsWith("highlight:")) {
      out = `<mark>${out}</mark>`;
    }
  }
  return out;
}

function renderSpans(spans, entry, ctx) {
  if (!Array.isArray(spans)) return "";
  return spans
    .map((span) => {
      if (span?.type === "footnoteRef") {
        const noteId = escapeHtml(span.note ?? "note");
        const label = escapeHtml(span.label ?? "*");
        return `<sup class="footnote-ref"><a href="#fn-${noteId}" id="fnref-${noteId}">[${label}]</a></sup>`;
      }
      if (span?.type === "inlineImage") {
        const asset = entry.assets?.[span.asset];
        const src = resolveAssetSrc(asset, ctx);
        if (!src) return "";
        return `<img class="inline-image" src="${escapeHtml(src)}" alt="${escapeHtml(asset?.alt ?? "")}" />`;
      }
      const rawText = String(span?.text ?? "");
      let content = escapeHtml(rawText).replaceAll("\n", "<br />");
      content = applyMarks(content, span?.marks);
      const href = span?.docId
        ? resolveLinkTarget({ docId: span.docId }, ctx)
        : span?.href
          ? safeHref(span.href, ctx, "")
          : "";
      if (href) {
        const external = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
        return `<a href="${escapeHtml(href)}"${external}>${content}</a>`;
      }
      return content;
    })
    .join("");
}

function renderChildren(ids, entry, ctx) {
  if (!Array.isArray(ids)) return "";
  return ids.map((id) => renderNode(id, entry, ctx)).join("\n");
}

function renderList(node, entry, ctx) {
  const tag = node.ordered ? "ol" : "ul";
  const items = (node.children ?? [])
    .map((childId) => {
      const child = entry.nodes[childId];
      if (!child) return "";
      const inline = renderSpans(child.inline, entry, ctx);
      const nested = renderChildren(child.children, entry, ctx);
      return `<li>${inline}${nested}</li>`;
    })
    .join("");
  return `<${tag}>${items}</${tag}>`;
}

function renderImage(node, entry, ctx) {
  const asset = entry.assets?.[node.asset];
  const src = resolveAssetSrc(asset, ctx);
  if (!src) return "";
  const align = node.style?.align ? ` align-${slugify(node.style.align)}` : "";
  const attrs = [
    `src="${escapeHtml(src)}"`,
    `alt="${escapeHtml(asset?.alt ?? "")}"`,
    asset?.width ? `width="${escapeHtml(asset.width)}"` : "",
    asset?.height ? `height="${escapeHtml(asset.height)}"` : "",
    `loading="lazy"`,
  ]
    .filter(Boolean)
    .join(" ");
  let img = `<img ${attrs} />`;
  const href = node.href ? safeHref(node.href, ctx, "") : "";
  if (href) img = `<a href="${escapeHtml(href)}">${img}</a>`;
  const caption = Array.isArray(node.caption) && node.caption.length
    ? `<figcaption>${renderSpans(node.caption, entry, ctx)}</figcaption>`
    : "";
  return `<figure class="block-image${align}">${img}${caption}</figure>`;
}

function renderTable(node, entry, ctx) {
  const renderRows = (rows, fallbackTag) =>
    (rows ?? [])
      .map((row) => {
        const cells = (row.cells ?? [])
          .map((cell) => {
            const tag = cell.tag === "th" ? "th" : fallbackTag;
            const align = cell.align ? ` style="text-align:${escapeHtml(cell.align)}"` : "";
            return `<${tag}${align}>${renderSpans(cell.inline, entry, ctx)}</${tag}>`;
          })
          .join("");
        return `<tr>${cells}</tr>`;
      })
      .join("");
  const head = Array.isArray(node.head) && node.head.length ? `<thead>${renderRows(node.head, "th")}</thead>` : "";
  const body = `<tbody>${renderRows(node.body, "td")}</tbody>`;
  const foot = Array.isArray(node.foot) && node.foot.length ? `<tfoot>${renderRows(node.foot, "td")}</tfoot>` : "";
  const cap = Array.isArray(node.caption) && node.caption.length ? `<caption>${renderSpans(node.caption, entry, ctx)}</caption>` : "";
  return `<div class="table-wrap"><table>${cap}${head}${body}${foot}</table></div>`;
}

function renderRepeater(node, entry, ctx) {
  const view = node.view ?? "list";
  const items = Array.isArray(node.items) ? node.items : [];
  if (view === "list") {
    const lis = items
      .map((item) => {
        const label = escapeHtml(item.label ?? item.title ?? item.name ?? "");
        const href = resolveLinkTarget(item.link ?? item.url, ctx);
        const external = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
        const inner = href ? `<a href="${escapeHtml(href)}"${external}>${label}</a>` : `<span class="item-pill">${label}</span>`;
        return `<li class="repeater-list-item">${inner}</li>`;
      })
      .join("");
    return `<ul class="repeater-list">${lis}</ul>`;
  }
  if (view === "specs") {
    const rows = items
      .map((item) => {
        const label = escapeHtml(item.label ?? item.key ?? item.title ?? "");
        const value = escapeHtml(item.value ?? item.summary ?? "");
        const href = resolveLinkTarget(item.link ?? item.url, ctx);
        const external = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
        const dd = href
          ? `<a href="${escapeHtml(href)}"${external}>${value || escapeHtml(href)}</a>`
          : value;
        return `<div class="spec-row"><dt>${label}</dt><dd>${dd}</dd></div>`;
      })
      .join("");
    return `<dl class="repeater-specs">${rows}</dl>`;
  }
  if (view === "tabs") {
    const groupId = slugify(node.id) || "tabs";
    const buttons = items
      .map((item, i) => {
        const title = escapeHtml(item.label ?? item.title ?? `Tab ${i + 1}`);
        return `<button type="button" class="tab-btn" role="tab" aria-selected="${i === 0 ? "true" : "false"}" data-tab-target="${groupId}-${i}">${title}</button>`;
      })
      .join("");
    const panels = items
      .map((item, i) => {
        const summary = item.summary || item.description || item.value ? `<p>${escapeHtml(item.summary ?? item.description ?? item.value)}</p>` : "";
        const code = item.code ? `<pre><code>${escapeHtml(item.code)}</code></pre>` : "";
        const href = resolveLinkTarget(item.link ?? item.url, ctx);
        const linkHtml = href ? `<p class="card-link"><a href="${escapeHtml(href)}">${escapeHtml(item.linkLabel ?? "Learn more →")}</a></p>` : "";
        return `<div class="tab-panel" role="tabpanel" id="${groupId}-${i}"${i === 0 ? "" : " hidden"}>${summary}${code}${linkHtml}</div>`;
      })
      .join("");
    return `<div class="repeater-tabs" data-tabs="${groupId}"><div class="tab-bar" role="tablist">${buttons}</div>${panels}</div>`;
  }
  const cards = items
    .map((item) => {
      const badge = item.badge ?? item.tag ? `<span class="card-badge">${escapeHtml(item.badge ?? item.tag)}</span>` : "";
      const title = escapeHtml(item.title ?? item.label ?? item.name ?? "");
      const summary = item.summary ?? item.description ?? item.value
        ? `<p class="card-summary">${escapeHtml(item.summary ?? item.description ?? item.value)}</p>`
        : "";
      const code = item.code ? `<pre class="card-code"><code>${escapeHtml(item.code)}</code></pre>` : "";
      const href = resolveLinkTarget(item.link ?? item.url, ctx);
      const external = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
      const linkLabel = escapeHtml(item.linkLabel ?? "Open →");
      const linkHtml = href ? `<div class="card-link"><a href="${escapeHtml(href)}"${external}>${linkLabel}</a></div>` : "";
      return `<article class="card">${badge}<h3 class="card-title">${title}</h3>${summary}${code}${linkHtml}</article>`;
    })
    .join("");
  return `<div class="repeater-grid">${cards}</div>`;
}

function renderCollection(node, entry, ctx) {
  let matches = ctx.docs.filter((candidate) => candidate.doc.id !== entry.doc.id && candidate.doc.kind === node.kind);
  if (Array.isArray(node.tags) && node.tags.length > 0) {
    matches = matches.filter((c) => Array.isArray(c.doc.tags) && node.tags.some((t) => c.doc.tags.includes(t)));
  }
  const sort = node.sort ?? "date_desc";
  matches.sort((a, b) => {
    if (sort === "title") return String(a.doc.title).localeCompare(String(b.doc.title));
    const da = Date.parse(a.doc.date ?? "") || 0;
    const db = Date.parse(b.doc.date ?? "") || 0;
    return sort === "date_asc" ? da - db : db - da;
  });
  if (Number.isInteger(node.limit) && node.limit > 0) {
    matches = matches.slice(0, node.limit);
  }
  if (node.view === "grid") {
    const cards = matches
      .map((item) => {
        const href = withBasePath(item.uri, ctx.basePath);
        const excerpt = item.doc.excerpt ? `<p class="card-summary">${escapeHtml(item.doc.excerpt)}</p>` : "";
        return `<article class="card"><h3 class="card-title"><a href="${escapeHtml(href)}">${escapeHtml(item.doc.title)}</a></h3>${excerpt}</article>`;
      })
      .join("");
    return `<div class="collection-grid">${cards}</div>`;
  }
  const rows = matches
    .map((item) => {
      const href = withBasePath(item.uri, ctx.basePath);
      const date = item.doc.date ? `<span class="item-meta">${escapeHtml(String(item.doc.date).slice(0, 10))}</span>` : "";
      const excerpt = item.doc.excerpt ? `<p class="card-summary">${escapeHtml(item.doc.excerpt)}</p>` : "";
      return `<li><a class="item-title" href="${escapeHtml(href)}">${escapeHtml(item.doc.title)}</a>${date}${excerpt}</li>`;
    })
    .join("");
  return `<ul class="collection-list">${rows}</ul>`;
}

function renderGroup(node, entry, ctx) {
  const classes = ["block-group"];
  if (node.style?.role) classes.push(`is-role-${slugify(node.style.role)}`);
  if (node.style?.layout) classes.push(`is-layout-${slugify(node.style.layout)}`);
  if (node.contract) classes.push("block-contract", `is-contract-${slugify(node.contract)}`);
  const inner = renderChildren(node.children, entry, ctx);
  let contractMeta = "";
  if (node.fields && typeof node.fields === "object") {
    const parts = Object.entries(node.fields)
      .filter(([, value]) => typeof value === "string" || typeof value === "number")
      .map(([key, value]) => `${escapeHtml(key)}: ${escapeHtml(value)}`);
    if (parts.length > 0) {
      contractMeta = `<div class="contract-meta">${parts.join(" · ")}</div>`;
    }
  }
  return `<section class="${classes.join(" ")}" id="${escapeHtml(node.id)}">${inner}${contractMeta}</section>`;
}

function renderFootnotes(node, entry, ctx) {
  if (Array.isArray(node.children) && node.children.length > 0) {
    const items = node.children
      .map((fnId) => {
        const fnNode = entry.nodes[fnId];
        if (!fnNode) return "";
        const slug = escapeHtml(fnId.replace(/^fn-/, ""));
        return `<li id="fn-${slug}">${renderChildren(fnNode.children, entry, ctx)} <a href="#fnref-${slug}">↩</a></li>`;
      })
      .join("");
    return `<section class="footnotes"><ol>${items}</ol></section>`;
  }
  const items = (node.notes ?? [])
    .map((note) => {
      const id = escapeHtml(note.id);
      return `<li id="fn-${id}">${renderSpans(note.inline, entry, ctx)} <a href="#fnref-${id}">↩</a></li>`;
    })
    .join("");
  return items ? `<section class="footnotes"><ol>${items}</ol></section>` : "";
}

function renderNode(nodeId, entry, ctx) {
  const node = entry.nodes[nodeId];
  if (!node) return "";
  switch (node.type) {
    case "paragraph":
      return `<p>${renderSpans(node.inline, entry, ctx)}</p>`;
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.level) || 2));
      const id = node.anchor ? slugify(node.anchor) : slugify(spanPlainText(node.inline)) || node.id;
      return `<h${level} id="${escapeHtml(id)}">${renderSpans(node.inline, entry, ctx)}</h${level}>`;
    }
    case "list":
      return renderList(node, entry, ctx);
    case "quote": {
      const cite = Array.isArray(node.citation) && node.citation.length
        ? `<cite>${renderSpans(node.citation, entry, ctx)}</cite>`
        : "";
      return `<blockquote>${renderChildren(node.children, entry, ctx)}${cite}</blockquote>`;
    }
    case "pullquote": {
      const cite = Array.isArray(node.citation) && node.citation.length
        ? `<cite>${renderSpans(node.citation, entry, ctx)}</cite>`
        : "";
      return `<blockquote class="pullquote"><p>${renderSpans(node.inline, entry, ctx)}</p>${cite}</blockquote>`;
    }
    case "code": {
      const langClass = node.language ? ` class="language-${escapeHtml(slugify(node.language))}"` : "";
      return `<pre><code${langClass}>${escapeHtml(node.text ?? "")}</code></pre>`;
    }
    case "image":
      return renderImage(node, entry, ctx);
    case "gallery":
      return `<div class="gallery">${renderChildren(node.children, entry, ctx)}</div>`;
    case "video": {
      const asset = entry.assets?.[node.asset];
      const src = resolveAssetSrc(asset, ctx);
      if (!src) return "";
      const cap = Array.isArray(node.caption) && node.caption.length ? `<figcaption>${renderSpans(node.caption, entry, ctx)}</figcaption>` : "";
      return `<figure class="block-video"><video controls preload="metadata" src="${escapeHtml(src)}"></video>${cap}</figure>`;
    }
    case "audio": {
      const asset = entry.assets?.[node.asset];
      const src = resolveAssetSrc(asset, ctx);
      if (!src) return "";
      const cap = Array.isArray(node.caption) && node.caption.length ? `<figcaption>${renderSpans(node.caption, entry, ctx)}</figcaption>` : "";
      return `<figure class="block-audio"><audio controls src="${escapeHtml(src)}"></audio>${cap}</figure>`;
    }
    case "file": {
      const asset = entry.assets?.[node.asset];
      const src = resolveAssetSrc(asset, ctx);
      if (!src) return "";
      const label = spanPlainText(node.inline) || asset?.alt || path.basename(src);
      const btnLabel = node.buttonLabel ?? `Download ${label}`;
      const target = node.openInNewTab ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<div class="block-file"><a href="${escapeHtml(src)}" download${target}>${escapeHtml(btnLabel)}</a></div>`;
    }
    case "embed": {
      const url = safeHref(node.url, ctx, "");
      if (!url) return "";
      const cap = Array.isArray(node.caption) && node.caption.length ? `<figcaption>${renderSpans(node.caption, entry, ctx)}</figcaption>` : "";
      return `<figure class="block-embed"><p><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a></p>${cap}</figure>`;
    }
    case "table":
      return renderTable(node, entry, ctx);
    case "details":
      return `<details${node.open ? " open" : ""}><summary>${renderSpans(node.inline, entry, ctx)}</summary>${renderChildren(node.children, entry, ctx)}</details>`;
    case "accordion":
      return `<div class="accordion">${(node.children ?? []).map((itemId) => {
        const item = entry.nodes[itemId];
        if (!item) return "";
        const groupName = node.autoclose ? ` name="${escapeHtml(node.id)}"` : "";
        return `<details${groupName}${item.open ? " open" : ""}><summary>${renderSpans(item.inline, entry, ctx)}</summary>${renderChildren(item.children, entry, ctx)}</details>`;
      }).join("")}</div>`;
    case "separator":
      return "<hr />";
    case "group":
      return renderGroup(node, entry, ctx);
    case "repeater":
      return renderRepeater(node, entry, ctx);
    case "collection":
      return renderCollection(node, entry, ctx);
    case "footnotes":
      return renderFootnotes(node, entry, ctx);
    default:
      return "";
  }
}

function buildNavItems(ctx) {
  if (Array.isArray(ctx.settings?.headerLinks) && ctx.settings.headerLinks.length > 0) {
    return ctx.settings.headerLinks.map((link) => ({
      label: link.label,
      href: resolveLinkTarget(link, ctx),
      uri: link.url ? normalizeUri(link.url) : null,
    }));
  }
  const pages = ctx.docs
    .filter((d) => d.doc.kind === "page")
    .sort((a, b) => {
      if (a.uri === "/") return -1;
      if (b.uri === "/") return 1;
      return (Number(a.doc.navOrder ?? 99) - Number(b.doc.navOrder ?? 99)) || a.doc.title.localeCompare(b.doc.title);
    });
  return pages.map((page) => ({
    label: page.doc.navLabel ?? page.doc.title,
    href: withBasePath(page.uri, ctx.basePath),
    uri: page.uri,
  }));
}

function renderHtmlDocument({ title, description, canonicalPath, bodyHtml, currentUri, ctx }) {
  const siteTitle = ctx.settings?.siteTitle ?? "tailless";
  const pageTitle = currentUri === "/" ? `${siteTitle}` : `${title} — ${siteTitle}`;
  const navLinks = buildNavItems(ctx)
    .map((item) => {
      const current = item.uri === currentUri ? ' aria-current="page"' : "";
      const external = /^https?:\/\//i.test(item.href) ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<a href="${escapeHtml(item.href)}"${current}${external}>${escapeHtml(item.label)}</a>`;
    })
    .join("");
  const footerHeading = ctx.settings?.footerHeading ? `<div class="site-footer-heading">${escapeHtml(ctx.settings.footerHeading)}</div>` : "";
  const footerLinks = (ctx.settings?.footerLinks ?? [])
    .map((link) => {
      const href = resolveLinkTarget(link, ctx);
      const external = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<a href="${escapeHtml(href)}"${external}>${escapeHtml(link.label)}</a>`;
    })
    .join("");
  const cssHref = withBasePath("/assets/style.css", ctx.basePath);
  const homeHref = withBasePath("/", ctx.basePath);
  const canonicalTag = canonicalPath ? `<link rel="canonical" href="${escapeHtml(canonicalPath)}" />` : "";
  const descTag = description ? `<meta name="description" content="${escapeHtml(description)}" />` : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(pageTitle)}</title>
  ${descTag}
  ${canonicalTag}
  <link rel="stylesheet" href="${escapeHtml(cssHref)}" />
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header">
    <div class="site-header-inner">
      <a class="site-brand" href="${escapeHtml(homeHref)}">${escapeHtml(siteTitle)}</a>
      <nav class="site-nav" aria-label="Primary">${navLinks}</nav>
    </div>
  </header>
  <main class="site-main" id="main">
    ${bodyHtml}
  </main>
  <footer class="site-footer">
    <div class="site-footer-inner">
      ${footerHeading}
      <div class="site-footer-links">${footerLinks}</div>
    </div>
  </footer>
  <script>
    for (const root of document.querySelectorAll('[data-tabs]')) {
      const buttons = root.querySelectorAll('[role="tab"]');
      const panels = root.querySelectorAll('[role="tabpanel"]');
      for (const btn of buttons) {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-tab-target');
          for (const b of buttons) b.setAttribute('aria-selected', String(b === btn));
          for (const p of panels) p.hidden = p.id !== target;
        });
      }
    }
  </script>
</body>
</html>
`;
}

function outputFileForUri(outDir, uri) {
  if (uri === "/") return path.join(outDir, "index.html");
  const trimmed = uri.replace(/^\/+|\/+$/g, "");
  return path.join(outDir, trimmed, "index.html");
}

function copyDirectoryIfExists(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  fs.cpSync(srcDir, destDir, { recursive: true });
}

export function compileSite({
  contentDir,
  outDir,
  siteThemeDir = "",
  editorThemePath = "",
  basePath = "",
  siteUrl = "",
}) {
  const absContent = path.resolve(contentDir);
  const absOut = path.resolve(outDir);
  const cleanBasePath = normalizeBasePath(basePath);
  const cleanSiteUrl = siteUrl ? siteUrl.trim().replace(/\/+$/, "") : "";

  const { docs, settings } = loadContentGraphDocuments(absContent);
  const byId = new Map(docs.map((entry) => [entry.doc.id, entry]));
  const editorTheme = loadEditorTheme(editorThemePath);
  const siteTheme = loadSiteTheme(siteThemeDir);

  fs.rmSync(absOut, { recursive: true, force: true });
  fs.mkdirSync(path.join(absOut, "assets"), { recursive: true });
  fs.writeFileSync(path.join(absOut, "assets", "style.css"), buildStylesheet(editorTheme, siteTheme));
  copyDirectoryIfExists(path.join(absContent, "media"), path.join(absOut, "media"));

  const ctx = { docs, byId, settings, basePath: cleanBasePath };
  const builtUrls = [];

  for (const entry of docs) {
    const showHeader = entry.doc.showTitle !== false && entry.uri !== "/";
    const headerHtml = showHeader
      ? `<header class="page-header"><h1>${escapeHtml(entry.doc.title)}</h1>${
          entry.doc.excerpt ? `<p class="page-excerpt">${escapeHtml(entry.doc.excerpt)}</p>` : ""
        }</header>`
      : "";
    const contentHtml = `<article class="prose-flow">${renderChildren(entry.doc.children, entry, ctx)}</article>`;
    const canonicalPath = cleanSiteUrl ? `${cleanSiteUrl}${withBasePath(entry.uri, cleanBasePath)}` : "";
    const html = renderHtmlDocument({
      title: entry.doc.title,
      description: entry.doc.seoDescription ?? entry.doc.excerpt ?? "",
      canonicalPath,
      bodyHtml: `${headerHtml}${contentHtml}`,
      currentUri: entry.uri,
      ctx,
    });
    const outFile = outputFileForUri(absOut, entry.uri);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, html);
    builtUrls.push(entry.uri);
  }

  const notFoundHtml = renderHtmlDocument({
    title: "Page Not Found",
    description: "The requested page could not be found.",
    canonicalPath: "",
    bodyHtml: `<header class="page-header"><h1>Page not found</h1><p class="page-excerpt">That route does not exist on this site. <a href="${escapeHtml(withBasePath("/", cleanBasePath))}">Return home</a>.</p></header>`,
    currentUri: "/404/",
    ctx,
  });
  fs.writeFileSync(path.join(absOut, "404.html"), notFoundHtml);

  if (cleanSiteUrl) {
    const urls = builtUrls
      .map((uri) => `  <url><loc>${escapeHtml(`${cleanSiteUrl}${withBasePath(uri, cleanBasePath)}`)}</loc></url>`)
      .join("\n");
    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
    fs.writeFileSync(path.join(absOut, "sitemap.xml"), sitemap);
  }

  return { pages: builtUrls.length, outDir: absOut };
}
