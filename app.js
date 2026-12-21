(() => {
  "use strict";

  const DATA = window.EFB_DATA;
  const STORE_KEY = "efb_study_studio_2026_v1";
  const PREF_KEY = "efb_study_studio_prefs_v1";

  const defaultPrefs = {
    theme: "milk-tea",
    font: "sans",
    layout: "medium",
    density: "normal",
    sticky: true,
    fontSize: 16.5,
    warmth: 10,
  };

  let prefs = { ...defaultPrefs };
  let store = {
    answers: {},
    drafts: { cv: "", bp: "", "mock-1": "", "mock-2": "", "mock-3": "" },
    checks: {},
    vocabKnown: {},
    vocabSrs: {},
  };

  // Exact FSRS-5 default weights w0..w18 matching efb_engine.py (py-fsrs v5.1.3)
  const FSRS_W = [
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
    0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
  ];
  const FSRS_DECAY = -0.5;
  const FSRS_FACTOR = Math.pow(0.9, 1.0 / FSRS_DECAY) - 1.0;

  function buildValidKeySets() {
    const ansKeys = new Set();
    for (const r of DATA.readings || []) {
      for (let i = 0; i < (r.trueFalse || []).length; i++) ansKeys.add(`${r.id}_tf_${i}`);
      for (let i = 0; i < (r.fillBlanks || []).length; i++) ansKeys.add(`${r.id}_fill_${i}`);
      for (let i = 0; i < (r.summaryCloze?.answers || []).length; i++) ansKeys.add(`${r.id}_sum_${i}`);
    }
    const cl = DATA.cloze || {};
    for (const it of cl.items || []) ansKeys.add(`05_cl_${it.num}`);
    for (let i = 0; i < (cl.trueFalse || []).length; i++) ansKeys.add(`05_tf_${i}`);
    for (let i = 0; i < (cl.fillBlanks || []).length; i++) ansKeys.add(`05_fill_${i}`);
    (cl.extraCloze || []).forEach((ex, ei) => {
      for (const it of ex.items || []) ansKeys.add(`05_ex_${ei}_${it.num}`);
    });
    for (const m of DATA.mocks || []) {
      for (let i = 0; i < (m.trueFalse || []).length; i++) ansKeys.add(`${m.id}_tf_${i}`);
      for (let i = 0; i < (m.fillBlanks || []).length; i++) ansKeys.add(`${m.id}_fill_${i}`);
      for (let i = 0; i < (m.cloze || []).length; i++) ansKeys.add(`${m.id}_cl_${i}`);
    }
    const vocabIds = new Set((DATA.vocab || []).map((v) => v.id));
    const checkKeys = new Set();
    for (let i = 0; i < (DATA.cv?.checklist || []).length; i++) checkKeys.add(`cv_${i}`);
    for (let i = 0; i < (DATA.bp?.checklist || []).length; i++) checkKeys.add(`bp_${i}`);
    return { ansKeys, vocabIds, checkKeys };
  }
  const VALID_KEYS = buildValidKeySets();

  function sanitizeStore(raw) {
    const out = {
      answers: {},
      drafts: { cv: "", bp: "", "mock-1": "", "mock-2": "", "mock-3": "" },
      checks: {},
      vocabKnown: {},
      vocabSrs: {},
    };
    if (!raw || typeof raw !== "object") return out;
    if (raw.answers && typeof raw.answers === "object") {
      for (const [k, v] of Object.entries(raw.answers)) {
        if (!VALID_KEYS.ansKeys.has(k) || !v || typeof v !== "object" || typeof v.ok !== "boolean") continue;
        const cleanRec = { val: typeof v.val === "boolean" ? v.val : String(v.val ?? ""), ok: v.ok };
        for (const f of ["label", "prompt", "answerText", "explain", "evidence", "tab", "readingId", "readingSub", "clozeSub", "mockId"]) {
          if (typeof v[f] === "string") cleanRec[f] = v[f].slice(0, 2000);
        }
        out.answers[k] = cleanRec;
      }
    }
    if (raw.drafts && typeof raw.drafts === "object") {
      for (const k of Object.keys(out.drafts)) {
        if (typeof raw.drafts[k] === "string") out.drafts[k] = raw.drafts[k].slice(0, 20000);
      }
    }
    if (raw.checks && typeof raw.checks === "object") {
      for (const [k, v] of Object.entries(raw.checks)) {
        if (VALID_KEYS.checkKeys.has(k) && typeof v === "boolean") out.checks[k] = v;
      }
    }
    if (raw.vocabKnown && typeof raw.vocabKnown === "object") {
      for (const [k, v] of Object.entries(raw.vocabKnown)) {
        if (VALID_KEYS.vocabIds.has(k) && typeof v === "boolean") out.vocabKnown[k] = v;
      }
    }
    const isoRe = /^\d{4}-\d{2}-\d{2}$/;
    if (raw.vocabSrs && typeof raw.vocabSrs === "object") {
      for (const [k, v] of Object.entries(raw.vocabSrs)) {
        if (!VALID_KEYS.vocabIds.has(k) || !v || typeof v !== "object") continue;
        const sNum = Number(v.s);
        const dNum = Number(v.d);
        const repsNum = Number(v.reps);
        const ratingNum = Number(v.rating);
        out.vocabSrs[k] = {
          s: Number.isFinite(sNum) && sNum >= 0 ? Math.round(sNum * 1000) / 1000 : 0,
          d: Number.isFinite(dNum) && dNum >= 1 && dNum <= 10 ? Math.round(dNum * 1000) / 1000 : 5.0,
          last: typeof v.last === "string" && isoRe.test(v.last) ? v.last : null,
          due: typeof v.due === "string" && isoRe.test(v.due) ? v.due : null,
          rating: Number.isInteger(ratingNum) && ratingNum >= 1 && ratingNum <= 4 ? ratingNum : 3,
          reps: Number.isInteger(repsNum) && repsNum >= 0 ? repsNum : 0,
        };
      }
    }
    return out;
  }

  function todayIso() {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${mm}-${dd}`;
  }
  function addDaysIso(iso, days) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
  }
  function daysBetweenIso(aIso, bIso) {
    if (!aIso) return 0;
    const a = Date.parse(aIso + "T00:00:00Z");
    const b = Date.parse(bIso + "T00:00:00Z");
    return Math.max(0, Math.round((b - a) / 86400000));
  }
  function _fsrsD0(g) {
    return Math.max(1.0, Math.min(10.0, FSRS_W[4] - Math.exp(FSRS_W[5] * (g - 1)) + 1.0));
  }
  function fsrs5Step(stability, difficulty, rating, elapsedDays) {
    const r = Math.max(1, Math.min(4, rating));
    let newS, newD;
    if (!stability || stability <= 0) {
      newS = Math.max(0.1, FSRS_W[r - 1]);
      newD = _fsrsD0(r);
    } else {
      if (elapsedDays <= 0) {
        newS = stability * Math.exp(FSRS_W[17] * (r - 3 + FSRS_W[18]));
      } else {
        const ret = Math.pow(1.0 + FSRS_FACTOR * (elapsedDays / stability), FSRS_DECAY);
        if (r === 1) {
          const longTerm = FSRS_W[11] * Math.pow(difficulty, -FSRS_W[12]) * (Math.pow(stability + 1.0, FSRS_W[13]) - 1.0) * Math.exp(FSRS_W[14] * (1.0 - ret));
          const shortTerm = stability / Math.exp(FSRS_W[17] * FSRS_W[18]);
          newS = Math.min(longTerm, shortTerm);
        } else {
          const hardP = r === 2 ? FSRS_W[15] : 1.0;
          const easyB = r === 4 ? FSRS_W[16] : 1.0;
          const factor = Math.exp(FSRS_W[8]) * (11.0 - difficulty) * Math.pow(stability, -FSRS_W[9]) * (Math.exp(FSRS_W[10] * (1.0 - ret)) - 1.0) * hardP * easyB;
          newS = stability * (1.0 + factor);
        }
      }
      const deltaD = -FSRS_W[6] * (r - 3);
      const dPrime = difficulty + deltaD * ((10.0 - difficulty) / 9.0);
      newD = Math.max(1.0, Math.min(10.0, FSRS_W[7] * _fsrsD0(4) + (1.0 - FSRS_W[7]) * dPrime));
    }
    const interval = r > 1 ? Math.max(1, Math.min(36500, Math.round((newS / FSRS_FACTOR) * (Math.pow(0.9, 1.0 / FSRS_DECAY) - 1.0)))) : 1;
    return { s: Math.round(newS * 1000) / 1000, d: Math.round(newD * 1000) / 1000, interval };
  }
  function getDueVocabList(list) {
    const today = todayIso();
    return list
      .filter((v) => {
        const st = store.vocabSrs[v.id];
        return !st || !st.due || st.due <= today;
      })
      .sort((a, b) => {
        const da = store.vocabSrs[a.id]?.due || "";
        const db = store.vocabSrs[b.id]?.due || "";
        if (da && !db) return -1;
        if (!da && db) return 1;
        return da.localeCompare(db);
      });
  }
  function rateVocabFsrs(vocabId, rating) {
    if (!VALID_KEYS.vocabIds.has(vocabId)) return { s: 0, d: 5, interval: 1, due: todayIso() };
    const today = todayIso();
    const prev = store.vocabSrs[vocabId] || { s: 0, d: 5.0, last: null, due: null, reps: 0 };
    const elapsed = daysBetweenIso(prev.last, today);
    const res = fsrs5Step(prev.s || 0, prev.d || 5.0, rating, elapsed);
    const nextDue = addDaysIso(today, res.interval);
    store.vocabSrs[vocabId] = {
      s: res.s,
      d: res.d,
      last: today,
      due: nextDue,
      rating,
      reps: (Number(prev.reps) || 0) + 1,
    };
    store.vocabKnown[vocabId] = rating >= 3;
    saveStore();
    return { ...res, due: nextDue };
  }
  function exportProgressJson() {
    const payload = {
      app: "efb-study-studio-2026",
      version: 1,
      exportedAt: new Date().toISOString(),
      answers: store.answers,
      drafts: store.drafts,
      checks: store.checks,
      vocabKnown: store.vocabKnown,
      vocabSrs: store.vocabSrs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `efb-progress-${todayIso()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Đã xuất file tiến độ JSON (đồng bộ được với 06-EFB-Dec2026)!");
  }
  function importProgressFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        if (!parsed || typeof parsed !== "object") throw new Error("Invalid JSON");
        if (!parsed.answers && !parsed.vocabKnown && !parsed.drafts && !parsed.vocabSrs && !parsed.checks) {
          throw new Error("Missing expected fields");
        }
        store = sanitizeStore(parsed);
        ui.pendingInputs = {};
        saveStore();
        updateHeaderProgress();
        render();
        toast("Đã nhập tiến độ JSON hợp lệ và an toàn!");
      } catch {
        toast("File JSON tiến độ không hợp lệ!");
      }
    };
    reader.readAsText(file);
  }

  let ui = {
    tab: "dashboard",
    readingId: "01",
    readingSub: "read",
    statusFilter: "all", // all | todo | wrong | ok
    clozeSub: "main",    // main | tf | fill | extra
    writingSub: "cv",    // cv | bp
    mockId: "mock-1",
    showTrans: true,
    showNotes: true,
    vocabFilter: "all",
    vocabMarkedOnly: false,
    vocabQuery: "",
    vocabMode: "list",
    fcIndex: 0,
    fcFlipped: false,
    quizIdx: 0,
    quizPicked: null,
    pendingInputs: {},
    timers: { "mock-1": 0, "mock-2": 0, "mock-3": 0 },
    timerRunningId: null,
    splitView: true,
    highlightEv: "",
    examMode: "practice", // practice | exam
    examSubmitted: {},
    showTraps: true,
    wrongRetryKey: null,
    wrongDraft: {},
    rubricOpen: { cv: false, bp: false },
  };
  let timerHandle = null;

  function highlightEvidenceHtml(htmlStr, ev) {
    const clean = String(ev || "").trim();
    if (!clean) return htmlStr;
    const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const plain = String(htmlStr || "").replace(/<[^>]+>/g, "");
    const candidates = [clean, clean.replace(/\.\.\./g, "").trim()];
    const words = clean.replace(/[."']/g, "").split(/\s+/).filter(Boolean);
    if (words.length >= 4) candidates.push(words.slice(0, 6).join(" "));
    if (words.length >= 4) candidates.push(words.slice(0, 4).join(" "));
    for (const c of candidates) {
      if (!c || c.length < 4) continue;
      const re = new RegExp(`(${escRe(c)})`, "i");
      if (re.test(plain)) {
        return esc(plain).replace(re, `<mark class="efb-ev-mark" id="ev-focus">$1</mark>`);
      }
    }
    return htmlStr;
  }

  function bindEnterCheck(root) {
    root.querySelectorAll("input.efb-input").forEach((inp) => {
      inp.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const row = inp.closest(".efb-row");
        const btn = row ? row.querySelector("button.efb-btn.primary") : null;
        if (btn) btn.click();
      });
    });
  }

  function evaluateBusinessPlan(raw) {
    const text = String(raw || "").trim();
    const low = text.toLowerCase();
    const words = countWords(text);
    const hasNameProd = /\b(called|shop|store|sell|selling|products?|coffee|clothes|food|handmade|honey|fruits?)\b/i.test(text);
    const hasTarget = /\b(target|customers?|students?|office workers?|families|buyers?|people)\b/i.test(text);
    const hasOrder = /\b(order|place orders?|facebook|website|zalo|instagram|tiktok shop)\b/i.test(text);
    const hasAdv = /\b(advertise|promote|promotion|tiktok|instagram|facebook|photos?|videos?|offers?|discounts?|sales?)\b/i.test(text);
    const hasService = /\b(deliver|delivery|service|answer|respond|reply|friendly|polite|quickly|fast|support)\b/i.test(text);
    const hasGoal = /\b(goal|aim|plan to offer|reasonable prices?|affordable|fair prices?|good products?)\b/i.test(text);
    const hasSingularTrap = /\border\s+product\b(?!s)/i.test(text);
    const lenOk = words >= 80 && words <= 100;
    const lenClose = words >= 70 && words <= 110;
    const score =
      (lenOk ? 2 : lenClose ? 1 : 0) +
      (hasNameProd ? 2 : 0) +
      (hasTarget ? 1.5 : 0) +
      (hasOrder ? 1.5 : 0) +
      (hasAdv ? 1 : 0) +
      (hasService ? 1 : 0) +
      (hasGoal ? 1 : 0) -
      (hasSingularTrap ? 0.5 : 0);
    return {
      score: Math.max(0, Math.min(10, Math.round(score * 10) / 10)),
      maxScore: 10,
      rows: [
        { ok: lenOk, label: `Độ dài 80–100 từ (hiện tại: ${words} từ)`, detail: lenOk ? "Chuẩn khung đề yêu cầu." : words < 80 ? `Cần thêm khoảng ${80 - words} từ.` : `Cần rút gọn khoảng ${words - 100} từ.` },
        { ok: hasNameProd, label: "Tên shop & sản phẩm", detail: hasNameProd ? "Đã nêu tên/sản phẩm bán." : "Thiếu tên shop hoặc mặt hàng (VD: called Green Farm Shop, sell ...)." },
        { ok: hasTarget, label: "Khách hàng mục tiêu", detail: hasTarget ? "Đã xác định nhóm khách." : "Thêm câu: Our target customers are students, office workers, and families." },
        { ok: hasOrder, label: "Cách đặt hàng", detail: hasOrder ? "Đã nêu kênh đặt hàng." : "Thêm kênh: Customers can order products through Facebook, Zalo, or website." },
        { ok: hasAdv, label: "Cách quảng cáo / quảng bá", detail: hasAdv ? "Đã có cách quảng bá." : "Thêm: I will advertise my shop on TikTok and Facebook by posting photos/videos." },
        { ok: hasService, label: "Giao hàng & CSKH", detail: hasService ? "Đã nêu giao hàng / phản hồi khách." : "Thêm: We will deliver directly and answer customers' questions quickly." },
        { ok: hasGoal, label: "Câu kết mục tiêu (Goal)", detail: hasGoal ? "Có câu kết ngắn gọn, trọn ý." : "Gợi ý kết: My goal is to offer good products at reasonable prices." },
        { ok: !hasSingularTrap, label: "Ngữ pháp 'order products' số nhiều", detail: hasSingularTrap ? "Phát hiện cụm 'order product' thiếu -s → đổi thành 'order products'." : "Không mắc lỗi số ít 'order product'." },
      ],
    };
  }

  function evaluateCV(raw) {
    const text = String(raw || "").trim();
    const sections = [
      { key: "personal", label: "Personal Information", re: /personal\s+info|full\s*name|\bname\s*:/i },
      { key: "objective", label: "Career Objective", re: /objective|career\s+goal/i },
      { key: "education", label: "Education", re: /education|bachelor|university|major/i },
      { key: "experience", label: "Work Experience", re: /experience|intern|part-time|staff|assistant|secretary/i },
      { key: "skills", label: "Skills", re: /\bskills?\b/i },
      { key: "languages", label: "Languages", re: /language|vietnamese|english/i },
      { key: "interests", label: "Interests / Hobbies", re: /interests?|hobbies/i },
      { key: "references", label: "References", re: /references?|available\s+upon\s+request/i },
    ];
    const hitSections = sections.filter((s) => s.re.test(text));
    const missingSections = sections.filter((s) => !s.re.test(text)).map((s) => s.label);
    const hasContact = /@\S+\.\S+/.test(text) && /\d{8,}/.test(text.replace(/\s|-/g, ""));
    const verbs = (text.match(/\b(assisted|prepared|organized|communicated|managed|provided|supported|helped|increased|handled|introduced|processed|tracked|solved|responded|took|checked|packed|gave)\b/gi) || []);
    const uniqueVerbs = [...new Set(verbs.map((v) => v.toLowerCase()))];
    const hasKeySkills = /\b(communication|teamwork|work in a team|marketing|sales|customer service|excel|office)\b/i.test(text);
    const hasBadTone = /\b(u|w\/|gonna|wanna|high salary|i'm|can't|don't|won't|didn't)\b/i.test(text);
    const hasIntroTrap = /^\s*introduction\b/im.test(text);
    const hasRefText = /\breferences?\b/i.test(text);
    const hasAvailReq = /available\s+upon\s+request/i.test(text);
    const score =
      (hitSections.length / 8) * 5 +
      (hasContact ? 1.5 : 0) +
      (uniqueVerbs.length >= 2 ? 1.5 : uniqueVerbs.length === 1 ? 0.8 : 0) +
      (hasKeySkills ? 1 : 0) +
      (!hasBadTone ? 1 : 0) -
      (hasIntroTrap ? 1 : 0);
    return {
      score: Math.max(0, Math.min(10, Math.round(score * 10) / 10)),
      maxScore: 10,
      rows: [
        { ok: hitSections.length >= 6, label: `Đủ bố cục (${hitSections.length}/8 mục)`, detail: missingSections.length ? `Còn thiếu: ${missingSections.join(", ")}.` : "Đầy đủ cả 8 phần chuẩn CV." },
        { ok: !hasIntroTrap, label: "Không dùng tiêu đề cấm 'Introduction'", detail: hasIntroTrap ? "⚠️ BẪY CẤM: Đổi tiêu đề 'Introduction' thành 'Personal Information'!" : "Đặt tên phần mở đầu đúng chuẩn." },
        { ok: hasContact, label: "Có Email & Số điện thoại hợp lệ", detail: hasContact ? "Đã có đủ cả email (@) và SĐT." : "Bổ sung đủ cả Email và số điện thoại liên hệ." },
        { ok: uniqueVerbs.length >= 2, label: `Động từ hành động quá khứ (${uniqueVerbs.length} từ)`, detail: uniqueVerbs.length ? `Đã dùng: ${uniqueVerbs.slice(0, 6).join(", ")}.` : "Nên thêm ít nhất 2 động từ V2/ed (Assisted, Prepared, Organized...)." },
        { ok: hasKeySkills, label: "Từ khóa kỹ năng khớp đề EFB (Bài 02)", detail: hasKeySkills ? "Đã có từ khóa communication / teamwork / marketing / sales." : "Thêm kỹ năng: communication skills, teamwork, Microsoft Office." },
        { ok: !hasBadTone, label: "Văn phong trang trọng (không viết tắt / đòi lương)", detail: hasBadTone ? "Phát hiện từ rút gọn/không trang trọng (I'm, can't, don't, u, w/, gonna, wanna, high salary)." : "Văn phong lịch sự, chuẩn phòng thi." },
        { ok: !hasRefText || hasAvailReq, label: "Mục References viết chuẩn 'Available upon request.'", detail: !hasRefText || hasAvailReq ? "Hợp lệ." : "Mục References nên ghi gọn 'Available upon request.' để tránh bịa tên người." },
      ],
    };
  }

  function loadAll() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || "null");
      if (p && typeof p === "object") prefs = { ...defaultPrefs, ...p };
    } catch {}
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (s && typeof s === "object") {
        store = sanitizeStore(s);
      }
    } catch {}
  }

  function saveStore() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {}
  }
  function savePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    } catch {}
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function norm(s) {
    return String(s ?? "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }
  function countWords(s) {
    const t = String(s ?? "").trim();
    return t ? t.split(/\s+/).length : 0;
  }

  function sortedBank(words) {
    return [...words].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2200);
  }

  async function copyText(txt, label = "Đã sao chép!") {
    try {
      await navigator.clipboard.writeText(txt);
      toast(label);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
      toast(label);
    }
  }

  function applyPrefs() {
    const html = document.documentElement;
    if (prefs.density === "compact") prefs.density = "chill";
    html.dataset.theme = prefs.theme;
    html.dataset.font = prefs.font;
    html.dataset.layout = prefs.layout;
    html.dataset.density = prefs.density;
    html.dataset.stickyHeader = prefs.sticky ? "on" : "off";
    html.style.setProperty("--base-size", `${prefs.fontSize}px`);
    const veil = document.getElementById("warmth-veil");
    if (veil) {
      const w = Number(prefs.warmth || 0);
      veil.style.opacity = "1";
      veil.style.background = `rgba(228, 162, 68, ${(w / 100) * 0.45})`;
    }

    document.querySelectorAll("#theme-grid .theme-chip").forEach((b) =>
      b.classList.toggle("active", b.dataset.themeVal === prefs.theme)
    );
    document.querySelectorAll("#layout-seg .seg-btn").forEach((b) =>
      b.classList.toggle("active", b.dataset.layoutVal === prefs.layout)
    );
    document.querySelectorAll("#font-seg .seg-btn").forEach((b) =>
      b.classList.toggle("active", b.dataset.fontVal === prefs.font)
    );
    const fsVal = document.getElementById("font-size-val");
    if (fsVal) fsVal.textContent = `${prefs.fontSize}px`;
    const rfs = document.getElementById("range-font-size");
    if (rfs) rfs.value = String(prefs.fontSize);
    const wVal = document.getElementById("warmth-val");
    if (wVal) wVal.textContent = `${prefs.warmth}%`;
    const rw = document.getElementById("range-warmth");
    if (rw) rw.value = String(prefs.warmth);

    const stBtn = document.getElementById("btn-sticky-toggle");
    if (stBtn) stBtn.classList.toggle("active", prefs.sticky);
    const chBtn = document.getElementById("btn-chill-toggle");
    if (chBtn) chBtn.classList.toggle("active", prefs.density === "chill");
    const layoutLabels = { compact: "Nhỏ", medium: "Vừa", wide: "Lớn", full: "Toàn màn" };
    const lyBtn = document.getElementById("btn-layout-cycle");
    if (lyBtn) {
      lyBtn.innerHTML = `<img class="ic-sm" width="15" height="15" src="assets/actions/expand.png" alt="" />${layoutLabels[prefs.layout] || "Vừa"}`;
    }
  }

  function isValidAnswerRecord(k, v) {
    return VALID_KEYS.ansKeys.has(k) && v && typeof v === "object" && typeof v.ok === "boolean";
  }

  function getTotals() {
    const tfTotal = DATA.readings.reduce((a, r) => a + r.trueFalse.length, 0) + DATA.cloze.trueFalse.length;
    const fillTotal = DATA.readings.reduce((a, r) => a + r.fillBlanks.length, 0) + DATA.cloze.fillBlanks.length;
    const sumTotal = DATA.readings.reduce((a, r) => a + r.summaryCloze.answers.length, 0);
    const clozeExtraTotal = DATA.cloze.extraCloze.reduce((a, e) => a + e.items.length, 0);
    const clozeTotal = DATA.cloze.items.length + clozeExtraTotal;
    const mockTotal = DATA.mocks.reduce((a, m) => a + m.trueFalse.length + m.fillBlanks.length + m.cloze.length, 0);
    const grandTotal = tfTotal + fillTotal + sumTotal + clozeTotal + mockTotal;
    const entries = Object.entries(store.answers).filter(([k, v]) => isValidAnswerRecord(k, v));
    const done = entries.length;
    const correct = entries.filter(([, x]) => x.ok === true).length;
    const wrong = entries.filter(([, x]) => x.ok === false).length;
    const pct = grandTotal ? Math.min(100, Math.round((correct / grandTotal) * 100)) : 0;
    return { tfTotal, fillTotal, sumTotal, clozeTotal, mockTotal, grandTotal, done, correct, wrong, pct };
  }

  function updateHeaderProgress() {
    const t = getTotals();
    const pill = document.getElementById("progress-pill-text");
    if (pill) pill.textContent = `${t.pct}% sẵn sàng`;
  }

  function recordAnswer(key, val, ok, meta) {
    store.answers[key] = { val, ok, ...(meta || {}) };
    saveStore();
    updateHeaderProgress();
  }

  function getInputValue(key, rec) {
    if (Object.prototype.hasOwnProperty.call(ui.pendingInputs, key)) {
      return ui.pendingInputs[key];
    }
    return rec && typeof rec.val === "string" ? rec.val : "";
  }

  function bindPendingInputs(root) {
    root.querySelectorAll("[data-pend]").forEach((inp) => {
      inp.addEventListener("input", () => {
        ui.pendingInputs[inp.dataset.pend] = inp.value;
      });
    });
  }

  function statusMatches(rec) {
    if (ui.statusFilter === "all") return true;
    if (ui.statusFilter === "todo") return !rec;
    if (ui.statusFilter === "wrong") return !!rec && rec.ok === false;
    if (ui.statusFilter === "ok") return !!rec && rec.ok === true;
    return true;
  }

  function renderFilterBar(keys) {
    let todo = 0, wrong = 0, ok = 0;
    keys.forEach((k) => {
      const r = store.answers[k];
      if (!r) todo++;
      else if (r.ok) ok++;
      else wrong++;
    });
    const items = [
      { id: "all", label: `Tất cả (${keys.length})` },
      { id: "todo", label: `Chưa làm (${todo})` },
      { id: "wrong", label: `Chỉ câu sai (${wrong})` },
      { id: "ok", label: `Đã đúng (${ok})` },
    ];
    return `<div class="efb-row" style="margin-bottom:12px;">
      ${items.map((it) => `<button class="efb-pill-tab ${ui.statusFilter === it.id ? "active" : ""}" data-sfilter="${it.id}">${it.label}</button>`).join("")}
    </div>`;
  }

  function bindStatusFilters(root, rerenderFn) {
    root.querySelectorAll("[data-sfilter]").forEach((b) =>
      b.addEventListener("click", () => {
        ui.statusFilter = b.dataset.sfilter;
        rerenderFn();
      })
    );
  }

  function renderDashboard(main) {
    const t = getTotals();
    const vocabKnownCount = Object.values(store.vocabKnown).filter(Boolean).length;
    main.innerHTML = `
      <div class="efb-stack">
        <section class="efb-hero">
          <div>
            <h1>English for Business · Study Studio 2026</h1>
            <p>Không gian ôn thi gom gọn theo tài liệu <b>review EFB Dec2026</b> (gồm đủ <b>5 bài Reading</b> + đề Writing), tách rõ phần <i>nguyên văn cô chiếu</i>, phần <i>khôi phục minh bạch</i> và phần <i>tự luyện mở rộng</i>.</p>
            <div class="efb-prog-track"><div class="efb-prog-fill" style="width:${t.pct}%"></div></div>
            <div class="efb-between" style="font-size:.86rem;color:var(--ink-secondary);margin-bottom:14px;">
              <span>Đã đúng <b>${t.correct}</b> / ${t.grandTotal} mục luyện tập &amp; thi thử</span>
              <span>Từ vựng thuộc: <b>${vocabKnownCount}/${DATA.vocab.length}</b></span>
            </div>
            <div class="efb-row">
              <button class="efb-btn primary" data-go="reading" data-rid="01"><img class="ic-sm" width="16" height="16" src="assets/nav/part2.png" alt="" />Đọc hiểu (5 bài)</button>
              <button class="efb-btn" data-go="writing" data-wsub="cv"><img class="ic-sm" width="16" height="16" src="assets/themes/cv.png" alt="" />Viết CV (★ Chính)</button>
              <button class="efb-btn" data-go="mock"><img class="ic-sm" width="16" height="16" src="assets/nav/mock.png" alt="" />Làm 3 Đề Thi Thử</button>
              ${t.wrong > 0 ? `<button class="efb-btn danger" data-go="wrong">Sửa ngay ${t.wrong} câu sai</button>` : ""}
            </div>
            <div class="efb-row" style="margin-top:8px;">
              <button class="efb-btn" id="dash-export-json">Xuất tiến độ JSON</button>
              <button class="efb-btn" id="dash-import-json">Nhập tiến độ JSON</button>
              <input type="file" id="dash-import-file" accept="application/json,.json" hidden />
            </div>
          </div>
          <img class="efb-hero-img" src="assets/spots/desk.png" alt="" />
        </section>

        <section class="efb-stat-grid">
          <button class="efb-stat" data-go="reading" data-rid="01"><b>5 bài</b><span>Reading gốc (01–05 Alfitel)</span></button>
          <button class="efb-stat" data-go="reading" data-rid="01" data-rsub="tf"><b>${t.tfTotal}</b><span>Câu True / False có bẫy</span></button>
          <button class="efb-stat" data-go="reading" data-rid="01" data-rsub="fill"><b>${t.fillTotal}</b><span>Câu Fill in the Blanks</span></button>
          <button class="efb-stat" data-go="reading" data-rid="05"><b>${t.clozeTotal}</b><span>Câu Cloze (Alfitel + 3 đề)</span></button>
          <button class="efb-stat" data-go="writing" data-wsub="cv"><b>6 mẫu</b><span>CV + Action Verbs + Cover Letter</span></button>
          <button class="efb-stat" data-go="writing" data-wsub="bp"><b>5 mẫu</b><span>Business Plan (80–100w)</span></button>
        </section>

        <section class="efb-card">
          <div class="efb-between" style="margin-bottom:10px;">
            <h2 style="margin:0;font-size:1.15rem;color:var(--ink-heading);">Bản đồ nguồn &amp; lộ trình ôn thi EFB Dec 2026</h2>
            <span class="efb-badge star">Tổng: ${t.grandTotal} mục chấm tự động</span>
          </div>
          <div class="efb-table-wrap">
            <table class="efb-table">
              <thead><tr><th>Phần</th><th>Nội dung</th><th>Nguồn gốc</th></tr></thead>
              <tbody>
                <tr><td><b>Bài 01–04</b></td><td>Anna, ABC Company, AgriTech, GreenFarm (T/F, điền khuyết, 4 đoạn khuyết = 32 ô)</td><td><span class="efb-badge ok">Nguyên văn cô chiếu</span> Giữ gạch chân <span class="teacher-ul">thuê</span>, chữ đỏ <span class="teacher-red">candidate</span>, nền cyan <span class="teacher-cyan">GreenFarm</span>, câu tô đỏ, <code>(tiếp cận)</code> &amp; <code>(tư vấn)</code>.</td></tr>
                <tr><td><b>Bài 05</b></td><td>Alfitel (Cloze 7 câu, 10 T/F, 10 điền khuyết, 3 đề Cloze thêm = 21 câu)</td><td><span class="efb-badge star">Câu 1–4 gốc · Câu 5–7 khôi phục</span> Tên Alfitel và đáp án câu 5–7 khôi phục từ <i>Market Leader</i>.</td></tr>
                <tr><td><b>Bài 06 ★</b></td><td>Viết CV tiếng Anh (8 phần, Action Verbs, mẫu ngắn, mẫu song ngữ, 5 vị trí, Cover Letter, 5 đề)</td><td><span class="efb-badge">Tự luyện theo đề EFB</span> Khớp yêu cầu tuyển dụng Bài 02 (ABC Company).</td></tr>
                <tr><td><b>Bài 07</b></td><td>Short Business Plan (80–100 từ: công thức 6 bước, 1 mẫu gốc 94w + 4 mẫu mới + 4 đề)</td><td><span class="efb-badge ok">Đề &amp; mẫu gốc 94 từ</span> + 4 bài luyện (94 / 94 / 97 / 97 từ).</td></tr>
              </tbody>
            </table>
          </div>
        </section>
        <section class="efb-card">
          <div class="efb-between">
            <h2 style="margin:0;font-size:1.15rem;color:var(--ink-heading);">8 Bẫy Kinh Điển Cần Nhớ Trước Giờ Thi</h2>
            <button class="efb-btn" id="tog-traps">${ui.showTraps ? "Thu gọn" : "Mở xem 8 bẫy"}</button>
          </div>
          ${ui.showTraps ? `<div class="efb-trap-grid">
            <div class="efb-trap-item"><b>1. Bài 01 — rent (thuê)</b>Cô ấy <i>KHÔNG cần</i> (does not need to) thuê cửa hàng đắt đỏ — đừng bị lừa bởi <i>has to rent</i>.</div>
            <div class="efb-trap-item"><b>2. Bài 02 — candidate (tô đỏ)</b><i>candidate / applicant</i> là ứng viên; <i>employee</i> là nhân viên đã nhận việc. Kinh nghiệm cũ là <i>not essential</i>.</div>
            <div class="efb-trap-item"><b>3. Bài 02 — Hồ sơ nộp</b>Phải gửi <i>CẢ CV VÀ cover letter</i> qua email (bẫy chữ <i>only</i>). Phỏng vấn: <i>suitable candidates</i>, không phải <i>all</i>.</div>
            <div class="efb-trap-item"><b>4. Bài 03 — AgriTech</b>Thành lập <b>2015</b> tại <b>HCMC</b>, có cả <i>local distributors</i> lẫn <i>international partners</i>. Đừng nhầm 2020 của GreenFarm.</div>
            <div class="efb-trap-item"><b>5. Bài 04 — GreenFarm (mốc năm)</b><b>2020</b> = 5 NV · <b>2023</b> = tạo website &amp; bán online · <b>Today</b> = 25 NV (tăng 5 lần). Cấm gán 25 NV vào năm 2023!</div>
            <div class="efb-trap-item"><b>6. Bài 05 — Alfitel (thuế &amp; %)</b><b>pre-tax = 15.6M</b> · <b>after-tax = 8.8M</b>. Doanh thu 140M (<b>+12%</b>), lợi nhuận sau thuế (<b>+10%</b>).</div>
            <div class="efb-trap-item"><b>7. Bài 05 — customers vs shareholders</b>Câu 5 dịch vụ cung cấp cho <b>customers</b>; câu 7 cảm ơn <b>shareholders</b> (cổ đông).</div>
            <div class="efb-trap-item"><b>8. Writing — Business Plan</b>Đúng <b>80–100 từ</b> (mẫu gốc 94 từ). Viết chuẩn số nhiều <i>order products</i> thay vì <i>order product</i>.</div>
          </div>` : ""}
        </section>
      </div>
    `;
    const trapBtn = document.getElementById("tog-traps");
    if (trapBtn) trapBtn.onclick = () => { ui.showTraps = !ui.showTraps; renderDashboard(main); };
    const dex = document.getElementById("dash-export-json");
    if (dex) dex.onclick = exportProgressJson;
    const dim = document.getElementById("dash-import-json");
    const dif = document.getElementById("dash-import-file");
    if (dim && dif) {
      dim.onclick = () => dif.click();
      dif.onchange = () => { if (dif.files?.[0]) importProgressFile(dif.files[0]); dif.value = ""; };
    }
    main.querySelectorAll("[data-go]").forEach((b) =>
      b.addEventListener("click", () => {
        ui.tab = b.dataset.go;
        if (b.dataset.rid) ui.readingId = b.dataset.rid;
        if (b.dataset.rsub) ui.readingSub = b.dataset.rsub;
        if (b.dataset.wsub) ui.writingSub = b.dataset.wsub;
        ui.statusFilter = "all";
        render();
      })
    );
  }

  function getFilteredVocab() {
    const q = norm(ui.vocabQuery);
    return DATA.vocab.filter((v) => {
      if (ui.vocabFilter !== "all" && v.lessonId !== ui.vocabFilter) return false;
      if (ui.vocabMarkedOnly && !v.marked) return false;
      if (q && !norm(v.term + " " + v.vi + " " + v.keyword).includes(q)) return false;
      return true;
    });
  }

  function renderVocabResults(container, countEl) {
    const list = getFilteredVocab();
    const dueList = getDueVocabList(list);
    const fsrsTabBtn = document.querySelector('[data-vmode="fsrs"]');
    if (fsrsTabBtn) fsrsTabBtn.textContent = `Ôn FSRS-5 (${dueList.length})`;
    if (countEl) countEl.textContent = `Từ vựng trọng tâm (${list.length}/${DATA.vocab.length} từ · ${dueList.length} đến hạn FSRS-5)`;

    if (ui.vocabMode === "fsrs") {
      if (!list.length) {
        container.innerHTML = `<div class="efb-card">Không có từ vựng khớp bộ lọc.</div>`;
        return;
      }
      if (!dueList.length) {
        container.innerHTML = `<div class="efb-card" style="text-align:center;padding:28px 20px;">
          <h3 style="margin-top:0;color:var(--done);">✓ Đã ôn xong toàn bộ từ đến hạn hôm nay!</h3>
          <p style="color:var(--ink-secondary);">Hiện chưa còn thẻ FSRS-5 nào đến hạn trong bộ lọc này. Anh có thể chuyển sang <b>Thẻ lật</b> hoặc <b>Trắc nghiệm</b> để luyện thêm.</p>
          <button class="efb-btn primary" id="fsrs-go-flash">Mở Thẻ lật ôn tự do</button>
        </div>`;
        document.getElementById("fsrs-go-flash").onclick = () => { ui.vocabMode = "flash"; ui.fcFlipped = false; renderVocab(document.getElementById("app-main")); };
        return;
      }
      const item = dueList[0];
      const prev = store.vocabSrs[item.id] || { s: 0, d: 5.0, last: null, reps: 0 };
      const elapsed = daysBetweenIso(prev.last, todayIso());
      const p1 = fsrs5Step(prev.s || 0, prev.d || 5.0, 1, elapsed);
      const p2 = fsrs5Step(prev.s || 0, prev.d || 5.0, 2, elapsed);
      const p3 = fsrs5Step(prev.s || 0, prev.d || 5.0, 3, elapsed);
      const p4 = fsrs5Step(prev.s || 0, prev.d || 5.0, 4, elapsed);
      container.innerHTML = `
        <div class="efb-card">
          <div class="efb-between" style="margin-bottom:10px;">
            <div class="efb-row">
              <span class="efb-badge ok">FSRS-5 · Còn ${dueList.length} thẻ đến hạn</span>
              <span class="efb-badge">Bài ${esc(item.lessonId)}${Number(prev.reps) > 0 ? ` · Đã ôn ${Number(prev.reps)} lần (S=${Number(prev.s) || 0}d)` : " · Thẻ mới"}</span>
            </div>
            <div class="efb-row">
              ${item.marked ? `<span class="efb-badge star">Từ cô nhấn mạnh</span>` : ""}
            </div>
          </div>
          <div class="efb-flashcard" id="fsrs-card" title="Bấm để lật thẻ">
            ${!ui.fcFlipped
              ? `<div class="fc-term">${esc(item.term)}</div><div class="fc-sub">${esc(item.pos)} · Bấm vào thẻ để tự kiểm tra nghĩa rồi chấm độ nhớ FSRS-5</div>`
              : `<div class="fc-term" style="color:var(--accent);">${esc(item.vi)}</div><div class="fc-sub">${esc(item.term)} (${esc(item.pos)})<br>${esc(item.keyword)}</div>`}
          </div>
          ${ui.fcFlipped ? `
            <div class="efb-fsrs-grid">
              <button class="efb-fsrs-btn r1" data-fsrs-r="1">1 · Quên<small>+${p1.interval} ngày</small></button>
              <button class="efb-fsrs-btn r2" data-fsrs-r="2">2 · Khó<small>+${p2.interval} ngày</small></button>
              <button class="efb-fsrs-btn r3" data-fsrs-r="3">3 · Nhớ<small>+${p3.interval} ngày</small></button>
              <button class="efb-fsrs-btn r4" data-fsrs-r="4">4 · Rất dễ<small>+${p4.interval} ngày</small></button>
            </div>` : `<div style="text-align:center;margin-top:12px;"><button class="efb-btn primary" id="fsrs-reveal">Hiện đáp án &amp; chấm độ nhớ</button></div>`}
        </div>`;
      document.getElementById("fsrs-card").onclick = () => { ui.fcFlipped = !ui.fcFlipped; renderVocabResults(container, countEl); };
      const revBtn = document.getElementById("fsrs-reveal");
      if (revBtn) revBtn.onclick = () => { ui.fcFlipped = true; renderVocabResults(container, countEl); };
      container.querySelectorAll("[data-fsrs-r]").forEach((b) => (b.onclick = () => {
        const r = Number(b.dataset.fsrsR);
        const res = rateVocabFsrs(item.id, r);
        ui.fcFlipped = false;
        toast(`Đã lưu FSRS-5 (${item.term}): hẹn ôn lại sau +${res.interval} ngày.`);
        renderVocabResults(container, countEl);
      }));
      return;
    }

    if (ui.vocabMode === "flash") {
      if (!list.length) {
        container.innerHTML = `<div class="efb-card">Không có từ vựng khớp bộ lọc.</div>`;
        return;
      }
      const idx = ui.fcIndex % list.length;
      const item = list[idx];
      const known = !!store.vocabKnown[item.id];
      const srs = store.vocabSrs[item.id];
      container.innerHTML = `
        <div class="efb-card">
          <div class="efb-between" style="margin-bottom:10px;">
            <span class="efb-badge">Thẻ ${idx + 1} / ${list.length} · Bài ${item.lessonId}${srs?.due ? ` · Ôn lại ${srs.due}` : ""}</span>
            <div class="efb-row">
              ${item.marked ? `<span class="efb-badge star">Từ cô nhấn mạnh</span>` : ""}
            </div>
          </div>
          <div class="efb-flashcard" id="fc-card" title="Bấm để lật thẻ">
            ${!ui.fcFlipped
              ? `<div class="fc-term">${esc(item.term)}</div><div class="fc-sub">${esc(item.pos)} · Bấm vào thẻ để xem nghĩa tiếng Việt</div>`
              : `<div class="fc-term" style="color:var(--accent);">${esc(item.vi)}</div><div class="fc-sub">${esc(item.term)} (${esc(item.pos)})<br>${esc(item.keyword)}</div>`}
          </div>
          <div class="efb-between" style="margin-top:12px;">
            <button class="efb-btn" id="fc-prev">← Trước</button>
            <button class="efb-btn ${known ? "done" : ""}" id="fc-known">${known ? "✓ Đã thuộc" : "Đánh dấu đã thuộc"}</button>
            <button class="efb-btn primary" id="fc-next">Tiếp →</button>
          </div>
          ${ui.fcFlipped ? `
            <div class="efb-fsrs-grid">
              <button class="efb-fsrs-btn r1" data-fc-fsrs="1">1 · Quên</button>
              <button class="efb-fsrs-btn r2" data-fc-fsrs="2">2 · Khó</button>
              <button class="efb-fsrs-btn r3" data-fc-fsrs="3">3 · Nhớ</button>
              <button class="efb-fsrs-btn r4" data-fc-fsrs="4">4 · Rất dễ</button>
            </div>` : ""}
          <div style="text-align:center;margin-top:8px;font-size:.78rem;color:var(--ink-secondary);">Phím tắt: <span class="efb-kbd">Space</span> lật thẻ · <span class="efb-kbd">←</span> / <span class="efb-kbd">→</span> chuyển thẻ</div>
        </div>`;
      document.getElementById("fc-card").onclick = () => { ui.fcFlipped = !ui.fcFlipped; renderVocabResults(container, countEl); };
      document.getElementById("fc-prev").onclick = () => { ui.fcIndex = (ui.fcIndex - 1 + list.length) % list.length; ui.fcFlipped = false; renderVocabResults(container, countEl); };
      document.getElementById("fc-next").onclick = () => { ui.fcIndex = (ui.fcIndex + 1) % list.length; ui.fcFlipped = false; renderVocabResults(container, countEl); };
      document.getElementById("fc-known").onclick = () => { store.vocabKnown[item.id] = !store.vocabKnown[item.id]; saveStore(); renderVocabResults(container, countEl); };
      container.querySelectorAll("[data-fc-fsrs]").forEach((b) => (b.onclick = () => {
        const res = rateVocabFsrs(item.id, Number(b.dataset.fcFsrs));
        ui.fcIndex = (ui.fcIndex + 1) % list.length;
        ui.fcFlipped = false;
        toast(`FSRS-5 (${item.term}): +${res.interval} ngày`);
        renderVocabResults(container, countEl);
      }));
      return;
    }

    if (ui.vocabMode === "quiz") {
      if (list.length < 4) {
        container.innerHTML = `<div class="efb-card">Cần ít nhất 4 từ vựng để tạo trắc nghiệm. Hãy bỏ bớt bộ lọc!</div>`;
        return;
      }
      const qi = ui.quizIdx % list.length;
      const target = list[qi];
      const distractors = list.filter((x) => x.id !== target.id).slice(0, 3);
      const opts = [...distractors];
      opts.splice(qi % 4, 0, target);
      container.innerHTML = `
        <div class="efb-card">
          <div class="efb-between" style="margin-bottom:8px;">
            <span class="efb-badge">Câu ${qi + 1} / ${list.length} · Chọn nghĩa đúng</span>
            <div class="efb-row">
              <button class="efb-btn" id="qz-next">Câu khác →</button>
            </div>
          </div>
          <div class="efb-q-title" style="font-size:1.25rem;margin:10px 0;">${esc(target.term)} <span class="efb-badge">${esc(target.pos)}</span></div>
          <div class="efb-row" style="flex-direction:column;align-items:stretch;">
            ${opts.map((o) => {
              const picked = ui.quizPicked === o.id;
              const ok = o.id === target.id;
              let cls = "efb-opt";
              if (ui.quizPicked && ok) cls += " picked";
              return `<button class="${cls}" style="text-align:left;${ui.quizPicked && picked && !ok ? "border-color:var(--error);background:var(--error-soft);color:var(--error);" : ""}" data-qz-opt="${o.id}">${esc(o.vi)} — <small style="font-weight:400;">${esc(o.keyword)}</small></button>`;
            }).join("")}
          </div>
        </div>`;
      document.getElementById("qz-next").onclick = () => { ui.quizIdx++; ui.quizPicked = null; renderVocabResults(container, countEl); };
      container.querySelectorAll("[data-qz-opt]").forEach((b) => (b.onclick = () => { ui.quizPicked = b.dataset.qzOpt; renderVocabResults(container, countEl); }));
      return;
    }

    container.innerHTML = `
      <div class="efb-card efb-table-wrap">
        <table class="efb-table">
          <thead><tr><th>Thuộc</th><th>Từ / Cụm từ</th><th>Loại</th><th>Nghĩa tiếng Việt</th><th>Ghi chú / Lịch FSRS-5</th></tr></thead>
          <tbody>
            ${list.length ? list.map((v) => {
              const srs = store.vocabSrs[v.id];
              return `
              <tr>
                <td style="text-align:center;"><input type="checkbox" data-vknow="${v.id}" ${store.vocabKnown[v.id] ? "checked" : ""} /></td>
                <td>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <b>${esc(v.term)}</b> ${v.marked ? `<span class="efb-badge star">★</span>` : ""}
                  </div>
                </td>
                <td><code>${esc(v.pos)}</code></td>
                <td>${esc(v.vi)}</td>
                <td><small>${esc(v.lessonTitle)} — ${esc(v.keyword)}${srs?.due ? ` · <b>FSRS: ${esc(srs.due)}</b>` : ""}</small></td>
              </tr>`;
            }).join("") : `<tr><td colspan="5" style="text-align:center;color:var(--ink-secondary);">Không có từ vựng khớp bộ lọc.</td></tr>`}
          </tbody>
        </table>
      </div>`;
    container.querySelectorAll("[data-vknow]").forEach((cb) => (cb.onchange = () => { store.vocabKnown[cb.dataset.vknow] = cb.checked; saveStore(); }));
  }

  function renderVocab(main) {
    const lessons = [
      { id: "all", label: "Tất cả" },
      ...DATA.readings.map((r) => ({ id: r.id, label: `Bài ${r.id}` })),
      { id: "05", label: "Bài 05 (Alfitel)" },
    ];
    const dueCount = getDueVocabList(getFilteredVocab()).length;
    main.innerHTML = `
      <div class="efb-stack">
        <section class="efb-card">
          <div class="efb-between" style="margin-bottom:10px;">
            <h2 id="vocab-count" style="margin:0;font-size:1.25rem;">Từ vựng trọng tâm</h2>
            <div class="efb-row">
              <button class="efb-pill-tab ${ui.vocabMode === "list" ? "active" : ""}" data-vmode="list">Danh sách</button>
              <button class="efb-pill-tab ${ui.vocabMode === "fsrs" ? "active" : ""}" data-vmode="fsrs">Ôn FSRS-5 (${dueCount})</button>
              <button class="efb-pill-tab ${ui.vocabMode === "flash" ? "active" : ""}" data-vmode="flash">Thẻ lật</button>
              <button class="efb-pill-tab ${ui.vocabMode === "quiz" ? "active" : ""}" data-vmode="quiz">Trắc nghiệm</button>
            </div>
          </div>
          <div class="efb-row" style="margin-bottom:10px;">
            <input class="efb-input" id="v-search" placeholder="Tìm từ tiếng Anh hoặc tiếng Việt..." value="${esc(ui.vocabQuery)}" style="flex:1;" />
            <button class="efb-btn ${ui.vocabMarkedOnly ? "primary" : ""}" id="v-marked">Chỉ từ cô nhấn mạnh</button>
          </div>
          <div class="efb-row">
            ${lessons.map((l) => `<button class="efb-pill-tab ${ui.vocabFilter === l.id ? "active" : ""}" data-vfilter="${l.id}">${l.label}</button>`).join("")}
          </div>
        </section>
        <div id="vocab-results"></div>
      </div>`;

    const resEl = document.getElementById("vocab-results");
    const cntEl = document.getElementById("vocab-count");
    renderVocabResults(resEl, cntEl);

    document.getElementById("v-search").addEventListener("input", (e) => {
      ui.vocabQuery = e.target.value;
      ui.fcIndex = 0;
      ui.quizPicked = null;
      renderVocabResults(resEl, cntEl);
    });
    document.getElementById("v-marked").onclick = (e) => {
      ui.vocabMarkedOnly = !ui.vocabMarkedOnly;
      e.currentTarget.classList.toggle("primary", ui.vocabMarkedOnly);
      ui.fcIndex = 0;
      renderVocabResults(resEl, cntEl);
    };
    main.querySelectorAll("[data-vfilter]").forEach((b) => (b.onclick = () => {
      ui.vocabFilter = b.dataset.vfilter;
      ui.fcIndex = 0;
      ui.quizPicked = null;
      main.querySelectorAll("[data-vfilter]").forEach((x) => x.classList.toggle("active", x === b));
      renderVocabResults(resEl, cntEl);
    }));
    main.querySelectorAll("[data-vmode]").forEach((b) => (b.onclick = () => {
      ui.vocabMode = b.dataset.vmode;
      ui.fcFlipped = false;
      ui.quizPicked = null;
      main.querySelectorAll("[data-vmode]").forEach((x) => x.classList.toggle("active", x === b));
      renderVocabResults(resEl, cntEl);
    }));
  }

  function renderReadingLessonSelector() {
    const all5 = [
      ...DATA.readings.map((r) => ({ id: r.id, label: `${r.id}. ${r.title}` })),
      { id: "05", label: "05. Alfitel (Cloze)" },
    ];
    return `<div class="efb-row" style="margin-bottom:10px;">
      ${all5.map((r) => `<button class="efb-pill-tab ${ui.readingId === r.id ? "active" : ""}" data-rid="${r.id}">${esc(r.label)}</button>`).join("")}
    </div>`;
  }

  function renderAlfitelInsideReading(main) {
    const cl = DATA.cloze;
    let body = "";

    if (ui.clozeSub === "main") {
      const keys = cl.items.map((it) => `05_cl_${it.num}`);
      const listHtml = cl.items.map((it) => {
        const key = `05_cl_${it.num}`;
        const rec = store.answers[key];
        if (!statusMatches(rec)) return "";
        return `<div class="efb-q ${rec ? (rec.ok ? "ok" : "bad") : ""}">
          <div class="efb-q-title">Câu ${it.num}: ${esc(it.prompt)} <span class="efb-badge ${it.sourceTag.includes("ĐÃ KIỂM") ? "ok" : "star"}">${esc(it.sourceTag)}</span></div>
          <div class="efb-row">${it.options.map((opt) => {
            const l = opt.trim()[0].toLowerCase();
            return `<button class="efb-opt ${rec && rec.val === l ? "picked" : ""}" data-cl="${key}" data-l="${l}" data-num="${it.num}">${esc(opt)}</button>`;
          }).join("")}</div>
          ${rec ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Chưa đúng"} — ${it.answer}) ${esc(it.answerWord)}</b><br>${esc(it.explanation)}<br><b>Nhiễu:</b> ${esc(it.distractors)}</div>` : ""}
        </div>`;
      }).join("");
      body = `
        <div class="efb-card">
          <div class="efb-between" style="margin-bottom:10px;">
            <h3 style="margin:0;">1. Đề gốc Alfitel (7 chỗ trống)</h3>
            <div class="efb-row">
              <button class="efb-btn ${ui.showTrans ? "primary" : ""}" id="tog-trans">${ui.showTrans ? "Đang bật" : "Đang tắt"} dịch song ngữ</button>
            </div>
          </div>
          <div class="efb-passage" style="margin-bottom:14px;">${cl.originalHtml}</div>
          ${renderFilterBar(keys)}
          ${listHtml || `<div class="efb-q">Không còn câu nào khớp bộ lọc hiện tại.</div>`}
        </div>
        ${ui.showTrans ? `<div class="efb-card">
          <h3 style="margin-top:0;">2. Dịch song ngữ Alfitel</h3>
          <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>English</th><th>Tiếng Việt</th></tr></thead><tbody>
          ${cl.bilingual.map((b) => `<tr><td>${esc(b.en)}</td><td>${esc(b.vi)}</td></tr>`).join("")}
          </tbody></table></div>
        </div>` : ""}`;
    } else if (ui.clozeSub === "tf") {
      const keys = cl.trueFalse.map((_, i) => `05_tf_${i}`);
      const listHtml = cl.trueFalse.map((q, i) => {
        const key = `05_tf_${i}`;
        const rec = store.answers[key];
        if (!statusMatches(rec)) return "";
        return `<div class="efb-q ${rec ? (rec.ok ? "ok" : "bad") : ""}">
          <div class="efb-q-title">${i + 1}. ${esc(q.statement)}</div>
          <div class="efb-row">
            <button class="efb-opt ${rec && rec.val === true ? "picked" : ""}" data-ctf="${key}" data-val="true" data-i="${i}">True</button>
            <button class="efb-opt ${rec && rec.val === false ? "picked" : ""}" data-ctf="${key}" data-val="false" data-i="${i}">False</button>
          </div>
          ${rec ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Sai"} (${q.answer ? "True" : "False"})</b> — ${esc(q.explanation)}<br><i>"${esc(q.evidence)}"</i>${q.correction ? `<br><b>Sửa:</b> ${esc(q.correction)}` : ""} <button class="efb-btn" style="padding:2px 8px;font-size:.78rem;margin-left:6px;" data-ev="${esc(q.evidence)}">Soi dẫn chứng</button></div>` : ""}
        </div>`;
      }).join("");
      body = `<div class="efb-card">${renderFilterBar(keys)}${listHtml || `<div class="efb-q">Không còn câu nào khớp bộ lọc hiện tại.</div>`}</div>`;
    } else if (ui.clozeSub === "fill") {
      const keys = cl.fillBlanks.map((_, i) => `05_fill_${i}`);
      const listHtml = cl.fillBlanks.map((q, i) => {
        const key = `05_fill_${i}`;
        const rec = store.answers[key];
        if (!statusMatches(rec)) return "";
        return `<div class="efb-q ${rec ? (rec.ok ? "ok" : "bad") : ""}">
          <div class="efb-q-title">${i + 1}. ${esc(q.sentence)}</div>
          <div class="efb-row">
            <input class="efb-input" id="in_${key}" data-pend="${key}" value="${esc(getInputValue(key, rec))}" placeholder="Gõ đáp án..." />
            <button class="efb-btn primary" data-cfill="${key}" data-i="${i}">Kiểm tra</button>
          </div>
          ${rec ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Sai"} — ${esc(q.answer)}</b> · ${esc(q.explanation)}</div>` : ""}
        </div>`;
      }).join("");
      body = `<div class="efb-card">${renderFilterBar(keys)}${listHtml || `<div class="efb-q">Không còn câu nào khớp bộ lọc hiện tại.</div>`}</div>`;
    } else {
      const keys = [];
      cl.extraCloze.forEach((ex, ei) => ex.items.forEach((it) => keys.push(`05_ex_${ei}_${it.num}`)));
      body = `<div class="efb-card">${renderFilterBar(keys)}</div>` + cl.extraCloze.map((ex, ei) => {
        const rows = ex.items.map((it) => {
          const key = `05_ex_${ei}_${it.num}`;
          const rec = store.answers[key];
          if (!statusMatches(rec)) return "";
          return `<div class="efb-q ${rec ? (rec.ok ? "ok" : "bad") : ""}" style="padding:9px 12px;">
            <div class="efb-row">
              <b>(${it.num})</b>
              ${it.options.map((opt) => {
                const l = opt.trim()[0].toLowerCase();
                return `<button class="efb-opt ${rec && rec.val === l ? "picked" : ""}" data-ex="${key}" data-l="${l}" data-ei="${ei}" data-num="${it.num}">${esc(opt)}</button>`;
              }).join("")}
            </div>
            ${rec ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Sai"} (${it.answer})</b> — ${esc(it.explanation)}${it.distractors ? `<br><b>Nhiễu:</b> ${esc(it.distractors)}` : ""}</div>` : ""}
          </div>`;
        }).join("");
        return `<div class="efb-card"><h3 style="margin-top:0;">${esc(ex.title)}</h3><div class="efb-passage" style="margin-bottom:12px;">${esc(ex.text)}</div>${rows || `<div class="efb-q">Không còn câu nào khớp bộ lọc.</div>`}</div>`;
      }).join("");
    }

    const alfitelPassageCard = `<div class="efb-card efb-split-left">
      <div class="efb-between" style="margin-bottom:8px;">
        <b style="font-size:.9rem;color:var(--ink-heading);">Bài 05 · Alfitel</b>
        ${ui.highlightEv ? `<button class="efb-btn" style="padding:3px 8px;font-size:.76rem;" id="clr-ev-05">Bỏ soi</button>` : ""}
      </div>
      <div class="efb-passage" style="font-size:.92rem;">${ui.highlightEv ? highlightEvidenceHtml(esc(cl.completedText), ui.highlightEv) : cl.originalHtml}</div>
    </div>`;

    const mainContent = (ui.splitView && (ui.clozeSub === "tf" || ui.clozeSub === "fill"))
      ? `<div class="efb-split">${alfitelPassageCard}<div>${body}</div></div>`
      : body;

    main.innerHTML = `
      <div class="efb-stack">
        <section class="efb-card">
          ${renderReadingLessonSelector()}
          <div class="efb-between">
            <div><h2 style="margin:0;font-size:1.25rem;">Bài 05: ${esc(cl.title)}</h2><small style="color:var(--ink-secondary);">${esc(cl.sourceNote)}</small></div>
            <div class="efb-row">
              <button class="efb-btn ${ui.clozeSub === "main" ? "primary" : ""}" data-csub="main">Cloze gốc (7)</button>
              <button class="efb-btn ${ui.clozeSub === "tf" ? "primary" : ""}" data-csub="tf">True/False (10)</button>
              <button class="efb-btn ${ui.clozeSub === "fill" ? "primary" : ""}" data-csub="fill">Điền khuyết (10)</button>
              <button class="efb-btn ${ui.clozeSub === "extra" ? "primary" : ""}" data-csub="extra">3 Đề Cloze thêm (21)</button>
              <button class="efb-btn ${ui.splitView ? "done" : ""}" id="tog-split">${ui.splitView ? "Split-View: Bật" : "Split-View: Tắt"}</button>
            </div>
          </div>
        </section>
        ${mainContent}
      </div>`;

    bindReadingLessonTabs(main);
    bindStatusFilters(main, () => renderAlfitelInsideReading(main));
    bindPendingInputs(main);
    bindEnterCheck(main);
    const sp05 = document.getElementById("tog-split");
    if (sp05) sp05.onclick = () => { ui.splitView = !ui.splitView; renderAlfitelInsideReading(main); };
    const clrEv05 = document.getElementById("clr-ev-05");
    if (clrEv05) clrEv05.onclick = () => { ui.highlightEv = ""; renderAlfitelInsideReading(main); };
    main.querySelectorAll("[data-ev]").forEach((b) => (b.onclick = () => {
      ui.splitView = true;
      ui.highlightEv = b.dataset.ev;
      renderAlfitelInsideReading(main);
      requestAnimationFrame(() => document.getElementById("ev-focus")?.scrollIntoView({ behavior: "smooth", block: "center" }));
    }));
    const tt = document.getElementById("tog-trans");
    if (tt) tt.onclick = () => { ui.showTrans = !ui.showTrans; renderAlfitelInsideReading(main); };
    main.querySelectorAll("[data-csub]").forEach((b) => (b.onclick = () => { ui.clozeSub = b.dataset.csub; ui.statusFilter = "all"; renderAlfitelInsideReading(main); }));
    main.querySelectorAll("[data-cl]").forEach((b) => (b.onclick = () => {
      const it = cl.items.find((x) => x.num === Number(b.dataset.num));
      recordAnswer(b.dataset.cl, b.dataset.l, b.dataset.l === it.answer, { label: `Bài 05 · Alfitel Cloze #${it.num}`, prompt: it.prompt, answerText: `${it.answer}) ${it.answerWord}`, explain: it.explanation, tab: "reading", readingId: "05", clozeSub: "main" });
      renderAlfitelInsideReading(main);
    }));
    main.querySelectorAll("[data-ctf]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.i);
      const q = cl.trueFalse[i];
      const val = b.dataset.val === "true";
      recordAnswer(b.dataset.ctf, val, val === q.answer, { label: `Bài 05 · Alfitel T/F #${i + 1}`, prompt: q.statement, answerText: q.answer ? "True" : "False", explain: q.explanation, evidence: q.evidence, tab: "reading", readingId: "05", clozeSub: "tf" });
      renderAlfitelInsideReading(main);
    }));
    main.querySelectorAll("[data-cfill]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.i);
      const q = cl.fillBlanks[i];
      const key = b.dataset.cfill;
      const raw = (document.getElementById("in_" + key).value || "").trim();
      if (!raw) return toast("Anh gõ đáp án trước nhé!");
      ui.pendingInputs[key] = raw;
      recordAnswer(key, raw, q.accepted.some((a) => norm(a) === norm(raw)), { label: `Bài 05 · Alfitel Điền #${i + 1}`, prompt: q.sentence, answerText: q.answer, explain: q.explanation, evidence: q.evidence, tab: "reading", readingId: "05", clozeSub: "fill" });
      renderAlfitelInsideReading(main);
    }));
    main.querySelectorAll("[data-ex]").forEach((b) => (b.onclick = () => {
      const ei = Number(b.dataset.ei);
      const ex = cl.extraCloze[ei];
      const it = ex.items.find((x) => x.num === Number(b.dataset.num));
      recordAnswer(b.dataset.ex, b.dataset.l, b.dataset.l === it.answer, { label: `${ex.title} #${it.num}`, prompt: `Chọn từ phù hợp cho chỗ trống (${it.num})`, answerText: it.answer, explain: it.explanation, tab: "reading", readingId: "05", clozeSub: "extra" });
      renderAlfitelInsideReading(main);
    }));
  }

  function bindReadingLessonTabs(main) {
    main.querySelectorAll("[data-rid]").forEach((b) => (b.onclick = () => {
      ui.readingId = b.dataset.rid;
      ui.statusFilter = "all";
      renderReading(main);
    }));
  }

  function renderReading(main) {
    if (ui.readingId === "05") {
      renderAlfitelInsideReading(main);
      return;
    }
    const rd = DATA.readings.find((r) => r.id === ui.readingId) || DATA.readings[0];
    let body = "";

    if (ui.readingSub === "read") {
      body = `
        <div class="efb-card">
          <div class="efb-between" style="margin-bottom:10px;">
            <h3 style="margin:0;">1. Nguyên văn tiếng Anh (chuẩn đề thi — bôi đen để dịch nhanh)</h3>
            <div class="efb-row">
              <button class="efb-btn ${ui.showTrans ? "primary" : ""}" id="tog-trans">${ui.showTrans ? "Đang bật" : "Đang tắt"} dịch Việt</button>
              <button class="efb-btn ${ui.showNotes ? "primary" : ""}" id="tog-notes">${ui.showNotes ? "Đang bật" : "Đang tắt"} ghi chú cô</button>
            </div>
          </div>
          <div class="efb-passage">${rd.originalHtml}</div>
          ${ui.showNotes ? `
            <h3 style="margin-top:16px;">2. Ghi chú gốc của cô</h3>
            <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>Nhãn</th><th>Vị trí</th><th>Lưu ý ôn thi</th></tr></thead><tbody>
            ${rd.teacherNotes.map((n) => `<tr><td>${esc(n.label)}</td><td>${n.item}</td><td>${esc(n.note)}</td></tr>`).join("")}
            </tbody></table></div>` : ""}
          ${ui.showTrans ? `
            <h3 style="margin-top:16px;">3. Đọc hiểu song ngữ Anh – Việt</h3>
            <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>English</th><th>Tiếng Việt</th></tr></thead><tbody>
            ${rd.bilingual.map((b) => `<tr><td>${esc(b.en)}</td><td>${esc(b.vi)}</td></tr>`).join("")}
            </tbody></table></div>` : ""}
          <h3 style="margin-top:16px;">4. Dữ kiện cốt lõi (chống bẫy đề)</h3>
          <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>Hạng mục</th><th>Dữ kiện chính xác</th></tr></thead><tbody>
          ${rd.keyFacts.map((k) => `<tr><td><b>${esc(k.label)}</b></td><td>${esc(k.value)}</td></tr>`).join("")}
          </tbody></table></div>
        </div>`;
    } else if (ui.readingSub === "tf") {
      const keys = rd.trueFalse.map((_, i) => `${rd.id}_tf_${i}`);
      const itemsHtml = rd.trueFalse.map((q, i) => {
        const key = `${rd.id}_tf_${i}`;
        const rec = store.answers[key];
        if (!statusMatches(rec)) return "";
        return `<div class="efb-q ${rec ? (rec.ok ? "ok" : "bad") : ""}">
          <div class="efb-q-title">${i + 1}. ${esc(q.statement)}</div>
          <div class="efb-row">
            <button class="efb-opt ${rec && rec.val === true ? "picked" : ""}" data-tf="${key}" data-val="true" data-i="${i}">True</button>
            <button class="efb-opt ${rec && rec.val === false ? "picked" : ""}" data-tf="${key}" data-val="false" data-i="${i}">False</button>
          </div>
          ${rec ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Chưa đúng"} — Đáp án: ${q.answer ? "True" : "False"}</b><br><i>Dẫn chứng: "${esc(q.evidence)}"</i> <button class="efb-btn" style="padding:2px 8px;font-size:.78rem;margin-left:4px;" data-ev="${esc(q.evidence)}">Soi dẫn chứng</button><br>${esc(q.explanation)}${q.trap ? `<br><b>Bẫy:</b> ${esc(q.trap)}` : ""}${q.correction ? `<br><b>Câu sửa đúng:</b> ${esc(q.correction)}` : ""}</div>` : ""}
        </div>`;
      }).join("");
      body = `<div class="efb-card">${renderFilterBar(keys)}${itemsHtml || `<div class="efb-q">Không còn câu nào khớp bộ lọc hiện tại.</div>`}</div>`;
    } else if (ui.readingSub === "fill") {
      const keys = rd.fillBlanks.map((_, i) => `${rd.id}_fill_${i}`);
      const itemsHtml = rd.fillBlanks.map((q, i) => {
        const key = `${rd.id}_fill_${i}`;
        const rec = store.answers[key];
        if (!statusMatches(rec)) return "";
        return `<div class="efb-q ${rec ? (rec.ok ? "ok" : "bad") : ""}">
          <div class="efb-q-title">${i + 1}. ${esc(q.sentence)}</div>
          <div class="efb-row">
            <input class="efb-input" id="in_${key}" data-pend="${key}" value="${esc(getInputValue(key, rec))}" placeholder="Gõ đáp án..." />
            <button class="efb-btn primary" data-fill="${key}" data-i="${i}">Kiểm tra</button>
          </div>
          ${rec ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Chưa đúng"} — Đáp án chuẩn: ${esc(q.answer)}</b> (chấp nhận: ${esc(q.accepted.join(", "))})<br>${esc(q.explanation)} · <i>"${esc(q.evidence)}"</i> <button class="efb-btn" style="padding:2px 8px;font-size:.78rem;margin-left:4px;" data-ev="${esc(q.evidence)}">Soi dẫn chứng</button></div>` : ""}
        </div>`;
      }).join("");
      body = `<div class="efb-card">${renderFilterBar(keys)}${itemsHtml || `<div class="efb-q">Không còn câu nào khớp bộ lọc hiện tại.</div>`}</div>`;
    } else {
      const sc = rd.summaryCloze;
      const bank = sortedBank(sc.wordBank);
      const recs = sc.answers.map((_, i) => store.answers[`${rd.id}_sum_${i}`]);
      const anyChecked = recs.some(Boolean);
      const score = recs.filter((r) => r && r.ok).length;
      body = `<div class="efb-card">
        <div class="efb-between" style="margin-bottom:8px;">
          <h3 style="margin:0;">${esc(sc.title)}</h3>
          <span class="efb-badge">Word Bank xếp A→Z (không lộ thứ tự)</span>
        </div>
        <div class="efb-wb">${bank.map((w) => `<span>${esc(w)}</span>`).join("")}</div>
        <div class="efb-passage">${esc(sc.text)}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:14px 0;">
          ${sc.answers.map((ans, i) => {
            const k = `${rd.id}_sum_${i}`;
            const r = store.answers[k];
            return `<label style="font-size:.84rem;font-weight:700;">(${i + 1}) ${r ? (r.ok ? '<span style="color:var(--done);">✓</span>' : `<span style="color:var(--error);">✗ ${esc(ans)}</span>`) : ""}
              <input class="efb-input" style="min-width:0;width:100%;margin-top:3px;${r ? (r.ok ? "border-color:var(--done);" : "border-color:var(--error);") : ""}" id="${k}" data-pend="${k}" value="${esc(getInputValue(k, r))}" />
            </label>`;
          }).join("")}
        </div>
        <button class="efb-btn primary" id="check-sum">Chấm 8 ô đoạn văn khuyết</button>
        ${anyChecked ? `<div class="efb-explain"><b>Đạt ${score}/${sc.answers.length} ô</b> · Đáp án chuẩn: ${sc.answers.map((a, i) => `(${i + 1}) <b>${esc(a)}</b>`).join(" · ")}</div>` : ""}
      </div>`;
    }

    const readingPassageCard = `<div class="efb-card efb-split-left">
      <div class="efb-between" style="margin-bottom:8px;">
        <b style="font-size:.9rem;color:var(--ink-heading);">Bài ${rd.id}: ${esc(rd.title)}</b>
        ${ui.highlightEv ? `<button class="efb-btn" style="padding:3px 8px;font-size:.76rem;" id="clr-ev">Bỏ soi</button>` : ""}
      </div>
      <div class="efb-passage" style="font-size:.92rem;">${ui.highlightEv ? highlightEvidenceHtml(rd.originalHtml, ui.highlightEv) : rd.originalHtml}</div>
    </div>`;

    const rdMainContent = (ui.splitView && ui.readingSub !== "read")
      ? `<div class="efb-split">${readingPassageCard}<div>${body}</div></div>`
      : body;

    main.innerHTML = `
      <div class="efb-stack">
        <section class="efb-card">
          ${renderReadingLessonSelector()}
          <div class="efb-between">
            <div><h2 style="margin:0;font-size:1.25rem;">Bài ${rd.id}: ${esc(rd.title)}</h2><small style="color:var(--ink-secondary);">${esc(rd.subtitle)}</small></div>
            <div class="efb-row">
              <button class="efb-btn ${ui.readingSub === "read" ? "primary" : ""}" data-rsub="read">Đọc &amp; Ghi chú</button>
              <button class="efb-btn ${ui.readingSub === "tf" ? "primary" : ""}" data-rsub="tf">True/False (${rd.trueFalse.length})</button>
              <button class="efb-btn ${ui.readingSub === "fill" ? "primary" : ""}" data-rsub="fill">Điền khuyết (${rd.fillBlanks.length})</button>
              <button class="efb-btn ${ui.readingSub === "sum" ? "primary" : ""}" data-rsub="sum">Đoạn khuyết (8)</button>
              ${ui.readingSub !== "read" ? `<button class="efb-btn ${ui.splitView ? "done" : ""}" id="tog-split">${ui.splitView ? "Split-View: Bật" : "Split-View: Tắt"}</button>` : ""}
            </div>
          </div>
        </section>
        ${rdMainContent}
      </div>`;

    bindReadingLessonTabs(main);
    bindStatusFilters(main, () => renderReading(main));
    bindPendingInputs(main);
    bindEnterCheck(main);
    const spRd = document.getElementById("tog-split");
    if (spRd) spRd.onclick = () => { ui.splitView = !ui.splitView; renderReading(main); };
    const clrEv = document.getElementById("clr-ev");
    if (clrEv) clrEv.onclick = () => { ui.highlightEv = ""; renderReading(main); };
    main.querySelectorAll("[data-ev]").forEach((b) => (b.onclick = () => {
      ui.splitView = true;
      ui.highlightEv = b.dataset.ev;
      renderReading(main);
      requestAnimationFrame(() => document.getElementById("ev-focus")?.scrollIntoView({ behavior: "smooth", block: "center" }));
    }));
    main.querySelectorAll("[data-rsub]").forEach((b) => (b.onclick = () => { ui.readingSub = b.dataset.rsub; ui.statusFilter = "all"; ui.highlightEv = ""; renderReading(main); }));
    const tt = document.getElementById("tog-trans");
    if (tt) tt.onclick = () => { ui.showTrans = !ui.showTrans; renderReading(main); };
    const tn = document.getElementById("tog-notes");
    if (tn) tn.onclick = () => { ui.showNotes = !ui.showNotes; renderReading(main); };

    main.querySelectorAll("[data-tf]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.i);
      const q = rd.trueFalse[i];
      const val = b.dataset.val === "true";
      recordAnswer(b.dataset.tf, val, val === q.answer, { label: `Bài ${rd.id} · T/F #${i + 1}`, prompt: q.statement, answerText: q.answer ? "True" : "False", explain: q.explanation, evidence: q.evidence, tab: "reading", readingId: rd.id, readingSub: "tf" });
      renderReading(main);
    }));
    main.querySelectorAll("[data-fill]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.i);
      const q = rd.fillBlanks[i];
      const key = b.dataset.fill;
      const raw = (document.getElementById("in_" + key).value || "").trim();
      if (!raw) return toast("Anh gõ đáp án trước khi bấm kiểm tra nhé!");
      ui.pendingInputs[key] = raw;
      recordAnswer(key, raw, q.accepted.some((a) => norm(a) === norm(raw)), { label: `Bài ${rd.id} · Điền #${i + 1}`, prompt: q.sentence, answerText: q.answer, explain: q.explanation, evidence: q.evidence, tab: "reading", readingId: rd.id, readingSub: "fill" });
      renderReading(main);
    }));
    const cs = document.getElementById("check-sum");
    if (cs) cs.onclick = () => {
      const sc = rd.summaryCloze;
      let score = 0;
      sc.answers.forEach((ans, i) => {
        const k = `${rd.id}_sum_${i}`;
        const raw = (document.getElementById(k).value || "").trim();
        ui.pendingInputs[k] = raw;
        const ok = norm(raw) === norm(ans);
        if (ok) score++;
        store.answers[k] = {
          val: raw || "(để trống)",
          ok,
          label: `Bài ${rd.id} · Đoạn khuyết (${i + 1})`,
          prompt: `Điền từ vào chỗ trống (${i + 1}) trong ${sc.title}`,
          answerText: ans,
          explain: `Đáp án chuẩn trong đoạn văn khuyết Bài ${rd.id} là "${ans}".`,
          tab: "reading",
          readingId: rd.id,
          readingSub: "sum",
        };
      });
      saveStore();
      updateHeaderProgress();
      toast(`Đã chấm xong: ${score}/${sc.answers.length} ô đúng!`);
      renderReading(main);
    };
  }

  function renderWriting(main) {
    const isCv = ui.writingSub === "cv";
    let body = "";
    if (isCv) {
      const cv = DATA.cv;
      const draft = store.drafts.cv || "";
      body = `
        <div class="efb-card">
          <div class="efb-between"><h3 style="margin:0;">1. Bố cục 8 phần chuẩn EFB</h3><span class="efb-badge star">★ Trọng tâm Writing số 1</span></div>
          <p style="font-size:.9rem;color:var(--ink-secondary);">${esc(cv.intro)}</p>
          <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>#</th><th>Mục</th><th>Công thức</th><th>Mẹo</th></tr></thead><tbody>
          ${cv.sections8.map((s) => `<tr><td>${s.num}</td><td><b>${esc(s.name)}</b><br><small>${esc(s.vi)}</small></td><td><code>${esc(s.formula)}</code></td><td>${esc(s.tip)}</td></tr>`).join("")}
          </tbody></table></div>
          <h3 style="margin-top:16px;">Động từ hành động mạnh (Action Verbs V2/ed)</h3>
          <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>Động từ</th><th>Nghĩa</th><th>Câu mẫu trong CV</th></tr></thead><tbody>
          ${cv.actionVerbs.map((a) => `<tr><td><b>${esc(a.verb)}</b></td><td>${esc(a.meaning)}</td><td>${esc(a.example)}</td></tr>`).join("")}
          </tbody></table></div>
        </div>
        <div class="efb-card">
          <div class="efb-between"><h3 style="margin:0;">2. Mẫu CV rút gọn siêu dễ thuộc</h3><button class="efb-btn" id="copy-cv-short">Sao chép</button></div>
          <pre class="efb-tpl">${esc(cv.shortTemplate.text)}</pre>
        </div>
        <div class="efb-card">
          <h3 style="margin-top:0;">3. Mẫu CV hoàn chỉnh song ngữ (Marketing Assistant — Bài 02)</h3>
          <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>English CV</th><th>Tiếng Việt</th></tr></thead><tbody>
          ${cv.bilingualFull.rows.map((r) => `<tr><td style="white-space:pre-line;">${esc(r.en)}</td><td style="white-space:pre-line;">${esc(r.vi)}</td></tr>`).join("")}
          </tbody></table></div>
        </div>
        <div class="efb-card">
          <h3 style="margin-top:0;">4. Năm mẫu CV theo 5 vị trí phổ biến</h3>
          ${cv.roleSamples.map((rs, i) => `
            <div class="efb-q">
              <div class="efb-between"><b>${esc(rs.role)}</b><button class="efb-btn" data-copy-role="${i}">Sao chép</button></div>
              <pre class="efb-tpl">${esc(rs.en)}</pre>
              <div style="font-size:.86rem;"><b>Trọng tâm:</b> ${esc(rs.vi)}<br><b>Thay nhanh:</b> ${esc(rs.swapTip)}<br><b>Tránh:</b> ${esc(rs.avoid)}</div>
            </div>`).join("")}
        </div>
        <div class="efb-card">
          <div class="efb-between"><h3 style="margin:0;">5. ${esc(cv.coverLetterMini.title)}</h3><button class="efb-btn" id="copy-cl-mini">Sao chép</button></div>
          <pre class="efb-tpl">${esc(cv.coverLetterMini.text)}</pre>
        </div>
        <div class="efb-card">
          <div class="efb-between"><h3 style="margin:0;">6. Năm đề luyện Writing CV mô phỏng &amp; Ô tự viết</h3><span class="efb-badge" id="w-wc">${countWords(draft)} từ</span></div>
          <ul style="font-size:.9rem;margin:8px 0 12px;">${cv.prompts.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
          <div class="efb-row" style="margin:8px 0;">
            <button class="efb-btn" id="load-cv-tpl">Chèn khung trống 8 phần</button>
            <button class="efb-btn" id="copy-draft">Sao chép bài nháp</button>
          </div>
          <textarea class="efb-textarea" id="w-area" placeholder="Tự gõ bài CV của anh tại đây (tự động lưu)...">${esc(draft)}</textarea>
          <div class="efb-row" style="margin-top:8px;">
            <button class="efb-btn primary" id="btn-rubric-cv">Cô chấm thử CV (tham khảo EFB)</button>
          </div>
          <div id="rubric-out"></div>
          <h3 style="margin-top:16px;">7. Checklist tự chấm</h3>
          ${cv.checklist.map((c, i) => `<label class="efb-check-item"><input type="checkbox" data-chk="cv_${i}" ${store.checks["cv_" + i] ? "checked" : ""} /><span>${esc(c)}</span></label>`).join("")}
        </div>`;
    } else {
      const bp = DATA.bp;
      const draft = store.drafts.bp || "";
      const n = countWords(draft);
      body = `
        <div class="efb-card">
          <h3 style="margin-top:0;">1. Đề bài nguyên văn</h3>
          <pre class="efb-tpl">${esc(bp.originalPrompt)}</pre>
          ${bp.promptNote ? `<p style="font-size:.84rem;color:var(--ink-secondary);margin-top:6px;"><i>${esc(bp.promptNote)}</i></p>` : ""}
          <h3>2. ${esc(bp.originalSample.title)} <span class="efb-badge ok">${bp.originalSample.wordCount} từ</span></h3>
          <div class="efb-passage"><i>${esc(bp.originalSample.en)}</i></div>
          <p style="font-size:.9rem;color:var(--ink-secondary);"><b>Dịch:</b> ${esc(bp.originalSample.vi)}</p>
          <h3 style="margin-top:16px;">3. Công thức 6 bước What – Who – Where – How – Goal</h3>
          <div class="efb-table-wrap"><table class="efb-table"><thead><tr><th>Bước</th><th>Ý nghĩa</th><th>Khung câu dễ nhớ</th></tr></thead><tbody>
          ${bp.formula.map((f) => `<tr><td><b>${esc(f.part)}</b></td><td>${esc(f.meaning)}</td><td><code>${esc(f.frame)}</code></td></tr>`).join("")}
          </tbody></table></div>
        </div>
        <div class="efb-card">
          <h3 style="margin-top:0;">4. Bốn bài mẫu theo 4 nhóm sản phẩm</h3>
          ${bp.samples.map((s, i) => `
            <div class="efb-q">
              <div class="efb-between"><b>${esc(s.group)} — ${esc(s.title)} <span class="efb-badge ok">${s.wordCount} từ</span></b><button class="efb-btn" data-copy-bp="${i}">Sao chép</button></div>
              <p style="margin:6px 0;">${esc(s.en)}</p>
              <small style="color:var(--ink-secondary);"><b>Dịch:</b> ${esc(s.vi)}</small>
            </div>`).join("")}
        </div>
        <div class="efb-card">
          <div class="efb-between"><h3 style="margin:0;">5. Bốn đề luyện tập &amp; Ô tự viết Business Plan (80–100 từ)</h3><span class="efb-badge ${n >= 80 && n <= 100 ? "ok" : n === 0 ? "" : "bad"}" id="w-wc">${n} từ${n >= 80 && n <= 100 ? " · Đạt chuẩn!" : n > 100 ? " · Quá 100" : n > 0 ? " · Chưa đủ 80" : ""}</span></div>
          <ul style="font-size:.9rem;margin:8px 0 12px;">${bp.prompts.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
          <div class="efb-row" style="margin:8px 0;">
            <button class="efb-btn" id="load-bp-tpl">Chèn khung điền trống</button>
            <button class="efb-btn" id="copy-draft">Sao chép bài nháp</button>
          </div>
          <textarea class="efb-textarea" id="w-area" placeholder="Tự viết kế hoạch 80–100 từ của anh...">${esc(draft)}</textarea>
          <div class="efb-row" style="margin-top:8px;">
            <button class="efb-btn primary" id="btn-rubric-bp">Cô chấm thử bài viết (6 tiêu chí)</button>
          </div>
          <div id="rubric-out"></div>
          <h3 style="margin-top:16px;">6. Checklist tự chấm</h3>
          ${bp.checklist.map((c, i) => `<label class="efb-check-item"><input type="checkbox" data-chk="bp_${i}" ${store.checks["bp_" + i] ? "checked" : ""} /><span>${esc(c)}</span></label>`).join("")}
        </div>`;
    }

    main.innerHTML = `
      <div class="efb-stack">
        <section class="efb-card">
          <div class="efb-between">
            <h2 style="margin:0;font-size:1.25rem;">Writing Lab — CV &amp; Short Business Plan</h2>
            <div class="efb-row">
              <button class="efb-pill-tab ${isCv ? "active" : ""}" data-wsub="cv">06. Viết CV ★</button>
              <button class="efb-pill-tab ${!isCv ? "active" : ""}" data-wsub="bp">07. Business Plan (80–100w)</button>
            </div>
          </div>
        </section>
        ${body}
      </div>`;

    main.querySelectorAll("[data-wsub]").forEach((b) => (b.onclick = () => { ui.writingSub = b.dataset.wsub; renderWriting(main); }));
    const cs = document.getElementById("copy-cv-short");
    if (cs) cs.onclick = () => copyText(DATA.cv.shortTemplate.text, "Đã sao chép mẫu CV rút gọn!");
    const ccl = document.getElementById("copy-cl-mini");
    if (ccl) ccl.onclick = () => copyText(DATA.cv.coverLetterMini.text, "Đã sao chép khung Email / Cover Letter!");
    main.querySelectorAll("[data-copy-role]").forEach((b) => (b.onclick = () => copyText(DATA.cv.roleSamples[Number(b.dataset.copyRole)].en, "Đã sao chép mẫu CV!")));
    main.querySelectorAll("[data-copy-bp]").forEach((b) => (b.onclick = () => copyText(DATA.bp.samples[Number(b.dataset.copyBp)].en, "Đã sao chép bài mẫu!")));
    const ta = document.getElementById("w-area");
    const wcBadge = document.getElementById("w-wc");
    const updateWc = () => {
      const n = countWords(ta.value);
      if (isCv) {
        wcBadge.textContent = `${n} từ`;
      } else {
        wcBadge.textContent = `${n} từ` + (n >= 80 && n <= 100 ? " · Đạt chuẩn!" : n > 100 ? " · Quá 100" : n > 0 ? " · Chưa đủ 80" : "");
        wcBadge.className = "efb-badge " + (n >= 80 && n <= 100 ? "ok" : n === 0 ? "" : "bad");
      }
      store.drafts[isCv ? "cv" : "bp"] = ta.value;
      saveStore();
    };
    if (ta) ta.oninput = updateWc;
    const lcv = document.getElementById("load-cv-tpl");
    if (lcv) lcv.onclick = () => { ta.value = DATA.cv.blankTemplate; updateWc(); };
    const lbp = document.getElementById("load-bp-tpl");
    if (lbp) lbp.onclick = () => { ta.value = DATA.bp.blankTemplate; updateWc(); };
    const cpD = document.getElementById("copy-draft");
    if (cpD) cpD.onclick = () => copyText(ta.value, "Đã sao chép bài nháp!");
    const renderRubric = (kind) => {
      const box = document.getElementById("rubric-out");
      if (!box) return;
      const res = kind === "cv" ? evaluateCV(ta.value) : evaluateBusinessPlan(ta.value);
      const disclaimer = kind === "cv"
        ? "Khung chấm tham khảo chuẩn EFB bám sát Bài 02 (chưa có rubric CV chính thức từ cô)."
        : "Bám sát 5 ý đề gốc + giới hạn 80–100 từ + kiểm tra lỗi 'order product'.";
      box.innerHTML = `<div class="efb-rubric">
        <div class="efb-between" style="margin-bottom:6px;">
          <b>Điểm tham khảo: ${res.score} / ${res.maxScore}</b>
          <span class="efb-badge ${res.score >= 8 ? "ok" : res.score >= 5 ? "star" : "bad"}">${res.score >= 8 ? "Rất tốt" : res.score >= 5 ? "Cần bổ sung nhẹ" : "Cần viết thêm"}</span>
        </div>
        <div style="font-size:.8rem;color:var(--ink-secondary);margin-bottom:8px;"><i>${disclaimer}</i></div>
        ${res.rows.map((r) => `<div class="efb-rubric-row"><span class="${r.ok ? "efb-rubric-ok" : "efb-rubric-miss"}">${r.ok ? "✓" : "✗"}</span><div><b>${esc(r.label)}</b><br><span style="color:var(--ink-secondary);font-size:.83rem;">${esc(r.detail)}</span></div></div>`).join("")}
      </div>`;
    };
    const rcv = document.getElementById("btn-rubric-cv");
    if (rcv) rcv.onclick = () => { ui.rubricOpen.cv = true; renderRubric("cv"); };
    const rbp = document.getElementById("btn-rubric-bp");
    if (rbp) rbp.onclick = () => { ui.rubricOpen.bp = true; renderRubric("bp"); };
    if (isCv && ui.rubricOpen.cv && ta.value.trim()) renderRubric("cv");
    if (!isCv && ui.rubricOpen.bp && ta.value.trim()) renderRubric("bp");
    main.querySelectorAll("[data-chk]").forEach((cb) => (cb.onchange = () => { store.checks[cb.dataset.chk] = cb.checked; saveStore(); }));
  }

  function formatTimer(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function renderMock(main) {
    const m = DATA.mocks.find((x) => x.id === ui.mockId) || DATA.mocks[0];
    const isLocked = ui.examMode === "exam" && !ui.examSubmitted[m.id];
    let done = 0, okCount = 0;
    let tfOk = 0, fillOk = 0, clOk = 0;
    const countAns = (k, group) => {
      const r = store.answers[k];
      if (r) {
        done++;
        if (r.ok) {
          okCount++;
          if (group === "tf") tfOk++;
          else if (group === "fill") fillOk++;
          else if (group === "cl") clOk++;
        }
      }
      return r;
    };

    const tfHtml = m.trueFalse.map((q, i) => {
      const k = `${m.id}_tf_${i}`;
      const rec = countAns(k, "tf");
      const cls = rec && !isLocked ? (rec.ok ? "ok" : "bad") : "";
      return `<div class="efb-q ${cls}">
        <div class="efb-q-title">${i + 1}. ${esc(q.statement)}</div>
        <div class="efb-row">
          <button class="efb-opt ${rec && rec.val === true ? "picked" : ""}" data-mtf="${k}" data-val="true" data-i="${i}">True</button>
          <button class="efb-opt ${rec && rec.val === false ? "picked" : ""}" data-mtf="${k}" data-val="false" data-i="${i}">False</button>
        </div>
        ${rec && !isLocked ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Sai"} (${q.answer ? "True" : "False"})</b> — ${esc(q.explanation)} (${esc(q.evidence)})</div>` : ""}
      </div>`;
    }).join("");

    const fillHtml = m.fillBlanks.map((q, i) => {
      const k = `${m.id}_fill_${i}`;
      const rec = countAns(k, "fill");
      const cls = rec && !isLocked ? (rec.ok ? "ok" : "bad") : "";
      return `<div class="efb-q ${cls}">
        <div class="efb-q-title">${i + 1}. ${esc(q.sentence)}</div>
        <div class="efb-row">
          <input class="efb-input" id="min_${k}" data-pend="${k}" value="${esc(getInputValue(k, rec))}" placeholder="Gõ đáp án..." />
          <button class="efb-btn primary" data-mfill="${k}" data-i="${i}">${isLocked ? "Lưu" : "Chấm"}</button>
        </div>
        ${rec && !isLocked ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Sai"} — ${esc(q.answer)}</b> · ${esc(q.explanation)}</div>` : ""}
      </div>`;
    }).join("");

    const clHtml = m.cloze.map((q, i) => {
      const k = `${m.id}_cl_${i}`;
      const rec = countAns(k, "cl");
      const cls = rec && !isLocked ? (rec.ok ? "ok" : "bad") : "";
      return `<div class="efb-q ${cls}">
        <div class="efb-q-title">${i + 1}. ${esc(q.prompt)}</div>
        <div class="efb-row">${q.options.map((opt) => {
          const l = opt.trim()[0].toLowerCase();
          return `<button class="efb-opt ${rec && rec.val === l ? "picked" : ""}" data-mcl="${k}" data-l="${l}" data-i="${i}">${esc(opt)}</button>`;
        }).join("")}</div>
        ${rec && !isLocked ? `<div class="efb-explain"><b>${rec.ok ? "✓ Đúng" : "✗ Sai"} (${q.answer})</b> — ${esc(q.explanation)}${q.distractors ? `<br><b>Nhiễu:</b> ${esc(q.distractors)}` : ""}</div>` : ""}
      </div>`;
    }).join("");

    const totalObj = m.trueFalse.length + m.fillBlanks.length + m.cloze.length;
    const score10 = totalObj ? Math.round((okCount / totalObj) * 100) / 10 : 0;
    const draft = store.drafts[m.id] || "";
    const curSec = ui.timers[m.id] || 0;
    const isRunning = ui.timerRunningId === m.id;

    main.innerHTML = `
      <div class="efb-stack">
        <section class="efb-card">
          <div class="efb-between" style="margin-bottom:10px;">
            <div class="efb-row">${DATA.mocks.map((x) => `<button class="efb-pill-tab ${ui.mockId === x.id ? "active" : ""}" data-mid="${x.id}">${esc(x.title.split("—")[0].trim())}</button>`).join("")}</div>
            <div class="efb-row">
              <span class="efb-timer" id="mock-timer">${formatTimer(curSec)}</span>
              <button class="efb-btn" id="tm-toggle">${isRunning ? "Tạm dừng" : "Bắt đầu giờ"}</button>
              <button class="efb-btn" id="tm-reset">Đặt lại</button>
            </div>
          </div>
          <div class="efb-between" style="gap:10px;">
            <div>
              <h2 style="margin:0;font-size:1.25rem;">${esc(m.title)}</h2>
              <small style="color:var(--ink-secondary);">${esc(m.level)} · ${esc(m.writingFocus)} · ${isLocked ? `Đã chọn/lưu <b>${done}/${totalObj}</b> câu (đang khóa đáp án)` : `Đã đúng <b>${okCount}/${totalObj}</b> câu`}</small>
            </div>
            <div class="efb-row">
              <button class="efb-pill-tab ${ui.examMode === "practice" ? "active" : ""}" id="mode-prac">Luyện từng câu</button>
              <button class="efb-pill-tab ${ui.examMode === "exam" ? "active" : ""}" id="mode-exam">Phòng thi thật</button>
              <button class="efb-btn" id="mock-retry">Làm lại đề này</button>
            </div>
          </div>
          ${ui.examSubmitted[m.id] ? `<div class="efb-score-sheet">
            <b>Phiếu kết quả phần khách quan: ${score10} / 10 điểm (${okCount}/${totalObj} câu đúng · Thời gian: ${formatTimer(curSec)})</b><br>
            <small>Part 1 (T/F): <b>${tfOk}/${m.trueFalse.length}</b> · Part 2 (Điền khuyết): <b>${fillOk}/${m.fillBlanks.length}</b> · Part 3 (Cloze): <b>${clOk}/${m.cloze.length}</b>. Các câu sai đã tự động đưa vào Sổ Lỗi Sai.</small>
          </div>` : ""}
        </section>
        <section class="efb-card"><h3 style="margin-top:0;">Part 1. True / False</h3>${tfHtml}</section>
        <section class="efb-card"><h3 style="margin-top:0;">Part 2. Fill in the Blanks</h3>${fillHtml}</section>
        <section class="efb-card"><h3 style="margin-top:0;">Part 3. Multiple-Choice Cloze</h3>${clHtml}</section>
        <section class="efb-card">
          <div class="efb-between"><h3 style="margin:0;">Part 4. Writing</h3><span class="efb-badge" id="m-wc">${countWords(draft)} từ</span></div>
          <div class="efb-passage" style="margin:10px 0;">${esc(m.writingPrompt)}</div>
          <textarea class="efb-textarea" id="m-draft" placeholder="Gõ bài Writing của đề thi thử tại đây (tự lưu nháp)...">${esc(draft)}</textarea>
          <div class="efb-row" style="margin-top:12px;">
            ${isLocked ? `<button class="efb-btn primary" id="btn-submit-exam">Nộp bài &amp; Chấm điểm (Mở khóa đáp án)</button>` : `<button class="efb-btn primary" id="btn-mock-rubric">Cô chấm thử bài Writing (offline)</button>`}
          </div>
          <div id="mock-rubric-out"></div>
        </section>
      </div>`;

    bindPendingInputs(main);
    bindEnterCheck(main);
    const mp = document.getElementById("mode-prac");
    if (mp) mp.onclick = () => {
      if (isLocked && done > 0 && !confirm("Đề thi đang khóa đáp án và anh đã chọn " + done + " câu. Chuyển sang 'Luyện từng câu' sẽ mở đáp án ngay — anh có chắc không?")) return;
      ui.examMode = "practice";
      renderMock(main);
    };
    const me = document.getElementById("mode-exam");
    if (me) me.onclick = () => { ui.examMode = "exam"; renderMock(main); };
    const subBtn = document.getElementById("btn-submit-exam");
    if (subBtn) subBtn.onclick = () => {
      // Auto-grade any typed fill inputs not saved yet
      m.fillBlanks.forEach((q, i) => {
        const k = `${m.id}_fill_${i}`;
        const el = document.getElementById("min_" + k);
        const raw = (el ? el.value : (ui.pendingInputs[k] || "")).trim();
        if (raw) {
          ui.pendingInputs[k] = raw;
          store.answers[k] = { val: raw, ok: q.accepted.some((a) => norm(a) === norm(raw)), label: `${m.title.split("—")[0].trim()} · Điền #${i + 1}`, prompt: q.sentence, answerText: q.answer, explain: q.explanation, tab: "mock", mockId: m.id };
        } else {
          delete ui.pendingInputs[k];
          delete store.answers[k];
        }
      });
      if (ui.timerRunningId === m.id) { clearInterval(timerHandle); ui.timerRunningId = null; }
      ui.examSubmitted[m.id] = true;
      saveStore();
      updateHeaderProgress();
      toast("Đã nộp bài! Xem phiếu điểm ở đầu trang.");
      renderMock(main);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    const rty = document.getElementById("mock-retry");
    if (rty) rty.onclick = () => {
      if (!confirm("Xóa đáp án đã chọn của đề này để làm lại từ đầu? (Bài nháp Writing vẫn giữ.)")) return;
      m.trueFalse.forEach((_, i) => delete store.answers[`${m.id}_tf_${i}`]);
      m.fillBlanks.forEach((_, i) => { const k = `${m.id}_fill_${i}`; delete store.answers[k]; delete ui.pendingInputs[k]; });
      m.cloze.forEach((_, i) => delete store.answers[`${m.id}_cl_${i}`]);
      delete ui.examSubmitted[m.id];
      ui.timers[m.id] = 0;
      if (ui.timerRunningId === m.id) { clearInterval(timerHandle); ui.timerRunningId = null; }
      saveStore();
      updateHeaderProgress();
      renderMock(main);
    };
    main.querySelectorAll("[data-mid]").forEach((b) => (b.onclick = () => { ui.mockId = b.dataset.mid; renderMock(main); }));
    document.getElementById("tm-toggle").onclick = () => {
      clearInterval(timerHandle);
      if (ui.timerRunningId === m.id) {
        ui.timerRunningId = null;
      } else {
        ui.timerRunningId = m.id;
        timerHandle = setInterval(() => {
          ui.timers[m.id] = (ui.timers[m.id] || 0) + 1;
          const el = document.getElementById("mock-timer");
          if (el && ui.tab === "mock" && ui.mockId === m.id) el.textContent = formatTimer(ui.timers[m.id]);
        }, 1000);
      }
      renderMock(main);
    };
    document.getElementById("tm-reset").onclick = () => {
      if (ui.timerRunningId === m.id) { clearInterval(timerHandle); ui.timerRunningId = null; }
      ui.timers[m.id] = 0;
      renderMock(main);
    };
    main.querySelectorAll("[data-mtf]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.i);
      const q = m.trueFalse[i];
      const val = b.dataset.val === "true";
      recordAnswer(b.dataset.mtf, val, val === q.answer, { label: `${m.title.split("—")[0].trim()} · T/F #${i + 1}`, prompt: q.statement, answerText: q.answer ? "True" : "False", explain: q.explanation, evidence: q.evidence, tab: "mock", mockId: m.id });
      renderMock(main);
    }));
    main.querySelectorAll("[data-mfill]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.i);
      const q = m.fillBlanks[i];
      const k = b.dataset.mfill;
      const raw = (document.getElementById("min_" + k).value || "").trim();
      if (!raw) {
        if (isLocked) {
          delete ui.pendingInputs[k];
          delete store.answers[k];
          saveStore();
          updateHeaderProgress();
          renderMock(main);
          return toast("Đã xóa câu trả lời để trống.");
        }
        return toast("Anh gõ đáp án trước nhé!");
      }
      ui.pendingInputs[k] = raw;
      recordAnswer(k, raw, q.accepted.some((a) => norm(a) === norm(raw)), { label: `${m.title.split("—")[0].trim()} · Điền #${i + 1}`, prompt: q.sentence, answerText: q.answer, explain: q.explanation, tab: "mock", mockId: m.id });
      renderMock(main);
    }));
    main.querySelectorAll("[data-mcl]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.i);
      const q = m.cloze[i];
      recordAnswer(b.dataset.mcl, b.dataset.l, b.dataset.l === q.answer, { label: `${m.title.split("—")[0].trim()} · Cloze #${i + 1}`, prompt: q.prompt, answerText: q.answer, explain: q.explanation, tab: "mock", mockId: m.id });
      renderMock(main);
    }));
    const md = document.getElementById("m-draft");
    if (md) md.oninput = () => {
      store.drafts[m.id] = md.value;
      saveStore();
      const mw = document.getElementById("m-wc");
      if (mw) mw.textContent = `${countWords(md.value)} từ`;
    };
    const mrb = document.getElementById("btn-mock-rubric");
    if (mrb) mrb.onclick = () => {
      const box = document.getElementById("mock-rubric-out");
      if (!box) return;
      const isBp = /business\s+plan/i.test(m.writingFocus || m.writingPrompt || "");
      const res = isBp ? evaluateBusinessPlan(md?.value || "") : evaluateCV(md?.value || "");
      box.innerHTML = `<div class="efb-rubric">
        <div class="efb-between" style="margin-bottom:6px;">
          <b>Điểm tham khảo (${isBp ? "Business Plan 80–100w" : "CV 8 phần"}): ${res.score} / ${res.maxScore}</b>
          <span class="efb-badge ${res.score >= 8 ? "ok" : res.score >= 5 ? "star" : "bad"}">${res.score >= 8 ? "Rất tốt" : res.score >= 5 ? "Cần bổ sung nhẹ" : "Cần viết thêm"}</span>
        </div>
        ${res.rows.map((r) => `<div class="efb-rubric-row"><span class="${r.ok ? "efb-rubric-ok" : "efb-rubric-miss"}">${r.ok ? "✓" : "✗"}</span><div><b>${esc(r.label)}</b><br><span style="color:var(--ink-secondary);font-size:.83rem;">${esc(r.detail)}</span></div></div>`).join("")}
      </div>`;
    };
  }

  function renderWrong(main) {
    const wrongs = Object.entries(store.answers).filter(([k, v]) => isValidAnswerRecord(k, v) && v.ok === false);
    if (!wrongs.length) {
      main.innerHTML = `<div class="efb-card" style="text-align:center;padding:36px 24px;">
        <img width="110" height="110" src="assets/spots/victory.png" alt="" style="object-fit:contain;" />
        <h2>Sổ Lỗi Sai đang trống tinh!</h2>
        <p style="color:var(--ink-secondary);">Hiện chưa có câu nào làm sai. Khi luyện Đọc hiểu (01–05) hoặc Thi thử có câu sai, hệ thống sẽ tự gom về đây để anh ôn lại.</p>
        <button class="efb-btn primary" id="go-read-empty">Luyện Đọc hiểu (5 bài) ngay</button>
      </div>`;
      document.getElementById("go-read-empty").onclick = () => { ui.tab = "reading"; render(); };
      return;
    }
    main.innerHTML = `
      <div class="efb-stack">
        <section class="efb-card">
          <div class="efb-between">
            <h2 style="margin:0;font-size:1.25rem;">Sổ Lỗi Sai (${wrongs.length} câu/ô cần xem lại)</h2>
            <button class="efb-btn done" id="clear-wrong">Gỡ toàn bộ khỏi sổ</button>
          </div>
        </section>
        <section class="efb-card">
          ${wrongs.map(([k, v]) => {
            const isRetrying = ui.wrongRetryKey === k;
            const isTf = v.answerText === "True" || v.answerText === "False";
            return `
            <div class="efb-q bad">
              <div class="efb-between">
                <span class="efb-badge bad">${esc(v.label || k)}</span>
                <div class="efb-row">
                  <button class="efb-btn ${isRetrying ? "" : "done"}" data-wretry="${esc(k)}">${isRetrying ? "Đóng thử lại" : "Thử lại ngay tại đây"}</button>
                  <button class="efb-btn primary" data-jump="${esc(k)}">Làm lại đúng câu →</button>
                  <button class="efb-btn" data-dismiss="${esc(k)}">Gỡ khỏi sổ</button>
                </div>
              </div>
              <div class="efb-q-title" style="margin-top:8px;">${esc(v.prompt || "Mở lại bài gốc để xem câu này.")}</div>
              ${isRetrying ? (isTf
                ? `<div class="efb-row" style="margin-top:8px;">
                    <button class="efb-opt" data-wans-tf="${esc(k)}" data-val="True" data-right="${esc(v.answerText)}">True</button>
                    <button class="efb-opt" data-wans-tf="${esc(k)}" data-val="False" data-right="${esc(v.answerText)}">False</button>
                  </div>`
                : `<div class="efb-row" style="margin-top:8px;">
                    <input class="efb-input" id="wr_${esc(k)}" placeholder="Tự nhớ & gõ lại đáp án..." value="${esc(ui.wrongDraft[k] || "")}" />
                    <button class="efb-btn primary" data-wans-fill="${esc(k)}" data-right="${esc(v.answerText)}">Kiểm tra</button>
                  </div>`)
                : `<div class="efb-explain">
                    <b>Bạn đã chọn/điền:</b> ${esc(v.val === undefined ? "(để trống)" : String(v.val))} · <b>Đáp án đúng:</b> ${esc(v.answerText || "—")}<br>
                    ${esc(v.explain || "")}${v.evidence ? `<br><i>"${esc(v.evidence)}"</i>` : ""}
                  </div>`}
            </div>`;
          }).join("")}
        </section>
      </div>`;
    bindEnterCheck(main);
    main.querySelectorAll("[data-wretry]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.wretry;
      ui.wrongRetryKey = ui.wrongRetryKey === k ? null : k;
      renderWrong(main);
      if (ui.wrongRetryKey) requestAnimationFrame(() => document.getElementById("wr_" + k)?.focus());
    }));
    main.querySelectorAll("[data-wans-tf]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.wansTf;
      const ok = b.dataset.val === b.dataset.right;
      store.answers[k].val = b.dataset.val === "True";
      store.answers[k].ok = ok;
      if (ok) { ui.wrongRetryKey = null; toast("Chuẩn rồi! Đã gỡ khỏi Sổ Lỗi Sai."); }
      else toast("Chưa đúng — xem lại giải thích nhé!");
      saveStore();
      updateHeaderProgress();
      renderWrong(main);
    }));
    main.querySelectorAll("[data-wans-fill]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.wansFill;
      const raw = (document.getElementById("wr_" + k)?.value || "").trim();
      if (!raw) return toast("Anh gõ đáp án trước nhé!");
      ui.wrongDraft[k] = raw;
      const right = b.dataset.right;
      const ok = norm(raw) === norm(right) || norm(raw) === norm(right.split(")")[0]);
      store.answers[k].val = raw;
      store.answers[k].ok = ok;
      if (ok) { ui.wrongRetryKey = null; delete ui.wrongDraft[k]; toast("Chuẩn rồi! Đã gỡ khỏi Sổ Lỗi Sai."); }
      else toast("Chưa khớp đáp án chuẩn — thử xem lại gợi ý nhé!");
      saveStore();
      updateHeaderProgress();
      renderWrong(main);
    }));
    document.getElementById("clear-wrong").onclick = () => {
      if (!confirm(`Gỡ toàn bộ ${wrongs.length} câu sai khỏi Sổ Lỗi Sai?`)) return;
      wrongs.forEach(([k]) => delete store.answers[k]);
      saveStore();
      updateHeaderProgress();
      toast("Đã làm sạch Sổ Lỗi Sai!");
      renderWrong(main);
    };
    main.querySelectorAll("[data-jump]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.jump;
      const v = store.answers[k];
      if (!v) return;
      ui.tab = v.tab === "cloze" ? "reading" : (v.tab || "reading");
      if (v.readingId) ui.readingId = v.readingId;
      if (v.readingSub) ui.readingSub = v.readingSub;
      if (v.clozeSub) ui.clozeSub = v.clozeSub;
      if (v.mockId) ui.mockId = v.mockId;
      ui.statusFilter = "wrong";
      render();
      requestAnimationFrame(() => {
        const direct = document.getElementById(k)
          || document.getElementById("in_" + k)
          || document.getElementById("min_" + k)
          || document.querySelector(`[data-tf="${k}"],[data-cl="${k}"],[data-ctf="${k}"],[data-ex="${k}"],[data-mtf="${k}"],[data-mcl="${k}"]`);
        if (direct) {
          const target = direct.closest(".efb-q") || direct;
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          if (typeof direct.focus === "function") {
            direct.focus({ preventScroll: true });
            if (direct.tagName === "INPUT") direct.select?.();
          }
          const origOutline = target.style.outline;
          target.style.outline = "2px solid var(--accent)";
          setTimeout(() => { target.style.outline = origOutline; }, 1600);
        }
      });
    }));
    main.querySelectorAll("[data-dismiss]").forEach((b) => (b.onclick = () => {
      delete store.answers[b.dataset.dismiss];
      saveStore();
      updateHeaderProgress();
      renderWrong(main);
    }));
  }

  function render() {
    document.querySelectorAll("#main-tabs .nav-tab").forEach((b) =>
      b.classList.toggle("active", b.dataset.tab === ui.tab)
    );
    updateHeaderProgress();
    const main = document.getElementById("app-main");
    if (!main) return;
    if (ui.tab === "dashboard") renderDashboard(main);
    else if (ui.tab === "vocab") renderVocab(main);
    else if (ui.tab === "reading") renderReading(main);
    else if (ui.tab === "writing") renderWriting(main);
    else if (ui.tab === "mock") renderMock(main);
    else renderWrong(main);
  }

  function bindChrome() {
    document.querySelectorAll("#main-tabs .nav-tab").forEach((b) =>
      b.addEventListener("click", () => {
        ui.tab = b.dataset.tab;
        ui.statusFilter = "all";
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      })
    );
    const popBtn = document.getElementById("btn-appearance");
    const pop = document.getElementById("appearance-popover");
    if (popBtn && pop) {
      popBtn.onclick = (e) => {
        e.stopPropagation();
        const next = pop.hidden;
        pop.hidden = !next;
        popBtn.setAttribute("aria-expanded", String(next));
      };
      document.addEventListener("click", (e) => {
        if (!pop.hidden && !pop.contains(e.target) && e.target !== popBtn) {
          pop.hidden = true;
          popBtn.setAttribute("aria-expanded", "false");
        }
      });
    }
    document.querySelectorAll("#theme-grid .theme-chip").forEach((b) => (b.onclick = () => { prefs.theme = b.dataset.themeVal; savePrefs(); applyPrefs(); }));
    document.querySelectorAll("#layout-seg .seg-btn").forEach((b) => (b.onclick = () => { prefs.layout = b.dataset.layoutVal; savePrefs(); applyPrefs(); }));
    document.querySelectorAll("#font-seg .seg-btn").forEach((b) => (b.onclick = () => { prefs.font = b.dataset.fontVal; savePrefs(); applyPrefs(); }));

    const rfs = document.getElementById("range-font-size");
    if (rfs) rfs.oninput = (e) => { prefs.fontSize = Number(e.target.value); savePrefs(); applyPrefs(); };
    document.getElementById("btn-font-dec").onclick = () => { prefs.fontSize = Math.max(14, prefs.fontSize - 0.5); savePrefs(); applyPrefs(); };
    document.getElementById("btn-font-inc").onclick = () => { prefs.fontSize = Math.min(21, prefs.fontSize + 0.5); savePrefs(); applyPrefs(); };

    const rw = document.getElementById("range-warmth");
    if (rw) rw.oninput = (e) => { prefs.warmth = Number(e.target.value); savePrefs(); applyPrefs(); };

    document.getElementById("btn-sticky-toggle").onclick = () => { prefs.sticky = !prefs.sticky; savePrefs(); applyPrefs(); };
    document.getElementById("btn-chill-toggle").onclick = () => { prefs.density = prefs.density === "chill" ? "normal" : "chill"; savePrefs(); applyPrefs(); };
    document.getElementById("btn-layout-cycle").onclick = () => {
      const order = ["compact", "medium", "wide", "full"];
      prefs.layout = order[(order.indexOf(prefs.layout) + 1) % order.length];
      savePrefs();
      applyPrefs();
    };
    const exBtn = document.getElementById("btn-export-json");
    if (exBtn) exBtn.onclick = exportProgressJson;
    const imBtn = document.getElementById("btn-import-json");
    const imInp = document.getElementById("input-import-json");
    if (imBtn && imInp) {
      imBtn.onclick = () => imInp.click();
      imInp.onchange = () => { if (imInp.files?.[0]) importProgressFile(imInp.files[0]); imInp.value = ""; };
    }
    document.getElementById("btn-reset-progress").onclick = () => {
      if (!confirm("Anh có chắc muốn đặt lại toàn bộ tiến độ làm bài và tích checklist? (Bản nháp Writing vẫn được giữ lại.)")) return;
      store.answers = {};
      store.checks = {};
      store.vocabKnown = {};
      store.vocabSrs = {};
      ui.pendingInputs = {};
      saveStore();
      updateHeaderProgress();
      toast("Đã đặt lại tiến độ học!");
      render();
    };
  }

  loadAll();
  applyPrefs();
  bindChrome();
  document.addEventListener("keydown", (e) => {
    if (ui.tab !== "vocab" || ui.vocabMode !== "flash") return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.code === "Space") { e.preventDefault(); document.getElementById("fc-card")?.click(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); document.getElementById("fc-next")?.click(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); document.getElementById("fc-prev")?.click(); }
  });
  render();
})();
