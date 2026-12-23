/**
 * A device as its owner knows it, read from the browser's own description:
 * "Chrome on Windows", "iPhone". Null when it says nothing we recognise.
 */
"use strict";

function deviceName(userAgent, lang = "en") {
  const s = String(userAgent || "");
  const os = /iPhone/.test(s) ? "iPhone"
    : /iPad/.test(s) ? "iPad"
    : /Android/.test(s) ? "Android"
    : /Mac OS X|Macintosh/.test(s) ? "Mac"
    : /Windows/.test(s) ? "Windows"
    : /Linux/.test(s) ? "Linux"
    : null;
  const browser = /Edg\//.test(s) ? "Edge"
    : /Firefox\//.test(s) ? "Firefox"
    : /Chrome\//.test(s) ? "Chrome"
    : /Safari\//.test(s) ? "Safari"
    : null;
  if (os && browser && !["iPhone", "iPad", "Android"].includes(os)) return `${browser} ${lang === "fr" ? "sur" : "on"} ${os}`;
  return os || browser || null;
}

module.exports = { deviceName };
