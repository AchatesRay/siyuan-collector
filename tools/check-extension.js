#!/usr/bin/env node
/**
 * 思源收藏插件 · 改动后自检（Chrome 扩展版）
 *
 * 用途：改完插件代码、要在 chrome://extensions 里点「重新加载」之前先跑一遍，
 *       确认清单合法、引用文件齐全、脚本没有语法错误、中英文案键对齐，
 *       避免 Chrome 读到半截文件或用坏清单把扩展标记为「损坏」。
 *
 * 用法：
 *   node tools/check-extension.js          只做自检
 *   node tools/check-extension.js --open   自检通过后顺手打开 chrome://extensions
 *
 * 退出码：0 = 全部通过；1 = 有 FAIL，先修再重载。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OPEN = process.argv.includes('--open');

let pass = 0;
const errors = [];
const warns = [];

function rel(p) { return path.relative(ROOT, p).replace(/\\/g, '/'); }
function abs(p) { return path.join(ROOT, p); }
function ok(msg) { pass++; console.log('  [PASS] ' + msg); }
function bad(msg) { errors.push(msg); console.log('  [FAIL] ' + msg); }
function warn(msg) { warns.push(msg); console.log('  [WARN] ' + msg); }

console.log('思源收藏插件 · 更新前自检');
console.log('目录：' + ROOT);
console.log('');

/* ---------- 1. 清单 ---------- */
console.log('[1/5] 清单 manifest.json');
let manifest = null;
if (!fs.existsSync(abs('manifest.json'))) {
  bad('manifest.json 不存在');
} else {
  try {
    manifest = JSON.parse(fs.readFileSync(abs('manifest.json'), 'utf8'));
    ok('JSON 可以解析');
  } catch (e) {
    bad('manifest.json 解析失败：' + e.message);
  }
}

if (manifest) {
  if (manifest.manifest_version === 3) ok('manifest_version = 3');
  else bad('manifest_version 应为 3，实际 ' + manifest.manifest_version);

  if (manifest.version) ok('版本号 ' + manifest.version);
  else bad('缺少 version 字段');

  // 未打包扩展若带 update_url，Chrome 会去应用商店核对并判定「商店中不存在」，
  // 这是插件被自动停用/消失的已知诱因之一，必须保持缺省。
  if (manifest.update_url) {
    bad('manifest 含 update_url（未打包扩展会被判商店不存在而停用），请删除');
  } else {
    ok('未设置 update_url（未打包扩展的正确做法）');
  }

  if (manifest.background && manifest.background.service_worker) {
    ok('后台入口 ' + manifest.background.service_worker);
  } else {
    bad('缺少 background.service_worker');
  }

  // 清单内所有本地文件引用都要真实存在
  const refs = [];
  if (manifest.background && manifest.background.service_worker) refs.push(manifest.background.service_worker);
  if (manifest.side_panel && manifest.side_panel.default_path) refs.push(manifest.side_panel.default_path);
  if (manifest.action && manifest.action.default_popup) refs.push(manifest.action.default_popup);
  for (const set of [manifest.icons, manifest.action && manifest.action.default_icon]) {
    if (set) for (const k of Object.keys(set)) refs.push(set[k]);
  }
  let missing = 0;
  for (const r of new Set(refs)) {
    if (!fs.existsSync(abs(r))) { bad('清单引用的文件不存在：' + r); missing++; }
  }
  if (!missing) ok('清单引用的 ' + new Set(refs).size + ' 个文件都在');
}

/* ---------- 2. 页面引用 ---------- */
console.log('');
console.log('[2/5] sidepanel 页面引用');
if (!manifest || !manifest.side_panel || !manifest.side_panel.default_path) {
  warn('没有 side_panel，跳过');
} else {
  const htmlPath = manifest.side_panel.default_path;
  const htmlDir = path.dirname(htmlPath);
  const html = fs.readFileSync(abs(htmlPath), 'utf8');
  const re = /(?:src|href)\s*=\s*"([^"]+)"/g;
  let m, count = 0, miss = 0;
  while ((m = re.exec(html))) {
    const url = m[1];
    if (/^(https?:|data:|#|chrome-extension:)/i.test(url)) continue;
    const target = path.posix.normalize(path.posix.join(htmlDir.replace(/\\/g, '/'), url.split('?')[0]));
    count++;
    if (!fs.existsSync(abs(target))) { bad(htmlPath + ' 引用不存在：' + target); miss++; }
  }
  if (!miss) ok(htmlPath + ' 的 ' + count + ' 个本地引用都在');
}

/* ---------- 3. 脚本语法 ---------- */
console.log('');
console.log('[3/5] 脚本语法（node --check）');
const jsFiles = [];
(function walk(dir) {
  for (const ent of fs.readdirSync(abs(dir), { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'Output' || ent.name === 'build' || ent.name.startsWith('.')) continue;
    const r = path.posix.join(dir.replace(/\\/g, '/'), ent.name);
    if (ent.isDirectory()) walk(r);
    else if (ent.name.endsWith('.js') && !r.startsWith('tampermonkey/') && !r.startsWith('legacy/')) jsFiles.push(r);
  }
})('.');
let jsBad = 0;
for (const f of jsFiles.sort()) {
  const res = spawnSync(process.execPath, ['--check', abs(f)], { encoding: 'utf8' });
  if (res.status !== 0) {
    bad(f + ' 语法错误：' + String(res.stderr || '').split('\n')[0]);
    jsBad++;
  }
}
if (!jsBad) ok(jsFiles.length + ' 个脚本语法正常');

/* ---------- 4. 文案键 ---------- */
console.log('');
console.log('[4/5] 中英文案（_locales）');
const localesDir = abs('_locales');
if (!fs.existsSync(localesDir)) {
  warn('没有 _locales 目录，跳过');
} else {
  const locales = fs.readdirSync(localesDir).filter(d => fs.existsSync(path.join(localesDir, d, 'messages.json')));
  const maps = {};
  for (const loc of locales) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(localesDir, loc, 'messages.json'), 'utf8'));
      const keys = new Set();
      for (const k of Object.keys(raw)) {
        if (raw[k] && typeof raw[k].message === 'string') keys.add(k);
        else { bad(loc + ' 的键 ' + k + ' 缺少 message 字段'); }
      }
      maps[loc] = keys;
      ok(loc + '：' + keys.size + ' 个键，JSON 合法');
    } catch (e) {
      bad(loc + '/messages.json 解析失败：' + e.message);
    }
  }
  const base = manifest && manifest.default_locale && maps[manifest.default_locale] ? manifest.default_locale : Object.keys(maps)[0];
  if (base) {
    for (const loc of Object.keys(maps)) {
      if (loc === base) continue;
      const a = maps[base], b = maps[loc];
      const onlyA = [...a].filter(k => !b.has(k));
      const onlyB = [...b].filter(k => !a.has(k));
      if (onlyA.length || onlyB.length) {
        bad(loc + ' 与 ' + base + ' 键不一致：缺 ' + onlyA.length + '，多 ' + onlyB.length +
          (onlyA.length ? '（如 ' + onlyA.slice(0, 3).join(', ') + '）' : ''));
      } else {
        ok(loc + ' 与 ' + base + ' 键一致（' + a.size + '）');
      }
    }
    // 清单里的 __MSG_x__ 必须能在默认语言里找到
    const text = fs.readFileSync(abs('manifest.json'), 'utf8');
    const used = [...text.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)].map(m => m[1]);
    const missKeys = [...new Set(used)].filter(k => !maps[base].has(k));
    if (missKeys.length) bad('清单引用了不存在的文案键：' + missKeys.join(', '));
    else ok('清单引用的 ' + new Set(used).size + ' 个文案键都存在');
  }
}

/* ---------- 5. 结论 ---------- */
console.log('');
console.log('[5/5] 结论');
console.log('  通过 ' + pass + ' 项，失败 ' + errors.length + ' 项，警告 ' + warns.length + ' 项');

if (errors.length) {
  console.log('');
  console.log('先修掉上面的 FAIL 再重载，否则 Chrome 可能把扩展标成「损坏」。');
  process.exit(1);
}

console.log('');
console.log('自检通过。下一步：在 chrome://extensions 里点本扩展卡片上的「重新加载」，');
console.log('重载后确认卡片版本号与本清单一致，并确认 Service Worker 不再显示「（无效）」。');

if (OPEN) {
  try {
    const child = spawn('cmd.exe', ['/c', 'start', '', 'chrome', 'chrome://extensions/'], {
      detached: true, stdio: 'ignore', windowsHide: true
    });
    child.unref();
    console.log('已尝试打开 chrome://extensions 。');
  } catch (e) {
    console.log('自动打开扩展页失败（' + e.message + '），请手动打开 chrome://extensions 。');
  }
}
process.exit(0);
