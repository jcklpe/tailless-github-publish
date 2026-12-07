import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { compileSite } from "../src/compile.mjs";

function makeTempFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tailless-publish-"));
  const contentDir = path.join(root, "content");
  fs.mkdirSync(path.join(contentDir, "pages"), { recursive: true });
  fs.mkdirSync(path.join(contentDir, "posts"), { recursive: true });
  fs.mkdirSync(path.join(contentDir, "media"), { recursive: true });
  fs.writeFileSync(path.join(contentDir, "media", "logo.png"), "PNGDATA");

  fs.writeFileSync(
    path.join(contentDir, "site-settings.json"),
    JSON.stringify({
      doc: {
        schema: "content-graph/0.1",
        id: "settings-site",
        kind: "settings",
        slug: "site-settings",
        title: "Site Settings",
        siteTitle: "Tailless Test",
        footerHeading: "Open source static publishing",
        footerLinks: [
          { label: "Docs", url: "/docs" },
          { label: "GitHub", url: "https://github.com/jcklpe" },
        ],
        children: [],
      },
      nodes: {},
      assets: {},
    }),
  );

  fs.writeFileSync(
    path.join(contentDir, "pages", "home.json"),
    JSON.stringify({
      doc: {
        schema: "content-graph/0.1",
        id: "page-home",
        kind: "page",
        slug: "home",
        title: "Home",
        uri: "/",
        children: ["g-hero", "r-grid", "r-specs", "c-posts", "p-xss"],
      },
      nodes: {
        "g-hero": {
          id: "g-hero",
          type: "group",
          style: { role: "hero" },
          children: ["img-logo", "p-lead", "r-links"],
        },
        "img-logo": {
          id: "img-logo",
          type: "image",
          parent: "g-hero",
          asset: "asset-logo",
        },
        "p-lead": {
          id: "p-lead",
          type: "paragraph",
          parent: "g-hero",
          inline: [
            { text: "See " },
            { text: "the docs", docId: "page-docs", marks: ["strong"] },
            { text: " or " },
            { text: "bad link", href: "javascript:alert(1)" },
          ],
        },
        "r-links": {
          id: "r-links",
          type: "repeater",
          parent: "g-hero",
          view: "list",
          fields: [
            { key: "label", label: "Label", type: "text" },
            { key: "link", label: "Link", type: "link" },
          ],
          items: [
            { label: "GitHub", link: { url: "https://github.com/jcklpe" } },
            { label: "Docs", link: { docId: "page-docs" } },
          ],
        },
        "r-grid": {
          id: "r-grid",
          type: "repeater",
          view: "grid",
          fields: [
            { key: "title", label: "Title", type: "text" },
            { key: "summary", label: "Summary", type: "text" },
          ],
          items: [{ title: "Fast", summary: "No framework overhead", badge: "MIT" }],
        },
        "r-specs": {
          id: "r-specs",
          type: "repeater",
          view: "specs",
          fields: [
            { key: "label", label: "Key", type: "text" },
            { key: "value", label: "Value", type: "text" },
          ],
          items: [{ label: "Schema", value: "content-graph/0.1" }],
        },
        "c-posts": {
          id: "c-posts",
          type: "collection",
          kind: "post",
          limit: 2,
          sort: "date_desc",
          view: "list",
        },
        "p-xss": {
          id: "p-xss",
          type: "paragraph",
          inline: [{ text: "<script>alert(1)</script>" }],
        },
      },
      assets: {
        "asset-logo": {
          id: "asset-logo",
          src: "media/logo.png",
          alt: "Logo",
        },
      },
    }),
  );

  fs.writeFileSync(
    path.join(contentDir, "pages", "docs.json"),
    JSON.stringify({
      doc: {
        schema: "content-graph/0.1",
        id: "page-docs",
        kind: "page",
        slug: "docs",
        title: "Docs",
        uri: "/docs/",
        children: ["code-cli"],
      },
      nodes: {
        "code-cli": {
          id: "code-cli",
          type: "code",
          language: "sh",
          text: "tailless-cli validate content/pages/home.json",
        },
      },
      assets: {},
    }),
  );

  fs.writeFileSync(
    path.join(contentDir, "posts", "hello.json"),
    JSON.stringify({
      doc: {
        schema: "content-graph/0.1",
        id: "post-hello",
        kind: "post",
        slug: "hello",
        title: "Hello Graph",
        date: "2026-12-07T00:00:00Z",
        excerpt: "First post rendered directly from content-graph/0.1",
        children: ["p-post"],
      },
      nodes: {
        "p-post": {
          id: "p-post",
          type: "paragraph",
          inline: [{ text: "Body copy." }],
        },
      },
      assets: {},
    }),
  );

  const editorThemePath = path.join(root, "theme.json");
  fs.writeFileSync(
    editorThemePath,
    JSON.stringify({
      variants: { light: { accent: "#123456" }, dark: { accent: "#abcdef" } },
    }),
  );

  return { root, contentDir, outDir: path.join(root, "dist"), editorThemePath };
}

test("compileSite generates static HTML, CSS theme vars, base-path links, media, 404, and sitemap", () => {
  const { root, contentDir, outDir, editorThemePath } = makeTempFixture();
  try {
    const result = compileSite({
      contentDir,
      outDir,
      editorThemePath,
      basePath: "/tailless-website",
      siteUrl: "https://jcklpe.github.io",
    });

    assert.equal(result.pages, 3);
    assert.equal(fs.existsSync(path.join(outDir, "media", "logo.png")), true);
    assert.equal(fs.existsSync(path.join(outDir, "404.html")), true);

    const homeHtml = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
    assert.match(homeHtml, /href="\/tailless-website\/assets\/style\.css"/);
    assert.match(homeHtml, /src="\/tailless-website\/media\/logo\.png"/);
    assert.match(homeHtml, /<a href="\/tailless-website\/docs\/"><strong>the docs<\/strong><\/a>/);
    assert.doesNotMatch(homeHtml, /javascript:/);
    assert.doesNotMatch(homeHtml, /<script>alert/);
    assert.match(homeHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(homeHtml, /Hello Graph/);
    assert.match(homeHtml, /href="\/tailless-website\/posts\/hello\/"/);

    const css = fs.readFileSync(path.join(outDir, "assets", "style.css"), "utf8");
    assert.match(css, /--accent: #123456;/);
    assert.match(css, /--accent: #abcdef;/);

    const sitemap = fs.readFileSync(path.join(outDir, "sitemap.xml"), "utf8");
    assert.match(sitemap, /https:\/\/jcklpe\.github\.io\/tailless-website\//);
    assert.match(sitemap, /https:\/\/jcklpe\.github\.io\/tailless-website\/docs\//);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
