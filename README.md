# tailless-github-publish

![Tailless GitHub Publish](assets/readme-banner.png)

Zero-dependency static site compiler and GitHub Action for turning any `content-graph/0.1` workspace (plus optional `site-theme/0.1` and `tail-editor-theme/0.1`) into clean semantic HTML, CSS, copied media, `404.html`, and `sitemap.xml` for GitHub Pages.

## Local CLI Usage

```sh
node bin/tailless-publish.mjs \
  --content ../tailless-website/content \
  --editor-theme ../my-website-tail-editor-theme/theme.json \
  --base-path /tailless-website \
  --site-url https://jcklpe.github.io \
  --out ./dist
```

Flags:
- `--content <dir>` — directory containing `content-graph/0.1` JSON files and optional `media/` (default: `content`)
- `--out <dir>` — output folder for generated HTML/CSS/assets (default: `dist`)
- `--site-theme <dir>` — optional `site-theme/0.1` folder (`blocks/*.json` contracts, optional `custom.css`)
- `--editor-theme <file>` — optional `tail-editor-theme/0.1` JSON file for light/dark colors and typography
- `--base-path <path>` — optional URL subpath prefix for GitHub Project Pages (e.g. `/tailless-website`)
- `--site-url <origin>` — optional origin for generating `sitemap.xml`

## GitHub Actions Workflow

Drop this into `.github/workflows/pages.yml` in any `content-graph/0.1` repository:

```yaml
name: Deploy static site to GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: jcklpe/tailless-github-publish@main
        with:
          content-dir: content
          out-dir: dist
          base-path: /${{ github.event.repository.name }}
          site-url: https://${{ github.repository_owner }}.github.io
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist

  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

## Supported `content-graph/0.1` Nodes

- Text & headings: `paragraph`, `heading`, `list`, `listItem`, `quote`, `pullquote`, `code`, `separator`
- Inline spans: text, `\n` line breaks, `strong`, `em`, `code`, `sup`, `sub`, `s`, `underline`, `kbd`, `highlight`, links (`href` and `docId` resolution), `footnoteRef`, `inlineImage`
- Media & interactive: `image`, `gallery`, `video`, `audio`, `file`, `embed`, `table`, `details`, `accordion`, `accordionItem`, `footnotes`, `footnote`
- Composable structure: `group` (with `style.role`, `style.layout`, `contract`, `fields`), `repeater` (`list`, `grid`, `specs`, `tabs`), and `collection` (`kind`, `limit`, `sort`, `view`, `tags`)
