#!/usr/bin/env node
import { compileSite } from "../src/compile.mjs";

function printHelp() {
  console.log(`Usage: tailless-publish [options]

Options:
  --content <dir>        Content-graph directory (default: content)
  --out <dir>            Output directory (default: dist)
  --site-theme <dir>     Optional site-theme/0.1 directory
  --editor-theme <file>  Optional tail-editor-theme/0.1 JSON file
  --base-path <path>     Optional URL base path (e.g. /tailless-website)
  --site-url <url>       Optional origin for sitemap.xml (e.g. https://jcklpe.github.io)
  -h, --help             Show help
`);
}

function parseArgs(argv) {
  const opts = {
    contentDir: "content",
    outDir: "dist",
    siteThemeDir: "",
    editorThemePath: "",
    basePath: "",
    siteUrl: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "-h" || flag === "--help") {
      printHelp();
      process.exit(0);
    }
    const next = argv[i + 1];
    if (!next) {
      throw new Error(`Missing value for ${flag}`);
    }
    if (flag === "--content") opts.contentDir = next;
    else if (flag === "--out") opts.outDir = next;
    else if (flag === "--site-theme") opts.siteThemeDir = next;
    else if (flag === "--editor-theme") opts.editorThemePath = next;
    else if (flag === "--base-path") opts.basePath = next;
    else if (flag === "--site-url") opts.siteUrl = next;
    else throw new Error(`Unknown option: ${flag}`);
    i += 1;
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const result = compileSite(opts);
console.log(`Built ${result.pages} page(s) in ${result.outDir}`);
