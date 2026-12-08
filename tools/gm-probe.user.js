// ==UserScript==
// @name         思源 GM 探针（临时）
// @namespace    https://github.com/AchatesRay/siyuan-collector
// @version      2.0.0
// @description  抓取 GM_xmlhttpRequest 完整生命周期与多种请求通道的运行时对比
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @grant        GM_setClipboard
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";
  if (window.__syGmTraceMounted) return;
  window.__syGmTraceMounted = true;

  var TRACE_VERSION = "2.0.0";
  var STAMP = String(Date.now());
  var TARGET = "https://www.leich.top/api/system/version?cb=" + STAMP;
  var CONTROL = "https://www.howsmyssl.com/a/check?cb=" + STAMP;

  function now() {
    return Math.round(performance.now());
  }

  function describe(value) {
    try {
      return JSON.stringify(value, function (key, val) {
        if (typeof val === "function") return "[function]";
        return val;
      }).slice(0, 500);
    } catch (error) {
      try {
        return String(value).slice(0, 300);
      } catch (inner) {
        return "[unserializable]";
      }
    }
  }

  function snapshot(res) {
    var out = {};
    if (!res) return out;
    ["readyState", "status", "statusText", "responseText", "response", "finalUrl", "responseHeaders"].forEach(function (key) {
      try {
        var val = res[key];
        if (typeof val === "string") out[key] = val.slice(0, 120);
        else if (val !== undefined) out[key] = val;
      } catch (error) {
        out[key] = "[throws]";
      }
    });
    return out;
  }

  function makeRecorder(label) {
    var started = performance.now();
    var events = [];
    var settled = false;
    return {
      label: label,
      events: events,
      log: function (name, extra) {
        events.push({
          t: Math.round(performance.now() - started),
          name: name,
          extra: extra || null
        });
      },
      finish: function (ok, detail) {
        if (settled) return null;
        settled = true;
        return {
          label: label,
          ok: ok,
          detail: detail || "",
          ms: Math.round(performance.now() - started),
          events: events
        };
      },
      isSettled: function () { return settled; }
    };
  }

  function probeLegacy(rec, url) {
    return new Promise(function (resolve) {
      if (typeof GM_xmlhttpRequest !== "function") {
        resolve(rec.finish(false, "GM_xmlhttpRequest 不存在"));
        return;
      }
      rec.log("call");
      var request = {
        method: "GET",
        url: url,
        timeout: 15000,
        onloadstart: function () {
          rec.log("loadstart", { readyState: this && this.readyState });
        },
        onprogress: function (event) {
          rec.log("progress", { loaded: event && event.loaded, total: event && event.total });
        },
        onreadystatechange: function () {
          rec.log("readystatechange", { readyState: this && this.readyState, status: this && this.status });
        },
        onload: function (response) {
          rec.log("load", snapshot(response));
          var status = response && response.status;
          resolve(rec.finish(status >= 200 && status < 300, "HTTP " + status));
        },
        onerror: function (response) {
          rec.log("error", snapshot(response));
          resolve(rec.finish(false, "onerror " + describe(snapshot(response))));
        },
        ontimeout: function () {
          rec.log("timeout");
          resolve(rec.finish(false, "timeout"));
        },
        onabort: function () {
          rec.log("abort");
          resolve(rec.finish(false, "abort"));
        }
      };
      try {
        GM_xmlhttpRequest(request);
      } catch (error) {
        rec.log("throw", { message: error && error.message });
        resolve(rec.finish(false, "throw " + ((error && error.message) || error)));
      }
    });
  }

  function probeModern(rec, url) {
    return new Promise(function (resolve) {
      if (!(typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function")) {
        resolve(rec.finish(false, "GM.xmlHttpRequest 不存在"));
        return;
      }
      rec.log("call");
      var request = {
        method: "GET",
        url: url,
        timeout: 15000,
        onloadstart: function () {
          rec.log("loadstart", { readyState: this && this.readyState });
        },
        onprogress: function (event) {
          rec.log("progress", { loaded: event && event.loaded, total: event && event.total });
        },
        onreadystatechange: function () {
          rec.log("readystatechange", { readyState: this && this.readyState, status: this && this.status });
        },
        onload: function (response) {
          rec.log("load", snapshot(response));
          var status = response && response.status;
          resolve(rec.finish(status >= 200 && status < 300, "HTTP " + status));
        },
        onerror: function (response) {
          rec.log("error", snapshot(response));
          resolve(rec.finish(false, "onerror " + describe(snapshot(response))));
        },
        ontimeout: function () {
          rec.log("timeout");
          resolve(rec.finish(false, "timeout"));
        }
      };
      try {
        var promise = GM.xmlHttpRequest(request);
        rec.log("returned", { isPromise: !!(promise && typeof promise.then === "function") });
        if (promise && typeof promise.then === "function") {
          promise.then(
            function (response) {
              rec.log("promise.then", snapshot(response));
              var status = response && response.status;
              resolve(rec.finish(status >= 200 && status < 300, "HTTP " + status));
            },
            function (error) {
              rec.log("promise.reject", { error: describe(error) });
              resolve(rec.finish(false, "reject " + describe(error)));
            }
          );
        }
      } catch (error) {
        rec.log("throw", { message: error && error.message });
        resolve(rec.finish(false, "throw " + ((error && error.message) || error)));
      }
    });
  }

  function probeFetch(rec, url) {
    return new Promise(function (resolve) {
      rec.log("call");
      var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, 15000) : 0;
      fetch(url, { method: "GET", credentials: "omit", signal: controller ? controller.signal : undefined }).then(
        function (response) {
          if (timer) clearTimeout(timer);
          rec.log("response", { status: response.status, type: response.type, redirected: response.redirected });
          return response.text().then(function (text) {
            rec.log("body", { length: text.length, head: text.slice(0, 80) });
            resolve(rec.finish(response.ok, "HTTP " + response.status));
          });
        },
        function (error) {
          if (timer) clearTimeout(timer);
          rec.log("reject", { message: (error && error.message) || String(error) });
          resolve(rec.finish(false, "fetch reject " + ((error && error.message) || error)));
        }
      );
    });
  }

  function probeXHR(rec, url) {
    return new Promise(function (resolve) {
      rec.log("call");
      var xhr = new XMLHttpRequest();
      xhr.open("GET", url, true);
      xhr.timeout = 15000;
      xhr.onreadystatechange = function () {
        rec.log("readystatechange", { readyState: xhr.readyState, status: xhr.status });
      };
      xhr.onload = function () {
        resolve(rec.finish(xhr.status >= 200 && xhr.status < 300, "HTTP " + xhr.status));
      };
      xhr.onerror = function () {
        rec.log("error", { status: xhr.status });
        resolve(rec.finish(false, "xhr onerror"));
      };
      xhr.ontimeout = function () {
        rec.log("timeout");
        resolve(rec.finish(false, "xhr timeout"));
      };
      try {
        xhr.send();
      } catch (error) {
        rec.log("throw", { message: error && error.message });
        resolve(rec.finish(false, "throw " + ((error && error.message) || error)));
      }
    });
  }

  function formatTrace(result) {
    if (!result) return "（无结果）";
    var lines = [
      (result.ok ? "✅ 成功" : "❌ 失败") + " · " + result.label + " · " + result.ms + "ms" +
        (result.detail ? " · " + result.detail : "")
    ];
    (result.events || []).forEach(function (event) {
      lines.push("  +" + event.t + "ms " + event.name + (event.extra ? " " + describe(event.extra) : ""));
    });
    return lines.join("\n");
  }

  var out;
  var box;
  var button;

  function emit(text) {
    out.textContent += text + "\n";
  }

  function envLines() {
    var lines = [];
    lines.push("探针版本：" + TRACE_VERSION);
    lines.push("页面：" + location.href);
    lines.push("可见性：" + document.visibilityState);
    lines.push("在线：" + navigator.onLine);
    if (navigator.connection) {
      var c = navigator.connection;
      lines.push("网络：" + [c.effectiveType, c.rtt ? "rtt=" + c.rtt : "", c.downlink ? "down=" + c.downlink : ""].filter(Boolean).join(" "));
    }
    try {
      if (typeof GM_info !== "undefined" && GM_info) {
        lines.push("脚本管理器：" + (GM_info.scriptHandler || "") + " " + (GM_info.version || ""));
        if (GM_info.script) lines.push("脚本版本：" + GM_info.script.version);
      }
    } catch (error) {
      lines.push("GM_info 读取失败：" + ((error && error.message) || error));
    }
    lines.push("legacy GM_xmlhttpRequest：" + (typeof GM_xmlhttpRequest === "function" ? "有" : "无"));
    lines.push("modern GM.xmlHttpRequest：" + (typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function" ? "有" : "无"));
    lines.push("fetch：" + (typeof fetch === "function" ? "有" : "无"));
    return lines;
  }

  function mount() {
    button = document.createElement("button");
    button.textContent = "GM追踪";
    button.style.cssText =
      "position:fixed;right:12px;bottom:64px;z-index:2147483647;padding:8px 12px;border:0;border-radius:18px;" +
      "background:#0f766e;color:#fff;font:600 13px/1.2 sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25);";

    box = document.createElement("div");
    box.style.cssText =
      "position:fixed;left:8px;right:8px;bottom:110px;max-height:60vh;overflow:auto;z-index:2147483646;" +
      "background:#fff;color:#111;border:1px solid #ddd;border-radius:10px;padding:10px;display:none;" +
      "box-shadow:0 6px 24px rgba(0,0,0,.18);font:11px/1.55 monospace;white-space:pre-wrap;word-break:break-all;";

    var head = document.createElement("div");
    head.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:6px;";
    var title = document.createElement("span");
    title.textContent = "GM 追踪 v" + TRACE_VERSION;
    title.style.cssText = "flex:1;font:600 13px/1.4 sans-serif;color:#111;";
    var copy = document.createElement("button");
    copy.textContent = "复制";
    copy.style.cssText = "border:1px solid #ccc;background:#f7f7f7;border-radius:6px;padding:2px 8px;font-size:12px;";
    copy.onclick = function () {
      var text = out.textContent || "";
      try {
        if (typeof GM_setClipboard === "function") GM_setClipboard(text);
        else if (navigator.clipboard) navigator.clipboard.writeText(text);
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
      emit(envLines().join("\n"));

      var plan = [
        ["1 legacy GM → 思源", probeLegacy, TARGET],
        ["2 modern GM → 思源", probeModern, TARGET],
        ["3 legacy GM → 对照", probeLegacy, CONTROL],
        ["4 modern GM → 对照", probeModern, CONTROL],
        ["5 页面 fetch → 思源", probeFetch, TARGET],
        ["6 XHR → 思源", probeXHR, TARGET]
      ];

      for (var i = 0; i < plan.length; i += 1) {
        emit("\n────────────");
        emit("【" + plan[i][0] + "】" + plan[i][2]);
        var rec = makeRecorder(plan[i][0]);
        var result;
        try {
          result = await plan[i][1](rec, plan[i][2]);
        } catch (error) {
          result = rec.finish(false, "外层异常 " + ((error && error.message) || error));
        }
        emit(formatTrace(result));
      }
      emit("\n追踪结束。点「复制」发我。");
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
