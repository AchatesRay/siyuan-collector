// ==UserScript==
// @name         思源 GM 探针（临时）
// @namespace    https://github.com/AchatesRay/siyuan-collector
// @version      1.2.0
// @description  判定 GM 通道失败是按域名还是按服务器/IP：同 IP 换域名对照测试
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";
  if (window.__syGmProbeMounted) return;
  window.__syGmProbeMounted = true;

  var PROBE_VERSION = "1.2.0";
  var STAMP = String(Date.now());
  var TESTS = [
    { label: "A 原样", url: "https://www.leich.top/api/system/version" },
    { label: "B 加随机参数", url: "https://www.leich.top/api/system/version?cb=" + STAMP },
    { label: "C 大写主机", url: "https://WWW.LEICH.TOP/api/system/version" },
    { label: "D 末尾加点", url: "https://www.leich.top./api/system/version" },
    { label: "E 显式443", url: "https://www.leich.top:443/api/system/version" },
    { label: "F 同IP异名 sslip", url: "https://47-98-136-130.sslip.io/api/system/version" },
    { label: "G 原样重试", url: "https://www.leich.top/api/system/version" }
  ];

  function describe(value) {
    try {
      return JSON.stringify(value).slice(0, 300);
    } catch (error) {
      try {
        return String(value).slice(0, 200);
      } catch (inner) {
        return "[unserializable]";
      }
    }
  }

  function callGM(details) {
    return new Promise(function (resolve) {
      var started = Date.now();
      function done(result) {
        result.label = details.label;
        result.ms = Date.now() - started;
        resolve(result);
      }
      if (typeof GM_xmlhttpRequest !== "function") {
        done({ ok: false, detail: "GM_xmlhttpRequest 不存在" });
        return;
      }
      try {
        GM_xmlhttpRequest({
          method: "GET",
          url: details.url,
          timeout: 15000,
          onload: function (response) {
            var status = response && typeof response.status === "number" ? response.status : 0;
            done({
              ok: status >= 200 && status < 300,
              status: status,
              statusText: response && response.statusText,
              body: String((response && (response.responseText || response.response)) || ""),
              detail: status === 0 ? "onload 但 status=0：" + describe(response) : ""
            });
          },
          onerror: function (response) {
            done({ ok: false, status: response && response.status, detail: "onerror：" + describe(response) });
          },
          ontimeout: function () {
            done({ ok: false, detail: "timeout" });
          },
          onabort: function () {
            done({ ok: false, detail: "abort" });
          }
        });
      } catch (error) {
        done({ ok: false, detail: "throw：" + ((error && error.message) || error) });
      }
    });
  }

  function format(result) {
    var lines = [
      (result.ok ? "✅ 成功" : "❌ 失败") + " · " + result.label + " · " + result.ms + "ms"
    ];
    if (result.status) lines.push("HTTP " + result.status + (result.statusText ? " " + result.statusText : ""));
    if (result.detail) lines.push("原始错误：" + result.detail);
    if (result.body) lines.push("响应：" + String(result.body).replace(/\s+/g, " ").slice(0, 160));
    return lines.join("\n");
  }

  var box;
  var out;

  function emit(text) {
    out.textContent += text + "\n";
  }

  function mount() {
    var button = document.createElement("button");
    button.textContent = "GM探针";
    button.style.cssText =
      "position:fixed;right:12px;bottom:64px;z-index:2147483647;padding:8px 12px;border:0;border-radius:18px;" +
      "background:#7c3aed;color:#fff;font:600 13px/1.2 sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25);";

    box = document.createElement("div");
    box.style.cssText =
      "position:fixed;left:8px;right:8px;bottom:110px;max-height:52vh;overflow:auto;z-index:2147483646;" +
      "background:#fff;color:#111;border:1px solid #ddd;border-radius:10px;padding:10px;display:none;" +
      "box-shadow:0 6px 24px rgba(0,0,0,.18);font:12px/1.5 monospace;white-space:pre-wrap;word-break:break-all;";

    var head = document.createElement("div");
    head.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:6px;";
    var title = document.createElement("span");
    title.textContent = "GM 探针 v" + PROBE_VERSION;
    title.style.cssText = "flex:1;font:600 13px/1.4 sans-serif;color:#111;";
    var copy = document.createElement("button");
    copy.textContent = "复制";
    copy.style.cssText = "border:1px solid #ccc;background:#f7f7f7;border-radius:6px;padding:2px 8px;font-size:12px;";
    copy.onclick = function () {
      var text = out.textContent || "";
      try {
        if (typeof GM_setClipboard === "function") {
          GM_setClipboard(text);
        } else if (navigator.clipboard) {
          navigator.clipboard.writeText(text);
        }
        copy.textContent = "已复制";
        setTimeout(function () { copy.textContent = "复制"; }, 1200);
      } catch (error) {
        copy.textContent = "复制失败";
      }
    };
    var close = document.createElement("button");
    close.textContent = "×";
    close.style.cssText = "border:0;background:transparent;font-size:18px;line-height:1;";
    close.onclick = function () { box.style.display = "none"; };
    head.appendChild(title);
    head.appendChild(copy);
    head.appendChild(close);

    out = document.createElement("div");
    box.appendChild(head);
    box.appendChild(out);

    button.onclick = async function () {
      box.style.display = "block";
      button.disabled = true;
      out.textContent = "";
      emit("页面：" + location.href);
      emit("GM_xmlhttpRequest：" + (typeof GM_xmlhttpRequest === "function" ? "有" : "无"));
      for (var i = 0; i < TESTS.length; i += 1) {
        emit("\n────────────");
        emit("【" + (i + 1) + "/" + TESTS.length + "】" + TESTS[i].label + " " + TESTS[i].url);
        var result = await callGM(TESTS[i]);
        emit(format(result));
      }
      emit("\n探针结束。点「复制」发我。");
      button.disabled = false;
    };

    document.body.appendChild(button);
    document.body.appendChild(box);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
