#!/usr/bin/env node
/**
 * 思源收藏油猴版 · 发版前自检
 *
 * 用途：node tools/build-userscript.js 生成产物后、打 tag 之前先跑一遍，
 *       确认元数据块合法、build-version 与 @version 一致、
 *       更新地址是 GitHub Releases 固定链接、文件没有 BOM、语法没问题。
 *
 * 用法：
 *   node tools/check-userscript.js            自检
 *   node tools/check-userscript.js --tag v0.9.8   同时核对将要打的 tag
 *
 * 退出码：0 = 通过；1 = 有 FAIL，别打 tag。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'tampermonkey', 'siyuan-collector.user.js');
const FILE_REL = 'tampermonkey/siyuan-collector.user.js';
const FILE_NAME = path.basename(FILE);
const UPDATE_BASE = 'https://github.com/AchatesRay/siyuan-collector/releases/latest/download/';

const tagArgIdx = process.argv.indexOf('--tag');
const EXPECT_TAG = tagArgIdx > -1 ? process.argv[tagArgIdx + 1] : null;

let pass = 0;
const errors = [];
const warns = [];
const ok = m => { pass++; console.log('  [PASS] ' + m); };
const bad = m => { errors.push(m); console.log('  [FAIL] ' + m); };
const warn = m => { warns.push(m); console.log('  [WARN] ' + m); };

console.log('思源收藏油猴版 · 发版前自检');
console.log('文件：' + FILE_REL);
console.log('');

/* ---------- 1. 文件与元数据块 ---------- */
console.log('[1/5] 文件与元数据块');
if (!fs.existsSync(FILE)) {
  bad('文件不存在');
  console.log('\n无法继续。');
  process.exit(1);
}

const buf = fs.readFileSync(FILE);
if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
  bad('文件带 UTF-8 BOM，油猴会认不出元数据块（首字节必须是 /）');
} else {
  ok('无 BOM，首字节 0x' + buf[0].toString(16));
}

const text = buf.toString('utf8');
const lines = text.split(/\r?\n/);
if (lines[0].trim() === '// ==UserScript==') ok('首行是 // ==UserScript==');
else bad('首行不是 // ==UserScript==，实际：' + JSON.stringify(lines[0].slice(0, 40)));

const endIdx = lines.findIndex((l, i) => i > 0 && l.trim() === '// ==/UserScript==');
if (endIdx < 0) bad('找不到 // ==/UserScript== 结束标记');
else ok('结束标记在第 ' + (endIdx + 1) + ' 行');

const meta = {};
for (let i = 1; i < (endIdx > 0 ? endIdx : 0); i++) {
  const m = lines[i].match(/^\/\/\s+@([\w:-]+)\s+(.*)$/);
  if (m) {
    const key = m[1];
    if (meta[key] === undefined) meta[key] = m[2].trim();
  }
}

/* ---------- 2. 必填字段 ---------- */
console.log('');
console.log('[2/5] 元数据字段');
for (const k of ['name', 'namespace', 'version', 'description', 'match', 'updateURL', 'downloadURL']) {
  if (meta[k]) ok('@' + k + ' = ' + (k === 'version' ? meta[k] : String(meta[k]).slice(0, 70)));
  else bad('缺少 @' + k);
}
if (meta.grant) {
  const grants = lines.filter(l => /^\/\/\s+@grant\s+/.test(l)).length;
  ok('@grant 共 ' + grants + ' 条');
} else {
  warn('没有任何 @grant，确认脚本真的不需要 GM_* 接口');
}

/* ---------- 3. 版本一致性 ---------- */
console.log('');
console.log('[3/5] 版本号一致性');
const ver = meta.version;
if (!ver) {
  bad('无法检查版本（@version 缺失）');
} else if (!/^\d+(\.\d+){1,3}$/.test(ver)) {
  bad('@version 不是点分数字：' + ver + '（油猴按点分数字比较，别带后缀）');
} else {
  ok('@version = ' + ver);
  const m = text.match(/^\/\/ build-version:\s*(\S+)\s*$/m);
  if (!m) {
    bad('脚本里没找到 build-version 标记，请用 node tools/build-userscript.js 重新构建');
  } else if (m[1] === ver) {
    ok('脚本内 build-version 与 @version 一致（' + m[1] + '）');
  } else {
    bad('脚本内 build-version=' + m[1] + ' 与 @version=' + ver + ' 不一致，界面上会显示错版本');
  }
  if (EXPECT_TAG) {
    const want = EXPECT_TAG.replace(/^v/i, '');
    if (want === ver) ok('与待发布 tag ' + EXPECT_TAG + ' 一致');
    else bad('待发布 tag ' + EXPECT_TAG + ' 与 @version ' + ver + ' 不一致，Actions 会拒绝发布');
  } else {
    warn('未传 --tag，跳过 tag 核对（发版建议加 --tag v' + ver + '）');
  }
}

/* ---------- 4. 更新地址 ---------- */
console.log('');
console.log('[4/5] 更新地址');
if (!meta.updateURL) {
  bad('没有 @updateURL，装了这个版本也不会自动更新');
} else if (!/^https:\/\//.test(meta.updateURL)) {
  bad('@updateURL 必须是 https：' + meta.updateURL);
} else if (!meta.updateURL.startsWith(UPDATE_BASE)) {
  bad('@updateURL 不是约定的 Releases 固定链接：' + meta.updateURL);
} else if (!meta.updateURL.endsWith('/' + FILE_NAME)) {
  bad('@updateURL 指向的文件名应为 ' + FILE_NAME + '：' + meta.updateURL);
} else {
  ok('@updateURL 是 Releases latest 固定链接');
}
if (meta.downloadURL && meta.updateURL && meta.downloadURL === meta.updateURL) {
  ok('@downloadURL 与 @updateURL 相同');
} else if (meta.downloadURL && /^https:\/\//.test(meta.downloadURL)) {
  ok('@downloadURL 单独指向 ' + meta.downloadURL.slice(0, 70));
} else if (meta.downloadURL) {
  bad('@downloadURL 不是 https：' + meta.downloadURL);
}

/* ---------- 5. 语法 ---------- */
console.log('');
console.log('[5/5] 脚本语法（node --check）');
const res = spawnSync(process.execPath, ['--check', FILE], { encoding: 'utf8' });
if (res.status === 0) ok('语法检查通过');
else bad('语法错误：' + String(res.stderr || '').split('\n').slice(0, 2).join(' '));

/* ---------- 结论 ---------- */
console.log('');
console.log('[结论] 通过 ' + pass + ' 项，失败 ' + errors.length + ' 项，警告 ' + warns.length + ' 项');
if (errors.length) {
  console.log('');
  console.log('先修掉 FAIL 再打 tag。');
  process.exit(1);
}
console.log('');
console.log('下一步：');
console.log('  1) git add -A && git commit -m "chore: ' + (ver || 'x.y.z') + '"');
console.log('  2) git tag v' + (ver || 'x.y.z') + ' && git push origin main --tags');
console.log('  3) 等 Actions 绿了，确认 ' + UPDATE_BASE + FILE_NAME + ' 能下到 v' + (ver || 'x.y.z'));
process.exit(0);
