#!/usr/bin/env node
/**
 * 思源收藏油猴版 · 构建脚本
 *
 * 唯一正本：content/ 下的提取层 + tampermonkey/src/panel.js 的界面层。
 * 产物：tampermonkey/siyuan-collector.user.js（压缩后的单文件，供油猴安装）。
 *
 * 用法：
 *   node tools/build-userscript.js              生成压缩产物
 *   node tools/build-userscript.js --check      只校验产物是否与源码同步（CI 用）
 *   node tools/build-userscript.js --readable   额外输出可读版到 build/（排错用）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { minify } = require('terser');

const ROOT = path.resolve(__dirname, '..');
const TEMPLATE = path.join(ROOT, 'tampermonkey', 'src', 'panel.js');
const OUTPUT = path.join(ROOT, 'tampermonkey', 'siyuan-collector.user.js');
const READABLE_OUT = path.join(ROOT, 'build', 'siyuan-collector.readable.user.js');

const SOURCES = {
  'clean-rules': path.join(ROOT, 'content', 'clean-rules.js'),
  readability: path.join(ROOT, 'content', 'vendor', 'Readability.js'),
  'content-extract': path.join(ROOT, 'content', 'content-extract.js'),
  'block-picker': path.join(ROOT, 'content', 'block-picker.js')
};

const CHECK_ONLY = process.argv.includes('--check');
const EMIT_READABLE = process.argv.includes('--readable');

function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function embed(template, name, content) {
  const marker = `/* @embed:${name} */`;
  if (!template.includes(marker)) {
    throw new Error(`模板缺少标记：${marker}`);
  }
  return template.split(marker).join(content);
}

function assemble() {
  let out = read(TEMPLATE);
  for (const [name, file] of Object.entries(SOURCES)) {
    const content = read(file).trim();
    if (name === 'content-extract' || name === 'block-picker') {
      const marker = `return /* @embed:${name} */;`;
      if (!out.includes(marker)) throw new Error(`模板缺少返回标记：${marker}`);
      out = out.split(marker).join(`return ${content};`);
    } else {
      out = embed(out, name, content);
    }
  }
  return out;
}

function splitHeader(full) {
  const end = full.indexOf('// ==/UserScript==');
  if (end < 0) throw new Error('找不到 // ==/UserScript== 结束标记');
  const lineEnd = full.indexOf('\n', end);
  if (lineEnd < 0) throw new Error('元数据块后没有正文');
  return { header: full.slice(0, lineEnd + 1), body: full.slice(lineEnd + 1) };
}

function checkVersion(full, header) {
  const mv = header.match(/^\/\/\s+@version\s+(.+)$/m);
  const sv = full.match(/const\s+SY_VERSION\s*=\s*["']([^"']+)["']/);
  if (!mv) throw new Error('缺少 @version');
  if (!sv) throw new Error('缺少 SY_VERSION');
  if (mv[1].trim() !== sv[1]) {
    throw new Error(`@version(${mv[1].trim()}) 与 SY_VERSION(${sv[1]}) 不一致`);
  }
  return mv[1].trim();
}

async function build() {
  const full = assemble();
  const { header, body } = splitHeader(full);
  const version = checkVersion(full, header);

  if (EMIT_READABLE && !CHECK_ONLY) {
    fs.mkdirSync(path.dirname(READABLE_OUT), { recursive: true });
    fs.writeFileSync(READABLE_OUT, full, 'utf8');
  }

  const result = await minify(body, {
    compress: { passes: 2, drop_debugger: true },
    mangle: { toplevel: true },
    format: { comments: false, semicolons: true }
  });
  if (result.error) throw result.error;

  // 产物里留一行机器可读的版本标记：像素级压缩后 SY_VERSION 会被内联改名，
  // 自检不能再靠正则去找常量。
  const artifact = `${header}// build-version: ${version}\n${result.code}\n`;
  const current = fs.existsSync(OUTPUT) ? read(OUTPUT) : '';

  if (CHECK_ONLY) {
    if (current !== artifact) {
      console.error('✗ 油猴产物与源码不同步，请运行：node tools/build-userscript.js');
      process.exit(1);
    }
    console.log(`✓ 油猴产物与源码同步（v${version}，${Buffer.byteLength(artifact)} 字节）`);
    return;
  }

  fs.writeFileSync(OUTPUT, artifact, 'utf8');
  console.log(`✓ 已生成 ${path.relative(ROOT, OUTPUT)}`);
  console.log(`  版本 ${version}`);
  console.log(`  可读源码 ${Buffer.byteLength(full)} 字节 → 产物 ${Buffer.byteLength(artifact)} 字节（${Math.round((1 - Buffer.byteLength(artifact) / Buffer.byteLength(full)) * 100)}% 压缩）`);
}

build().catch((error) => {
  console.error('✗ 构建失败：' + error.message);
  process.exit(1);
});
