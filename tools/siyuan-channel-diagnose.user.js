// ==UserScript==
// @name         思源通道体检（临时）
// @namespace    https://github.com/AchatesRay/siyuan-collector
// @version      1.5.0
// @description  分级测试脚本后台通道与思源接口，测完可删
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @grant        GM_setClipboard
// @connect      *
// @run-at       document-idle
// ==/UserScript==
(function () {
  "use strict";
  if (window.__syDiagMounted) return;
  window.__syDiagMounted = true;

  var DIAG_VERSION = "1.5.0";
  var DEFAULT_BASE = "https://www.leich.top";
  var SIYUAN_IP = "47.98.136.130";
  var BROWSER_UA =
    "Mozilla/5.0 (Linux; Android 16; MEP-AN00 Build/HONORMEP-AN00) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/138.0.7204.179 Mobile Safari/537.36";

  function hasLegacyGM() {
    return typeof GM_xmlhttpRequest === "function";
  }

  function hasModernGM() {
    return typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function";
  }

  function describe(value) {
    if (value == null) return String(value);
    if (typeof value === "string") return value.slice(0, 200);
    try {
      var seen = [];
      return JSON.stringify(value, function (key, val) {
        if (typeof val === "function") return "[function]";
        if (typeof val === "object" && val !== null) {
          if (seen.indexOf(val) >= 0) return "[circular]";
          seen.push(val);
        }
        return val;
      }).slice(0, 300);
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
        result.channel = "gm";
        result.ms = Date.now() - started;
        resolve(result);
      }
      if (!hasLegacyGM() && !hasModernGM()) {
        done({ ok: false, detail: "GM_xmlhttpRequest 不存在" });
        return;
      }
      var request = {
        method: details.method || "GET",
        url: details.url,
        headers: details.headers || {},
        timeout: details.timeout || 15000,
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
          done({
            ok: false,
            status: response && response.status,
            detail: "onerror：" + describe(response)
          });
        },
        ontimeout: function () {
          done({ ok: false, detail: "timeout" });
        },
        onabort: function () {
          done({ ok: false, detail: "abort" });
        }
      };
      if (details.data !== undefined) request.data = details.data;
      try {
        if (hasLegacyGM()) {
          GM_xmlhttpRequest(request);
          return;
        }
        GM.xmlHttpRequest(request).then(
          function (response) {
            request.onload(response);
          },
          function (error) {
            done({ ok: false, detail: "reject：" + describe(error) });
          }
        );
      } catch (error) {
        done({ ok: false, detail: "throw：" + (error && error.message) });
      }
    });
  }

  function callFetch(url, init, label) {
    var started = Date.now();
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 15000) : 0;
    var options = Object.assign({ credentials: "omit" }, init || {});
    if (controller) options.signal = controller.signal;
    return fetch(url, options).then(
      function (response) {
        if (timer) clearTimeout(timer);
        return response.text().then(function (text) {
          return {
            label: label,
            channel: "page",
            ok: response.ok,
            status: response.status,
            body: text,
            ms: Date.now() - started
          };
        });
      },
      function (error) {
        if (timer) clearTimeout(timer);
        return {
          label: label,
          channel: "page",
          ok: false,
          detail: "fetch 抛错：" + ((error && error.message) || error),
          ms: Date.now() - started
        };
      }
    );
  }

  function formatResult(result) {
    var lines = [
      (result.ok ? "✅ 成功" : "❌ 失败") + " · " + result.label + " · 通道 " + result.channel + " · " + result.ms + "ms"
    ];
    if (result.status) lines.push("HTTP " + result.status + (result.statusText ? " " + result.statusText : ""));
    if (result.detail) lines.push("原始错误：" + result.detail);
    if (result.body) lines.push("响应：" + String(result.body).replace(/\s+/g, " ").slice(0, 200));
    return lines.join("\n");
  }

  function copyText(text) {
    try {
      if (typeof GM_setClipboard === "function") {
        GM_setClipboard(text);
        return true;
      }
    } catch (error) {
      // 继续用下面的兜底方式
    }
    try {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
  }

  function openPanel() {
    var wrap = document.createElement("div");
    wrap.style.cssText =
      "position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;";

    var card = document.createElement("div");
    card.style.cssText =
      "background:#fff;color:#111;width:100%;max-height:88vh;border-radius:14px 14px 0 0;display:flex;flex-direction:column;font:12px/1.6 monospace;";

    var bar = document.createElement("div");
    bar.style.cssText =
      "display:flex;gap:8px;padding:10px 12px;border-bottom:1px solid #ddd;align-items:center;";

    var title = document.createElement("span");
    title.textContent = "思源通道体检 v" + DIAG_VERSION;
    title.style.cssText = "flex:1;font:600 14px/1.4 sans-serif;color:#111;";

    function makeButton(text, background) {
      var button = document.createElement("button");
      button.textContent = text;
      button.style.cssText =
        "border:0;border-radius:8px;padding:6px 10px;font-size:12px;color:#fff;background:" + background + ";";
      return button;
    }

    var startButton = makeButton("开始", "#3b6ef6");
    var copyButton = makeButton("复制", "#4b5563");
    var closeButton = makeButton("关闭", "#9ca3af");

    bar.appendChild(title);
    bar.appendChild(startButton);
    bar.appendChild(copyButton);
    bar.appendChild(closeButton);

    var pre = document.createElement("pre");
    pre.style.cssText =
      "flex:1;overflow:auto;margin:0;padding:10px 12px 24px;white-space:pre-wrap;word-break:break-all;font:12px/1.6 monospace;";

    card.appendChild(bar);
    card.appendChild(pre);
    wrap.appendChild(card);
    document.documentElement.appendChild(wrap);

    function emit(text) {
      pre.textContent += text + "\n";
      pre.scrollTop = pre.scrollHeight;
    }

    closeButton.addEventListener("click", function () {
      wrap.remove();
    });

    copyButton.addEventListener("click", function () {
      var ok = copyText(pre.textContent);
      copyButton.textContent = ok ? "已复制" : "复制失败";
      setTimeout(function () {
        copyButton.textContent = "复制";
      }, 1500);
    });

    startButton.addEventListener("click", function () {
      startButton.disabled = true;
      startButton.textContent = "测试中…";
      pre.textContent = "";
      var base = prompt("思源地址", localStorage.getItem("syDiagBase") || DEFAULT_BASE);
      if (!base) {
        startButton.disabled = false;
        startButton.textContent = "开始";
        return;
      }
      base = base.trim();
      try {
        localStorage.setItem("syDiagBase", base);
      } catch (error) {
        // 忽略存储失败
      }
      var token = prompt("思源 Token（没有就留空）", "") || "";
      run(base, token.trim(), emit).then(
        function () {
          startButton.disabled = false;
          startButton.textContent = "重新体检";
          emit("\n体检结束。点「复制」把结果发给开发者。");
        },
        function (error) {
          startButton.disabled = false;
          startButton.textContent = "重新体检";
          emit("\n体检异常：" + ((error && error.message) || error));
        }
      );
    });
  }

  async function run(base, token, emit) {
    var root = base.replace(/\/+$/, "");
    var handler = "未知";
    try {
      if (typeof GM_info !== "undefined" && GM_info) {
        handler = (GM_info.scriptHandler || "未知") + " " + (GM_info.version || "");
      }
    } catch (error) {
      handler = "读取失败";
    }

    emit("【环境】");
    emit("体检脚本版本：" + DIAG_VERSION);
    emit("提示：在思源页面本身上运行，网页出口 IP 这一项才最准。");
    emit("页面地址：" + location.href);
    emit("脚本管理器：" + handler);
    emit("GM_xmlhttpRequest：" + (hasLegacyGM() ? "有" : "无"));
    emit("GM.xmlHttpRequest：" + (hasModernGM() ? "有" : "无"));
    emit("GM_setClipboard：" + (typeof GM_setClipboard === "function" ? "有" : "无"));
    emit("User-Agent：" + navigator.userAgent);

    var tests = [
      {
        label: "后台→百度（HTTPS 基线）",
        fn: function () {
          return callGM({ label: "后台→百度（HTTPS 基线）", method: "GET", url: "https://www.baidu.com/" });
        }
      },
      {
        label: "后台→同 CA 对照站（51.ruyo.net）",
        fn: function () {
          return callGM({
            label: "后台→同 CA 对照站（51.ruyo.net）",
            method: "GET",
            url: "https://51.ruyo.net/"
          });
        }
      },
      {
        label: "后台→howsmyssl（TLS 版本）",
        fn: function () {
          return callGM({
            label: "后台→howsmyssl（TLS 版本）",
            method: "GET",
            url: "https://www.howsmyssl.com/a/check"
          });
        }
      },
      {
        label: "后台→httpbin（请求头/UA）",
        fn: function () {
          return callGM({
            label: "后台→httpbin（请求头/UA）",
            method: "GET",
            url: "https://httpbin.org/headers"
          });
        }
      },
      {
        label: "后台→思源 HTTPS",
        fn: function () {
          return callGM({ label: "后台→思源 HTTPS", method: "GET", url: root + "/api/system/version" });
        }
      },
      {
        label: "后台→思源 HTTP（80 端口）",
        fn: function () {
          return callGM({
            label: "后台→思源 HTTP（80 端口）",
            method: "GET",
            url: root.replace(/^https:/, "http:") + "/api/system/version"
          });
        }
      },
      {
        label: "后台→思源 IP 直连",
        fn: function () {
          return callGM({
            label: "后台→思源 IP 直连",
            method: "GET",
            url: "https://" + SIYUAN_IP + "/api/system/version"
          });
        }
      }
    ];

    if (token) {
      tests.push({
        label: "后台→思源 笔记本列表（带 Token）",
        fn: function () {
          return callGM({
            label: "后台→思源 笔记本列表（带 Token）",
            method: "POST",
            url: root + "/api/notebook/lsNotebooks",
            headers: {
              "Content-Type": "application/json",
              "Authorization": "Token " + token
            },
            data: "{}"
          });
        }
      });
    }

    tests.push({
      label: "网页直连→思源 version（对照组）",
      fn: function () {
        return callFetch(root + "/api/system/version", { method: "GET" }, "网页直连→思源 version（对照组）");
      }
    });

    for (var index = 0; index < tests.length; index += 1) {
      emit("\n" + "────────────");
      emit("【" + (index + 1) + "/" + tests.length + "】" + tests[index].label);
      var result = await tests[index].fn();
      emit(formatResult(result));
    }
  }

  function mount() {
    var button = document.createElement("button");
    button.textContent = "思源体检";
    button.style.cssText =
      "position:fixed;right:12px;bottom:110px;z-index:2147483647;padding:8px 12px;border:0;border-radius:18px;" +
      "background:#3b6ef6;color:#fff;font-size:13px;box-shadow:0 2px 8px rgba(0,0,0,.3);";
    button.addEventListener("click", openPanel);
    document.documentElement.appendChild(button);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
