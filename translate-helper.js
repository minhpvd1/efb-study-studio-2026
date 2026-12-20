(() => {
  "use strict";

  const CACHE_KEY = "efb_dec2026_vi_cache_v1";
  let cache = {};
  try {
    cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") || {};
  } catch {
    cache = {};
  }

  function saveCache() {
    try {
      const keys = Object.keys(cache);
      if (keys.length > 600) {
        keys.slice(0, keys.length - 500).forEach((k) => delete cache[k]);
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {}
  }

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function lookupGlossary(rawText) {
    const D = window.EFB_DATA;
    if (!D || !D.vocab) return null;
    const norm = rawText.trim().toLowerCase().replace(/^[0-9a-d]+\.\s*/i, "");
    if (!norm) return null;
    for (const v of D.vocab) {
      if (v.term.toLowerCase() === norm) {
        return {
          exact: true,
          vi: `${v.vi} (${v.pos})`,
          keyword: v.keyword || "",
          lesson: v.lessonTitle || "",
        };
      }
    }
    for (const v of D.vocab) {
      if (norm.length >= 4 && v.term.toLowerCase().includes(norm)) {
        return {
          exact: false,
          vi: `${v.term}: ${v.vi}`,
          keyword: v.keyword || "",
          lesson: v.lessonTitle || "",
        };
      }
    }
    return null;
  }

  async function translateChunk(text) {
    const key = text.trim();
    if (!key) return "";
    if (cache[key]) return cache[key];

    try {
      const url =
        "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=" +
        encodeURIComponent(key);
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && Array.isArray(data[0])) {
          const translated = data[0].map((seg) => (seg && seg[0] ? seg[0] : "")).join("").trim();
          if (translated) return translated;
        }
      }
    } catch {}

    try {
      const url2 =
        "https://api.mymemory.translated.net/get?q=" +
        encodeURIComponent(key.slice(0, 480)) +
        "&langpair=en|vi";
      const res2 = await fetch(url2);
      if (res2.ok) {
        const data2 = await res2.json();
        const txt = data2?.responseData?.translatedText;
        if (txt && key.length <= 480) return txt;
      }
    } catch {}

    return "";
  }

  async function translateText(text) {
    const clean = text.trim().replace(/\s+/g, " ");
    if (!clean) return { vi: "", glossary: null, offline: false };

    const glossary = lookupGlossary(clean);
    if (glossary && glossary.exact) {
      return { vi: glossary.vi, glossary, offline: true };
    }
    if (cache[clean]) {
      return { vi: cache[clean], glossary, offline: true };
    }

    if (clean.length <= 450) {
      const vi = await translateChunk(clean);
      if (vi) {
        cache[clean] = vi;
        saveCache();
        return { vi, glossary, offline: false };
      }
      return { vi: glossary ? glossary.vi : "", glossary, offline: !!glossary };
    }

    const sentences = clean.match(/[^.!?]+[.!?]*/g) || [clean];
    const chunks = [];
    let buf = "";
    for (const s of sentences) {
      if ((buf + " " + s).trim().length > 420 && buf) {
        chunks.push(buf.trim());
        buf = s;
      } else {
        buf = (buf + " " + s).trim();
      }
    }
    if (buf) chunks.push(buf.trim());

    const parts = await Promise.all(chunks.map((c) => translateChunk(c)));
    const allOk = parts.every(Boolean);
    const combined = parts.filter(Boolean).join(" ");
    if (allOk && combined) {
      cache[clean] = combined;
      saveCache();
    }
    return {
      vi: combined || (glossary ? glossary.vi : ""),
      glossary,
      partial: !allOk && !!combined,
      offline: false,
    };
  }

  const selPop = document.createElement("div");
  selPop.className = "vi-sel-popover";
  selPop.hidden = true;
  document.body.appendChild(selPop);

  let lastSelText = "";
  let selTimer = null;

  document.addEventListener("mouseup", (e) => {
    if (
      e.target.closest(".vi-sel-popover, input, textarea, select") ||
      (e.target.closest("button") && !e.target.closest(".efb-opt, .option-btn, .word-chip"))
    ) {
      return;
    }
    clearTimeout(selTimer);
    selTimer = setTimeout(async () => {
      const selObj = window.getSelection();
      const txt = selObj ? selObj.toString().trim() : "";
      if (txt.length < 2 || txt.length > 1500 || !selObj.rangeCount) {
        selPop.hidden = true;
        return;
      }
      const range = selObj.getRangeAt(0);
      const container =
        range.commonAncestorContainer.nodeType === 1
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      if (!container || !container.closest("#app-main")) {
        selPop.hidden = true;
        return;
      }

      const rect = range.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const popW = Math.min(340, vw - 16);
      const left = Math.max(8, Math.min(vw - popW - 8, rect.left + window.scrollX));
      const top = Math.max(12, rect.bottom + window.scrollY + 8);

      lastSelText = txt;
      selPop.style.width = `${popW}px`;
      selPop.style.top = `${top}px`;
      selPop.style.left = `${left}px`;
      selPop.innerHTML = `
        <div class="vi-trans-head">
          <span><img class="ic-sm" width="15" height="15" src="assets/actions/translate.png" alt="" /> Dịch nhanh EFB</span>
          <div class="vi-trans-actions">
            <button type="button" class="vi-mini-btn" id="vi-pop-close" title="Đóng">×</button>
          </div>
        </div>
        <div class="vi-trans-body">Đang tra từ điển EFB / dịch...</div>
      `;
      selPop.hidden = false;

      const body = selPop.querySelector(".vi-trans-body");
      const { vi, glossary, partial, offline } = await translateText(txt);
      if (lastSelText !== txt) return;
      if (!vi && !glossary) {
        body.innerHTML = `<span style="color:var(--error);">Chưa dịch được (kiểm tra kết nối mạng).</span>`;
        return;
      }
      let html = "";
      if (vi) html += `<div>${esc(vi)}</div>`;
      if (offline) html += `<div style="margin-top:4px;font-size:.76rem;color:var(--done);">Từ điển EFB / bộ nhớ đệm nội bộ</div>`;
      if (partial) html += `<div style="margin-top:4px;font-size:.76rem;color:var(--warn);">Chỉ dịch được một phần (không lưu vào bộ nhớ đệm).</div>`;
      if (glossary && glossary.keyword) {
        html += `<div style="margin-top:4px;font-size:0.82rem;">Ghi chú: <b>${esc(glossary.keyword)}</b></div>`;
      }
      body.innerHTML = html;
    }, 45);
  });

  document.addEventListener("click", (e) => {
    if (e.target.id === "vi-pop-close") {
      selPop.hidden = true;
      return;
    }
    if (!selPop.hidden && !selPop.contains(e.target)) {
      const txt = window.getSelection()?.toString().trim() || "";
      if (txt.length < 2) selPop.hidden = true;
    }
  });
})();
