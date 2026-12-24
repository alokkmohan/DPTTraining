(function () {
  "use strict";

  /* ==================== CONFIG ==================== */
  const CFG = window.TRAINING_REPORT_CONFIG || {};
  const TRAINING = CFG.DEFAULT_TRAINING || {};
  const QUALITY = CFG.QUALITY || {};
  const MIN_TOTAL_WORDS = QUALITY.MIN_TOTAL_WORDS || 180;
  const MIN_WORDS = Object.assign(
    { objectives: 20, experience: 25, beneficiaries: 5, listItem: 3, actionActivity: 2, actionStrategy: 3, actionOutput: 2 },
    QUALITY.MIN_WORDS || {}
  );
  const MIN_POINTS = Object.assign(
    { keySkills: 2, practicalApplication: 2, expectedOutcomes: 2, actionPlan: 1 },
    QUALITY.MIN_POINTS || {}
  );
  const DRAFT_KEY = CFG.DRAFT_STORAGE_KEY || "training_report_draft_v4";
  const FILES_DB_NAME = CFG.FILES_DB_NAME || "training_report_files_v1";
  const MAX_FILE_BYTES = (CFG.MAX_FILE_SIZE_MB || 5) * 1024 * 1024;
  const MAX_TOTAL_BYTES = (CFG.MAX_TOTAL_UPLOAD_MB || 15) * 1024 * 1024;
  const MAX_PHOTOS = CFG.MAX_PHOTOS || 10;
  const MAX_DOCS = CFG.MAX_DOCS || 5;
  const COMPRESS_IMAGES = CFG.COMPRESS_IMAGES !== false;
  const IMAGE_MAX_DIM = CFG.IMAGE_MAX_DIMENSION || 1600;
  const IMAGE_QUALITY = CFG.IMAGE_JPEG_QUALITY || 0.82;
  const AI_REVIEW_ENABLED = CFG.AI_REVIEW_ENABLED !== false;

  const isConfigured =
    typeof CFG.APPS_SCRIPT_URL === "string" &&
    CFG.APPS_SCRIPT_URL.startsWith("https://script.google.com/") &&
    !CFG.APPS_SCRIPT_URL.includes("YOUR_DEPLOYMENT_ID");

  const YES = "हाँ";
  const NO = "नहीं";
  const OTHER_DESIGNATION = "अन्य (Other)";

  // Step index -> section key (for jumping from preview / AI issues)
  const SECTION_STEP = {
    general: 1,
    objectives: 2,
    keySkills: 3,
    practicalApplication: 4,
    actionPlan: 5,
    beneficiaries: 6,
    expectedOutcomes: 7,
    experience: 8
  };
  const SECTION_LABEL = {
    objectives: "1. प्रशिक्षण का उद्देश्य",
    keySkills: "2. प्रमुख कौशल",
    practicalApplication: "3. व्यावहारिक उपयोग",
    actionPlan: "4. कार्ययोजना एवं रणनीति",
    beneficiaries: "5. संभावित लाभार्थी",
    expectedOutcomes: "6. अपेक्षित परिणाम",
    experience: "7. अनुभव एवं सुझाव",
    general: "सामान्य"
  };

  /* ==================== STATE ==================== */
  const filesState = { photos: [], certificate: [], documents: [] };
  let currentStep = 0;
  let totalSteps = 11;
  let submitted = false;
  let lastSubmissionResult = null;
  let draftSaveTimer = null;
  let restoring = false;
  let editingFromPreview = false;
  let clientKey = "";
  const aiState = { key: "", result: null, seq: 0, pending: false };

  /* ==================== HELPERS ==================== */
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  function formatDisplayDate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "—";
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  }

  function getTodayISO() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function daysInclusive(startIso, endIso) {
    if (!startIso || !endIso) return 0;
    const s = new Date(startIso + "T00:00:00");
    const e = new Date(endIso + "T00:00:00");
    const diff = Math.round((e - s) / 86400000) + 1;
    return diff > 0 ? diff : 0;
  }

  function makeClientKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  function getTotalUploadBytes() {
    return [...filesState.photos, ...filesState.certificate, ...filesState.documents].reduce((sum, f) => sum + (f.size || 0), 0);
  }

  function showError(message) {
    $("errorBannerText").textContent = message;
    $("errorBanner").classList.remove("hidden");
  }

  function hideError() {
    $("errorBanner").classList.add("hidden");
    $("errorBannerText").textContent = "";
  }

  function setLoading(show, title, message) {
    if (title) $("loadingTitle").textContent = title;
    if (message) $("loadingMessage").textContent = message;
    $("loadingOverlay").classList.toggle("hidden", !show);
  }

  /* ==================== TEXT QUALITY RULES ==================== */
  // Keep these rules in sync with analyzeText_() in apps-script/Code.gs
  const LETTER_RE = /[A-Za-z\u0900-\u0963\u0970-\u097F]/;
  const JUNK_WORDS = new Set([
    "ok", "okay", "okk", "okkk", "oky", "k", "kk", "test", "testing", "tested", "tst", "demo", "sample",
    "na", "n/a", "nil", "null", "none", "no", "yes", "nothing", "abc", "abcd", "abcde", "xyz", "asdf", "asd",
    "qwe", "qwerty", "hello", "hi", "hii", "hey", "xxx", "xx", "x", "aaa", "bbb", "good", "nice", "fine", "done",
    "same", "above", "as", "kuch", "nahi", "nhi", "haan", "han", "ha", "theek", "thik", "hai", "sahi", "ji",
    "ठीक", "है", "नहीं", "हाँ", "हां", "कुछ", "टेस्ट", "ओके", "जी", "अच्छा", "सही", "उपरोक्त", "वही", "समान"
  ]);
  const KEY_SEQS = [
    "asdf", "sdfg", "dfgh", "fghj", "ghjk", "hjkl", "qwer", "tyui", "yuio", "uiop", "zxcv", "xcvb", "cvbn", "vbnm",
    "sdf", "dfg", "ghj", "hjk", "jkl", "zxc", "xcv", "cvb", "vbn", "bnm", "qwe", "adf"
  ];
  const JUNK_MSG = {
    placeholder: "केवल 'ok', 'test', 'ठीक है' जैसे शब्द मान्य नहीं हैं — कृपया अपने शब्दों में सार्थक विवरण लिखें",
    gibberish: "यह टेक्स्ट बेतरतीब अक्षरों (जैसे 'asdf') जैसा लग रहा है — कृपया सार्थक विवरण लिखें",
    repetition: "एक ही शब्द बार-बार दोहराया गया है — कृपया सार्थक विवरण लिखें",
    copied: "यह प्रश्न/उदाहरण की कॉपी लग रहा है — कृपया अपने शब्दों में लिखें"
  };

  function tokenize(text) {
    return String(text || "").split(/\s+/).filter((t) => LETTER_RE.test(t));
  }

  function countWords(text) {
    return tokenize(text).length;
  }

  function normWord(w) {
    return String(w || "")
      .toLowerCase()
      .replace(/^[^a-z0-9\u0900-\u0963\u0966-\u097F]+|[^a-z0-9\u0900-\u0963\u0966-\u097F]+$/g, "");
  }

  function normPhrase(text) {
    return tokenize(text).map(normWord).filter(Boolean).join(" ");
  }

  // raw = token as typed (punctuation trimmed). All-caps acronyms such as KGBV, PFMS, CWSN are real words.
  function isGibberishToken(w, raw) {
    if (/^[a-z]+$/.test(w)) {
      if (w.length >= 3 && /([a-z])\1\1/.test(w)) return true;
      const acronym = /^[A-Z]{2,6}s?$/.test(raw || "");
      if (!acronym && w.length >= 4 && !/[aeiouy]/.test(w)) return true;
      if (!acronym && /[bcdfghjklmnpqrstvwxz]{6,}/.test(w)) return true;
      return KEY_SEQS.some((s) => w.indexOf(s) !== -1);
    }
    if (/[\u0900-\u097F]/.test(w) && /(.)\1\1/.test(w)) return true;
    return false;
  }

  function analyzeText(text) {
    const tokens = tokenize(text);
    const words = tokens.length;
    const res = { words, junk: false, reason: "" };
    if (!words) return res;
    const norm = tokens.map(normWord).filter(Boolean);
    if (!norm.length) return res;
    if (norm.every((w) => JUNK_WORDS.has(w))) {
      res.junk = true;
      res.reason = "placeholder";
      return res;
    }
    const gib = tokens.filter((t) => {
      const n = normWord(t);
      return n && isGibberishToken(n, t.replace(/^[^A-Za-z0-9\u0900-\u097F]+|[^A-Za-z0-9\u0900-\u097F]+$/g, ""));
    }).length;
    if ((words <= 3 && gib >= 1) || (gib >= 2 && gib / words >= 0.3)) {
      res.junk = true;
      res.reason = "gibberish";
      return res;
    }
    if (words >= 8 && new Set(norm).size / words < 0.35) {
      res.junk = true;
      res.reason = "repetition";
    }
    return res;
  }

  function isCopiedFrom(text, reference) {
    const p = normPhrase(text);
    const r = normPhrase(reference);
    if (!p || !r) return false;
    return countWords(text) >= 4 && (r === p || r.indexOf(p) !== -1);
  }

  function getSectionDescription(key) {
    const el = document.querySelector(`[data-desc-for="${key}"]`);
    return el ? el.textContent : "";
  }

  /* ==================== TRAINING INFO (HOME) ==================== */
  function initTrainingInfo() {
    if (CFG.REPORT_TITLE_HI) $("titleHi").textContent = CFG.REPORT_TITLE_HI;
    if (CFG.REPORT_TITLE_EN) $("titleEn").textContent = CFG.REPORT_TITLE_EN;
    if (CFG.REPORT_SUBTITLE) $("reportSubtitle").textContent = CFG.REPORT_SUBTITLE;
    if (!isConfigured) $("configBanner").classList.remove("hidden");

    $("trainingName").value = TRAINING.trainingName || "";
    $("organizingInstitute").value = TRAINING.organizingInstitute || "";
    $("trainingLocation").value = TRAINING.trainingLocation || "";
    $("startDate").value = TRAINING.startDate || "";
    $("endDate").value = TRAINING.endDate || "";
    $("trainingType").value = TRAINING.trainingType || "";

    $("homeTrainingName").textContent = TRAINING.trainingName || "प्रशिक्षण कार्यक्रम";
    $("homeInstitute").textContent = TRAINING.organizingInstitute || "—";
    $("homeLocation").textContent = TRAINING.trainingLocation || "—";
    $("homeDuration").textContent = `${formatDisplayDate(TRAINING.startDate)} से ${formatDisplayDate(TRAINING.endDate)} तक`;
    const days = daysInclusive(TRAINING.startDate, TRAINING.endDate);
    $("homeDays").textContent = days ? `कुल ${days} दिन` : "";
    $("homeType").textContent = TRAINING.trainingType || "—";
    $("homeMinWords").textContent = MIN_TOTAL_WORDS;

    $("rule-keySkills").textContent = `कम से कम ${MIN_POINTS.keySkills} बिंदु भरें — प्रत्येक बिंदु में कम से कम ${MIN_WORDS.listItem} शब्द।`;
    $("rule-practicalApplication").textContent = `कम से कम ${MIN_POINTS.practicalApplication} बिंदु भरें — प्रत्येक बिंदु में कम से कम ${MIN_WORDS.listItem} शब्द।`;
    $("rule-expectedOutcomes").textContent = `कम से कम ${MIN_POINTS.expectedOutcomes} बिंदु भरें — प्रत्येक बिंदु में कम से कम ${MIN_WORDS.listItem} शब्द।`;

    const subDate = $("submissionDate");
    subDate.max = getTodayISO();
    if (TRAINING.startDate) subDate.min = TRAINING.startDate;
  }

  function getParticipated() {
    const el = document.querySelector('input[name="participated"]:checked');
    return el ? el.value : "";
  }

  function syncParticipation() {
    const v = getParticipated();
    $("notAttendedMsg").classList.toggle("hidden", v !== NO);
    if (currentStep === 0) {
      $("btnNextStep").disabled = v === NO;
    }
  }

  /* ==================== DYNAMIC LISTS ==================== */
  const LIST_PLACEHOLDERS = {
    keySkillsList: (i) => `प्रमुख कौशल / नई अवधारणा — बिंदु ${i}`,
    practicalList: (i) => `व्यावहारिक उपयोग — बिंदु ${i}`,
    outcomesList: (i) => `अपेक्षित परिणाम एवं प्रभाव — बिंदु ${i}`
  };

  function createNumberedItem(containerId, value = "") {
    const container = $(containerId);
    const index = container.children.length + 1;
    const row = document.createElement("div");
    row.className = "numbered-item";
    row.innerHTML = `
      <span class="item-index">${index}.</span>
      <input type="text" />
      <button type="button" class="icon-btn" title="हटाएं" aria-label="बिंदु हटाएं">&times;</button>
    `;
    const input = row.querySelector("input");
    input.placeholder = LIST_PLACEHOLDERS[containerId](index);
    input.value = value;
    row.querySelector("button").addEventListener("click", () => {
      if (container.children.length <= 1) {
        input.value = "";
      } else {
        row.remove();
        renumberList(containerId);
      }
      onFormChanged();
    });
    container.appendChild(row);
    return input;
  }

  function renumberList(containerId) {
    Array.from($(containerId).querySelectorAll(".numbered-item")).forEach((row, i) => {
      row.querySelector(".item-index").textContent = `${i + 1}.`;
      row.querySelector("input").placeholder = LIST_PLACEHOLDERS[containerId](i + 1);
    });
  }

  function getListValues(containerId) {
    return Array.from($(containerId).querySelectorAll("input")).map((el) => el.value.trim()).filter(Boolean);
  }

  function getRawListValues(containerId) {
    return Array.from($(containerId).querySelectorAll("input")).map((el) => el.value);
  }

  /* ==================== ACTION PLAN ==================== */
  function addActionRow(data = {}) {
    const tbody = $("actionPlanBody");
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td class="sno-cell" data-label="पंक्ति">${tbody.children.length + 1}</td>
      <td data-label="प्रस्तावित गतिविधि (Activity)"><textarea data-col="activity" placeholder="प्रस्तावित गतिविधि"></textarea></td>
      <td data-label="कार्यान्वयन की रणनीति (Strategy)"><textarea data-col="strategy" placeholder="कार्यान्वयन की रणनीति"></textarea></td>
      <td data-label="समय-सीमा (Timeline)">
        <div class="timeline-range">
          <label class="timeline-mini-label">से (From)
            <input type="date" data-col="timelineFrom" aria-label="समय-सीमा प्रारंभ तिथि" />
          </label>
          <label class="timeline-mini-label">तक (To)
            <input type="date" data-col="timelineTo" aria-label="समय-सीमा समाप्ति तिथि" />
          </label>
        </div>
      </td>
      <td data-label="अपेक्षित आउटपुट (Output)"><textarea data-col="output" placeholder="अपेक्षित आउटपुट"></textarea></td>
      <td class="act-cell"><button type="button" class="icon-btn" title="पंक्ति हटाएं" aria-label="पंक्ति हटाएं">&times;</button></td>
    `;
    ["activity", "strategy", "timelineFrom", "timelineTo", "output"].forEach((col) => {
      tr.querySelector(`[data-col="${col}"]`).value = data[col] || "";
    });
    if (TRAINING.startDate) {
      tr.querySelectorAll('input[type="date"]').forEach((d) => (d.min = TRAINING.startDate));
    }
    tr.querySelector(".act-cell button").addEventListener("click", () => {
      if (tbody.children.length <= 1) {
        tr.querySelectorAll("textarea, input").forEach((el) => (el.value = ""));
      } else {
        tr.remove();
        Array.from(tbody.children).forEach((row, i) => (row.querySelector(".sno-cell").textContent = i + 1));
      }
      onFormChanged();
    });
    tbody.appendChild(tr);
  }

  function formatTimelineRange(from, to) {
    if (from && to) return `${formatDisplayDate(from)} से ${formatDisplayDate(to)}`;
    if (from) return `${formatDisplayDate(from)} से`;
    if (to) return `${formatDisplayDate(to)} तक`;
    return "";
  }

  function getActionPlanValues(filterEmpty = true) {
    const rows = Array.from($("actionPlanBody").children).map((tr) => {
      const v = (c) => tr.querySelector(`[data-col="${c}"]`).value;
      const timelineFrom = v("timelineFrom");
      const timelineTo = v("timelineTo");
      return {
        activity: v("activity").trim(),
        strategy: v("strategy").trim(),
        timelineFrom,
        timelineTo,
        timeline: formatTimelineRange(timelineFrom, timelineTo),
        output: v("output").trim()
      };
    });
    if (!filterEmpty) return rows;
    return rows.filter((r) => r.activity || r.strategy || r.timelineFrom || r.timelineTo || r.output);
  }

  function populateDefaultLists(draft) {
    const fill = (containerId, values) => {
      $(containerId).innerHTML = "";
      const list = Array.isArray(values) && values.length ? values : ["", "", ""];
      list.forEach((v) => createNumberedItem(containerId, v));
    };
    fill("keySkillsList", draft && draft.keySkills);
    fill("practicalList", draft && draft.practicalApplication);
    fill("outcomesList", draft && draft.expectedOutcomes);

    $("actionPlanBody").innerHTML = "";
    const rows = draft && Array.isArray(draft.actionPlan) && draft.actionPlan.length ? draft.actionPlan : [{}, {}, {}];
    rows.forEach((r) => addActionRow(r));
  }

  /* ==================== BENEFICIARIES & DESIGNATION ==================== */
  function getSelectedBeneficiaryChips() {
    return Array.from($("beneficiaryChips").querySelectorAll("input:checked")).map((el) => el.value);
  }

  function syncBeneficiaryOther() {
    $("beneficiaryOtherWrap").classList.toggle("hidden", !$("beneficiaryOtherChip").checked);
  }

  function bindBeneficiaryChips() {
    $("beneficiaryChips").addEventListener("change", (e) => {
      if (e.target.tagName !== "INPUT") return;
      syncBeneficiaryOther();
      if (e.target === $("beneficiaryOtherChip")) {
        if (e.target.checked) $("beneficiaryOtherText").focus();
        return;
      }
      if (e.target.checked) {
        const textarea = $("beneficiaries");
        const current = textarea.value.trim();
        const val = e.target.value;
        if (!current) textarea.value = val;
        else if (current.indexOf(val) === -1) textarea.value = `${current}, ${val}`;
      }
    });
  }

  function getResolvedDesignation() {
    const val = $("designation").value.trim();
    if (val === OTHER_DESIGNATION) return ($("designationOther").value || "").trim();
    return val;
  }

  function syncDesignationOther() {
    $("designationOtherWrap").classList.toggle("hidden", $("designation").value !== OTHER_DESIGNATION);
  }

  function normalizeMobile(v) {
    let d = String(v || "").replace(/\D/g, "");
    if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
    if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
    return d;
  }

  /* ==================== COLLECT DATA ==================== */
  function getBeneficiariesCombined() {
    const base = $("beneficiaries").value.trim();
    const otherText = $("beneficiaryOtherText").value.trim();
    if ($("beneficiaryOtherChip").checked && otherText) {
      return base ? `${base}\nअन्य (Other): ${otherText}` : `अन्य (Other): ${otherText}`;
    }
    return base;
  }

  function collectFormData(includeFiles = true) {
    const wingEl = document.querySelector('input[name="departmentWing"]:checked');
    const payload = {
      trainingName: $("trainingName").value.trim(),
      organizingInstitute: $("organizingInstitute").value.trim(),
      trainingLocation: $("trainingLocation").value.trim(),
      startDate: $("startDate").value,
      endDate: $("endDate").value,
      trainingType: $("trainingType").value,
      participated: getParticipated(),
      participantName: $("participantName").value.trim().replace(/\s+/g, " "),
      participantEmail: $("participantEmail").value.trim(),
      participantMobile: normalizeMobile($("participantMobile").value),
      designation: getResolvedDesignation(),
      designationChoice: $("designation").value,
      departmentWing: wingEl ? wingEl.value : "",
      department: $("department").value.trim(),
      objectives: $("objectives").value.trim(),
      keySkills: getListValues("keySkillsList"),
      practicalApplication: getListValues("practicalList"),
      actionPlan: getActionPlanValues(true),
      beneficiaryTags: getSelectedBeneficiaryChips(),
      beneficiaryOther: $("beneficiaryOtherText").value.trim(),
      beneficiaries: getBeneficiariesCombined(),
      expectedOutcomes: getListValues("outcomesList"),
      experience: $("experience").value.trim(),
      submissionDate: $("submissionDate").value,
      signatureName: $("signatureName").value.trim().replace(/\s+/g, " "),
      declarationAccepted: $("declarationCheck").checked,
      clientKey: clientKey
    };
    payload.totalWords = computeSectionWords(payload).total;

    if (includeFiles) {
      const strip = (arr) => arr.map(({ name, mimeType, size, dataBase64 }) => ({ name, mimeType, size, dataBase64 }));
      payload.files = {
        photos: strip(filesState.photos),
        certificate: strip(filesState.certificate),
        documents: strip(filesState.documents)
      };
    }
    return payload;
  }

  function computeSectionWords(data) {
    const sumList = (arr) => (arr || []).reduce((s, v) => s + countWords(v), 0);
    const counts = {
      objectives: countWords(data.objectives),
      keySkills: sumList(data.keySkills),
      practicalApplication: sumList(data.practicalApplication),
      actionPlan: (data.actionPlan || []).reduce(
        (s, r) => s + countWords(r.activity) + countWords(r.strategy) + countWords(r.output),
        0
      ),
      beneficiaries: countWords(data.beneficiaries),
      expectedOutcomes: sumList(data.expectedOutcomes),
      experience: countWords(data.experience)
    };
    counts.total = Object.keys(counts).reduce((s, k) => s + counts[k], 0);
    return counts;
  }

  function findCrossSectionDuplicates(data) {
    const entries = [];
    const push = (section, text) => {
      if (countWords(text) >= 4) entries.push({ section, phrase: normPhrase(text) });
    };
    push("objectives", data.objectives);
    push("beneficiaries", $("beneficiaries").value);
    push("experience", data.experience);
    (data.keySkills || []).forEach((t) => push("keySkills", t));
    (data.practicalApplication || []).forEach((t) => push("practicalApplication", t));
    (data.expectedOutcomes || []).forEach((t) => push("expectedOutcomes", t));
    (data.actionPlan || []).forEach((r) => {
      push("actionPlan", r.activity);
      push("actionPlan", r.strategy);
      push("actionPlan", r.output);
    });
    const seen = new Map();
    const dupSections = new Set();
    entries.forEach((e) => {
      if (seen.has(e.phrase) && seen.get(e.phrase) !== e.section) {
        dupSections.add(seen.get(e.phrase));
        dupSections.add(e.section);
      } else if (!seen.has(e.phrase)) {
        seen.set(e.phrase, e.section);
      }
    });
    return Array.from(dupSections);
  }

  /* ==================== VALIDATION ==================== */
  function clearErrors() {
    hideError();
    document.querySelectorAll(".field-error").forEach((el) => (el.textContent = ""));
    document.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
  }

  function applyErrors(errs) {
    errs.forEach((e) => {
      if (e.el && !e.noMark) e.el.classList.add("invalid");
      const slot = document.querySelector(`[data-error-for="${e.key}"]`);
      if (slot) slot.textContent = (slot.textContent ? slot.textContent + " " : "") + e.msg;
    });
    showError(
      errs.length === 1
        ? "कृपया आगे बढ़ने से पहले लाल रंग में दिखाई गई कमी ठीक करें।"
        : `कृपया आगे बढ़ने से पहले लाल रंग में दिखाई गई ${errs.length} कमियाँ ठीक करें।`
    );
    const first = errs.find((e) => e.el);
    if (first && first.el) {
      try {
        first.el.focus({ preventScroll: true });
      } catch (_) {}
      first.el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function validateTextField(id, minWords) {
    const el = $(id);
    const text = el.value.trim();
    if (!text) return [{ key: id, el, msg: "यह फ़ील्ड अनिवार्य है।" }];
    const a = analyzeText(text);
    if (a.junk) return [{ key: id, el, msg: JUNK_MSG[a.reason] + "।" }];
    if (isCopiedFrom(text, getSectionDescription(id)) || isCopiedFrom(text, el.placeholder)) {
      return [{ key: id, el, msg: JUNK_MSG.copied + "।" }];
    }
    if (a.words < minWords) return [{ key: id, el, msg: `कम से कम ${minWords} शब्द लिखें (अभी ${a.words} शब्द)।` }];
    return [];
  }

  function validateList(containerId, key, minPoints) {
    const inputs = Array.from($(containerId).querySelectorAll("input"));
    const filled = inputs.filter((i) => i.value.trim());
    const msgs = [];
    let firstEl = null;
    const seen = new Map();
    filled.forEach((inp) => {
      const idx = inputs.indexOf(inp) + 1;
      const a = analyzeText(inp.value);
      const phrase = normPhrase(inp.value);
      let m = "";
      if (a.junk) m = JUNK_MSG[a.reason];
      else if (phrase && phrase === normPhrase(inp.placeholder)) m = JUNK_MSG.copied;
      else if (a.words < MIN_WORDS.listItem) m = `कम से कम ${MIN_WORDS.listItem} शब्द लिखें`;
      else if (seen.has(phrase)) m = `बिंदु ${seen.get(phrase)} जैसा ही है — अलग बिंदु लिखें`;
      else seen.set(phrase, idx);
      if (m) {
        inp.classList.add("invalid");
        msgs.push(`बिंदु ${idx}: ${m}।`);
        firstEl = firstEl || inp;
      }
    });
    if (filled.length < minPoints) {
      msgs.unshift(`कम से कम ${minPoints} बिंदु भरें (अभी ${filled.length})।`);
      const empty = inputs.find((i) => !i.value.trim());
      if (empty) empty.classList.add("invalid");
      firstEl = firstEl || empty || inputs[0];
    }
    return msgs.length ? [{ key, el: firstEl, msg: msgs.join(" "), noMark: true }] : [];
  }

  function validateActionPlan() {
    const rows = Array.from($("actionPlanBody").children);
    const msgs = [];
    let firstEl = null;
    let complete = 0;
    rows.forEach((tr, i) => {
      const f = (c) => tr.querySelector(`[data-col="${c}"]`);
      const act = f("activity"), str = f("strategy"), from = f("timelineFrom"), to = f("timelineTo"), out = f("output");
      if (![act, str, from, to, out].some((e) => e.value.trim())) return;
      const rowMsgs = [];
      const mark = (el) => {
        el.classList.add("invalid");
        firstEl = firstEl || el;
      };
      const checkText = (el, min, label) => {
        const v = el.value.trim();
        if (!v) {
          mark(el);
          rowMsgs.push(`${label} भरें`);
          return;
        }
        const a = analyzeText(v);
        if (a.junk) {
          mark(el);
          rowMsgs.push(`${label} में सार्थक विवरण लिखें`);
        } else if (a.words < min) {
          mark(el);
          rowMsgs.push(`${label} में कम से कम ${min} शब्द`);
        }
      };
      checkText(act, MIN_WORDS.actionActivity, "गतिविधि");
      checkText(str, MIN_WORDS.actionStrategy, "रणनीति");
      if (!from.value) {
        mark(from);
        rowMsgs.push("प्रारंभ तिथि (से)");
      }
      if (!to.value) {
        mark(to);
        rowMsgs.push("समाप्ति तिथि (तक)");
      }
      if (from.value && to.value && to.value < from.value) {
        mark(to);
        rowMsgs.push("'तक' तिथि 'से' तिथि से पहले नहीं हो सकती");
      }
      if (from.value && TRAINING.startDate && from.value < TRAINING.startDate) {
        mark(from);
        rowMsgs.push(`समय-सीमा प्रशिक्षण प्रारंभ (${formatDisplayDate(TRAINING.startDate)}) के बाद की हो`);
      }
      checkText(out, MIN_WORDS.actionOutput, "आउटपुट");
      if (rowMsgs.length) msgs.push(`पंक्ति ${i + 1}: ${rowMsgs.join(", ")}।`);
      else complete++;
    });
    if (complete < MIN_POINTS.actionPlan && !msgs.length) {
      msgs.push(`कम से कम ${MIN_POINTS.actionPlan} पंक्ति पूरी भरें (गतिविधि, रणनीति, समय-सीमा, आउटपुट)।`);
      firstEl = rows[0] ? rows[0].querySelector("textarea") : null;
      if (firstEl) firstEl.classList.add("invalid");
    }
    return msgs.length ? [{ key: "actionPlan", el: firstEl, msg: msgs.join(" "), noMark: true }] : [];
  }

  function validateParticipant() {
    const errs = [];
    const nameEl = $("participantName");
    const name = nameEl.value.trim().replace(/\s+/g, " ");
    if (!name) errs.push({ key: "participantName", el: nameEl, msg: "अपना पूरा नाम लिखें।" });
    else if (!/^[A-Za-z\u0900-\u097F.'\s]+$/.test(name)) errs.push({ key: "participantName", el: nameEl, msg: "नाम में केवल अक्षर लिखें (अंक या चिह्न नहीं)।" });
    else if (name.replace(/[\s.']/g, "").length < 3 || analyzeText(name).junk) errs.push({ key: "participantName", el: nameEl, msg: "कृपया अपना वास्तविक पूरा नाम लिखें।" });

    const emailEl = $("participantEmail");
    const email = emailEl.value.trim();
    if (!email) errs.push({ key: "participantEmail", el: emailEl, msg: "ईमेल आईडी लिखें।" });
    else if (!/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email)) errs.push({ key: "participantEmail", el: emailEl, msg: "सही ईमेल आईडी लिखें (जैसे name@gmail.com)।" });

    const mobEl = $("participantMobile");
    const mob = normalizeMobile(mobEl.value);
    if (!mobEl.value.trim()) errs.push({ key: "participantMobile", el: mobEl, msg: "मोबाइल नंबर लिखें।" });
    else if (!/^[6-9]\d{9}$/.test(mob)) errs.push({ key: "participantMobile", el: mobEl, msg: "सही 10 अंकों का मोबाइल नंबर लिखें (6, 7, 8 या 9 से शुरू)।" });

    const desEl = $("designation");
    if (!desEl.value) errs.push({ key: "designation", el: desEl, msg: "पदनाम चुनें।" });
    else if (desEl.value === OTHER_DESIGNATION) {
      const o = $("designationOther");
      if (o.value.trim().replace(/[^A-Za-z\u0900-\u097F]/g, "").length < 2 || analyzeText(o.value).junk) {
        errs.push({ key: "designationOther", el: o, msg: "अपना पदनाम लिखें।" });
      }
    }

    if (!document.querySelector('input[name="departmentWing"]:checked')) {
      errs.push({ key: "departmentWing", el: document.querySelector('input[name="departmentWing"]'), msg: "बेसिक या माध्यमिक चुनें।", noMark: true });
    }
    const distEl = $("department");
    if (!distEl.value) errs.push({ key: "department", el: distEl, msg: "जनपद चुनें।" });
    return errs;
  }

  function validateBeneficiaries() {
    const errs = validateTextField("beneficiaries", MIN_WORDS.beneficiaries);
    if ($("beneficiaryOtherChip").checked) {
      const o = $("beneficiaryOtherText");
      if (!o.value.trim()) errs.push({ key: "beneficiaryOther", el: o, msg: "'अन्य' लाभार्थी का उल्लेख करें या 'अन्य' का चयन हटाएँ।" });
      else if (analyzeText(o.value).junk) errs.push({ key: "beneficiaryOther", el: o, msg: JUNK_MSG.placeholder + "।" });
    }
    return errs;
  }

  function validateTotals() {
    const data = collectFormData(false);
    const counts = computeSectionWords(data);
    const errs = [];
    if (counts.total < MIN_TOTAL_WORDS) {
      errs.push({
        key: "totalWords",
        el: $("experience"),
        noMark: true,
        msg: `पूरी रिपोर्ट में कम से कम ${MIN_TOTAL_WORDS} शब्द आवश्यक हैं — अभी ${counts.total} शब्द हैं। ${MIN_TOTAL_WORDS - counts.total} शब्द और जोड़ें (इसी भाग में या ऊपर दी गई सूची से किसी भी भाग में)।`
      });
    }
    const dups = findCrossSectionDuplicates(data);
    if (dups.length) {
      errs.push({
        key: "totalWords",
        el: $("experience"),
        noMark: true,
        msg: `एक ही टेक्स्ट कई भागों में कॉपी किया गया है (${dups.map((s) => SECTION_LABEL[s]).join(", ")}) — हर भाग में अलग विवरण लिखें।`
      });
    }
    return errs;
  }

  function validateDeclaration() {
    const errs = [];
    const dateEl = $("submissionDate");
    const today = getTodayISO();
    if (!dateEl.value) errs.push({ key: "submissionDate", el: dateEl, msg: "तिथि चुनें।" });
    else if (dateEl.value > today) errs.push({ key: "submissionDate", el: dateEl, msg: "भविष्य की तिथि नहीं चुन सकते।" });
    else if (TRAINING.startDate && dateEl.value < TRAINING.startDate) errs.push({ key: "submissionDate", el: dateEl, msg: `तिथि प्रशिक्षण प्रारंभ (${formatDisplayDate(TRAINING.startDate)}) से पहले की नहीं हो सकती।` });

    const sigEl = $("signatureName");
    const sig = sigEl.value.trim();
    const name = $("participantName").value.trim();
    const norm = (s) => s.toLowerCase().replace(/[\s.']+/g, " ").trim();
    if (!sig) errs.push({ key: "signatureName", el: sigEl, msg: "डिजिटल हस्ताक्षर के रूप में अपना पूरा नाम लिखें।" });
    else if (norm(sig) !== norm(name)) errs.push({ key: "signatureName", el: sigEl, msg: `हस्ताक्षर में वही नाम लिखें जो भाग 2 में लिखा है: "${name}"।` });

    if (!$("declarationCheck").checked) errs.push({ key: "declarationCheck", el: $("declarationCheck"), msg: "घोषणा स्वीकार करने के लिए बॉक्स पर टिक करें।", noMark: true });
    return errs;
  }

  const STEP_VALIDATORS = [
    () => {
      const v = getParticipated();
      if (v === YES) return [];
      return [{
        key: "participated",
        el: document.querySelector('input[name="participated"]'),
        noMark: true,
        msg: v === NO ? "यह रिपोर्ट केवल प्रतिभागी अधिकारियों हेतु है।" : "कृपया चुनें — क्या आपने इस प्रशिक्षण में प्रतिभाग किया था?"
      }];
    },
    validateParticipant,
    () => validateTextField("objectives", MIN_WORDS.objectives),
    () => validateList("keySkillsList", "keySkills", MIN_POINTS.keySkills),
    () => validateList("practicalList", "practicalApplication", MIN_POINTS.practicalApplication),
    validateActionPlan,
    validateBeneficiaries,
    () => validateList("outcomesList", "expectedOutcomes", MIN_POINTS.expectedOutcomes),
    () => {
      const e = validateTextField("experience", MIN_WORDS.experience);
      return e.length ? e : validateTotals();
    },
    () => [],
    validateDeclaration
  ];

  function validateStep(stepIndex, showUi = true) {
    clearErrors();
    const errs = (STEP_VALIDATORS[stepIndex] || (() => []))();
    if (errs.length && showUi) applyErrors(errs);
    if (!showUi) clearErrors();
    return errs.length === 0;
  }

  function validateAll() {
    for (let i = 0; i < STEP_VALIDATORS.length; i++) {
      clearErrors();
      const errs = STEP_VALIDATORS[i]();
      if (errs.length) return { ok: false, step: i, errs };
    }
    clearErrors();
    return { ok: true };
  }

  /* ==================== WORD METERS ==================== */
  function meterHtml(count, min, extra) {
    const ok = count >= min;
    return `<span class="meter-dot ${ok ? "ok" : ""}"></span>${count} शब्द <span class="meter-min">/ न्यूनतम ${min}</span>${extra ? ` <span class="meter-extra">${extra}</span>` : ""}`;
  }

  function setMeter(id, count, min, extra) {
    const el = $(id);
    if (!el) return;
    el.innerHTML = meterHtml(count, min, extra);
    el.classList.toggle("meter-ok", count >= min);
  }

  function updateMeters() {
    const data = collectFormData(false);
    const c = computeSectionWords(data);
    setMeter("meter-objectives", c.objectives, MIN_WORDS.objectives);
    setMeter("meter-experience", c.experience, MIN_WORDS.experience);
    setMeter("meter-beneficiaries", c.beneficiaries, MIN_WORDS.beneficiaries);
    const listMeter = (id, words, filled, minPts) => {
      const el = $(id);
      if (!el) return;
      const ok = filled >= minPts;
      el.innerHTML = `<span class="meter-dot ${ok ? "ok" : ""}"></span>${filled} / ${minPts} बिंदु भरे गए <span class="meter-min">· ${words} शब्द</span>`;
      el.classList.toggle("meter-ok", ok);
    };
    listMeter("meter-keySkills", c.keySkills, data.keySkills.length, MIN_POINTS.keySkills);
    listMeter("meter-practicalApplication", c.practicalApplication, data.practicalApplication.length, MIN_POINTS.practicalApplication);
    listMeter("meter-expectedOutcomes", c.expectedOutcomes, data.expectedOutcomes.length, MIN_POINTS.expectedOutcomes);
    const ap = $("meter-actionPlan");
    if (ap) {
      const ok = data.actionPlan.length >= MIN_POINTS.actionPlan;
      ap.innerHTML = `<span class="meter-dot ${ok ? "ok" : ""}"></span>${data.actionPlan.length} पंक्ति भरी गई <span class="meter-min">/ न्यूनतम ${MIN_POINTS.actionPlan} · ${c.actionPlan} शब्द</span>`;
      ap.classList.toggle("meter-ok", ok);
    }

    const pill = $("wizardWordsLabel");
    pill.textContent = `कुल शब्द ${c.total} / ${MIN_TOTAL_WORDS}`;
    pill.classList.toggle("words-ok", c.total >= MIN_TOTAL_WORDS);
    pill.classList.toggle("hidden", currentStep < 2);

    const summary = renderWordsSummary(c);
    $("wordsSummaryExperience").innerHTML = summary;
    $("wordsSummaryFinal").innerHTML = summary;
  }

  function renderWordsSummary(c) {
    const ok = c.total >= MIN_TOTAL_WORDS;
    const pct = Math.min(100, Math.round((c.total / MIN_TOTAL_WORDS) * 100));
    const rows = ["objectives", "keySkills", "practicalApplication", "actionPlan", "beneficiaries", "expectedOutcomes", "experience"]
      .map(
        (k) =>
          `<button type="button" class="ws-row" data-jump="${SECTION_STEP[k]}"><span>${SECTION_LABEL[k]}</span><strong>${c[k]}</strong></button>`
      )
      .join("");
    return `
      <div class="ws-head ${ok ? "ok" : ""}">
        <div><strong>पूरी रिपोर्ट: ${c.total} शब्द</strong> <span>(न्यूनतम ${MIN_TOTAL_WORDS})</span></div>
        <div class="ws-status">${ok ? "✓ पर्याप्त" : `${MIN_TOTAL_WORDS - c.total} शब्द और चाहिए`}</div>
      </div>
      <div class="ws-bar"><div style="width:${pct}%"></div></div>
      <div class="ws-grid">${rows}</div>`;
  }

  /* ==================== WIZARD NAVIGATION ==================== */
  function getSteps() {
    return Array.from(document.querySelectorAll(".wizard-step"));
  }

  function showFormView() {
    $("previewScreen").classList.add("hidden");
    $("successCard").classList.add("hidden");
    $("trainingReportForm").classList.remove("hidden");
  }

  function showStep(stepIndex, opts = {}) {
    const steps = getSteps();
    totalSteps = steps.length;
    stepIndex = Math.max(0, Math.min(totalSteps - 1, stepIndex));
    currentStep = stepIndex;
    showFormView();
    hideError();
    steps.forEach((sec, idx) => sec.classList.toggle("hidden", idx !== currentStep));

    $("btnPrevStep").classList.toggle("btn-invisible", currentStep === 0);
    const next = $("btnNextStep");
    next.textContent = currentStep === totalSteps - 1 ? "प्रिव्यू देखें →" : "आगे बढ़ें →";
    next.disabled = currentStep === 0 && getParticipated() === NO;
    $("btnBackToPreview").classList.toggle("hidden", !editingFromPreview);
    $("wizardStepTitle").textContent = steps[currentStep].getAttribute("data-step-title") || "";

    updateProgress();
    updateMeters();
    if (opts.push) history.pushState({ trStep: currentStep }, "");
    if (opts.scroll !== false) window.scrollTo({ top: 0, behavior: "smooth" });
    if (!restoring) scheduleDraftSave();
  }

  function updateProgress() {
    const pct = Math.round(((currentStep + 1) / totalSteps) * 100);
    $("wizardSliderFill").style.width = `${pct}%`;
    $("wizardProgressBar").setAttribute("aria-valuenow", String(pct));
    $("wizardStepLabel").textContent = `भाग ${currentStep + 1} / ${totalSteps}`;
  }

  function goNext() {
    if (!validateStep(currentStep)) return;
    if (currentStep < totalSteps - 1) showStep(currentStep + 1, { push: true });
    else handleShowPreview({ push: true });
  }

  function goPrev() {
    if (currentStep > 0) showStep(currentStep - 1, { push: true });
  }

  function jumpToStep(step) {
    editingFromPreview = !$("previewScreen").classList.contains("hidden") || editingFromPreview;
    showStep(step, { push: true });
  }

  // Browser Back / Forward button: move between steps instead of leaving the page
  function onPopState(e) {
    const st = e.state || {};
    if (submitted) {
      history.pushState({ trView: "success" }, "");
      return;
    }
    if (st.trView === "preview") {
      handleShowPreview({ push: false });
      return;
    }
    const target = typeof st.trStep === "number" ? st.trStep : 0;
    const formHidden = $("trainingReportForm").classList.contains("hidden");
    if (target > currentStep && !formHidden) {
      for (let k = currentStep; k < target; k++) {
        if (!validateStep(k, false)) {
          showStep(k, { scroll: true });
          validateStep(k, true);
          history.pushState({ trStep: k }, "");
          return;
        }
      }
    }
    showStep(target);
  }

  /* ==================== FILES (compress + IndexedDB persistence) ==================== */
  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("फ़ाइल पढ़ने में त्रुटि: " + file.name));
      reader.readAsDataURL(file);
    });
  }

  function compressImageFile(file) {
    return new Promise((resolve) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        let { width, height } = img;
        if (width > IMAGE_MAX_DIM || height > IMAGE_MAX_DIM) {
          const ratio = Math.min(IMAGE_MAX_DIM / width, IMAGE_MAX_DIM / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff"; // transparent PNG -> white (not black) background in JPEG
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", IMAGE_QUALITY);
        const base64 = dataUrl.split(",")[1];
        resolve({
          name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
          mimeType: "image/jpeg",
          size: Math.round((base64.length * 3) / 4),
          dataBase64: base64,
          previewUrl: dataUrl
        });
      };
      img.onerror = async () => {
        URL.revokeObjectURL(objUrl);
        resolve(await toEncodedObject(file));
      };
      img.src = objUrl;
    });
  }

  async function toEncodedObject(file) {
    const dataUrl = await readFileAsDataURL(file);
    const mime = file.type || "application/octet-stream";
    return {
      name: file.name,
      mimeType: mime,
      size: file.size,
      dataBase64: dataUrl.split(",")[1],
      previewUrl: mime.startsWith("image/") ? dataUrl : null
    };
  }

  async function processIncomingFiles(category, fileList) {
    hideError();
    const files = Array.from(fileList || []);
    if (!files.length) return;

    if (category === "certificate") {
      const file = files[0];
      if (!file.type.startsWith("image/") && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
        showError("प्रमाण-पत्र केवल PDF या Image फ़ॉर्मेट में होना चाहिए।");
        return;
      }
      const processed =
        COMPRESS_IMAGES && file.type.startsWith("image/") && file.size > 400 * 1024 ? await compressImageFile(file) : await toEncodedObject(file);
      const newTotal = getTotalUploadBytes() - (filesState.certificate[0] ? filesState.certificate[0].size : 0) + processed.size;
      if (processed.size > MAX_FILE_BYTES) {
        showError(`"${file.name}" का आकार ${CFG.MAX_FILE_SIZE_MB || 5} MB से अधिक है।`);
        return;
      }
      if (newTotal > MAX_TOTAL_BYTES) {
        showError(`कुल संलग्न फ़ाइलों का आकार ${CFG.MAX_TOTAL_UPLOAD_MB || 15} MB से अधिक नहीं हो सकता।`);
        return;
      }
      filesState.certificate = [processed];
      renderFileList("certificate");
      persistFiles();
      return;
    }

    const maxCount = category === "photos" ? MAX_PHOTOS : MAX_DOCS;
    for (const file of files) {
      if (filesState[category].length >= maxCount) {
        showError(`इस श्रेणी में अधिकतम ${maxCount} फ़ाइलें ही जोड़ी जा सकती हैं।`);
        break;
      }
      if (category === "photos" && !file.type.startsWith("image/")) {
        showError(`"${file.name}" एक Image फ़ाइल नहीं है।`);
        continue;
      }
      const processed =
        COMPRESS_IMAGES && file.type.startsWith("image/") && (category === "photos" || file.size > 400 * 1024)
          ? await compressImageFile(file)
          : await toEncodedObject(file);
      if (processed.size > MAX_FILE_BYTES) {
        showError(`"${file.name}" का आकार ${CFG.MAX_FILE_SIZE_MB || 5} MB से अधिक है।`);
        continue;
      }
      if (getTotalUploadBytes() + processed.size > MAX_TOTAL_BYTES) {
        showError(`कुल संलग्न फ़ाइलों का आकार ${CFG.MAX_TOTAL_UPLOAD_MB || 15} MB से अधिक नहीं हो सकता।`);
        break;
      }
      filesState[category].push(processed);
    }
    renderFileList(category);
    persistFiles();
  }

  function renderFileList(category) {
    const containerId = category === "photos" ? "photosList" : category === "certificate" ? "certificateList" : "documentsList";
    const list = $(containerId);
    list.innerHTML = "";
    filesState[category].forEach((f, idx) => {
      const item = document.createElement("div");
      item.className = "file-item";
      const thumb = f.previewUrl ? `<img src="${f.previewUrl}" class="file-thumb" alt="" />` : `<span class="file-icon">📄</span>`;
      item.innerHTML = `
        <div class="file-item-info">
          ${thumb}
          <div class="file-text">
            <div class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
            <div class="file-meta">${formatBytes(f.size)}</div>
          </div>
        </div>
        <button type="button" class="icon-btn" title="हटाएं" aria-label="फ़ाइल हटाएं">&times;</button>
      `;
      item.querySelector("button").addEventListener("click", () => {
        filesState[category].splice(idx, 1);
        renderFileList(category);
        persistFiles();
      });
      list.appendChild(item);
    });
    updateTotalUploadInfo();
  }

  function updateTotalUploadInfo() {
    const usedMB = (getTotalUploadBytes() / (1024 * 1024)).toFixed(2);
    $("totalUploadInfo").textContent = `कुल संलग्न फ़ाइल आकार: ${usedMB} MB / ${CFG.MAX_TOTAL_UPLOAD_MB || 15} MB`;
  }

  function bindUploadZones() {
    [
      { id: "photosInput", category: "photos" },
      { id: "certificateInput", category: "certificate" },
      { id: "documentsInput", category: "documents" }
    ].forEach(({ id, category }) => {
      $(id).addEventListener("change", async (e) => {
        await processIncomingFiles(category, e.target.files);
        e.target.value = "";
      });
    });
    document.querySelectorAll("[data-dropzone]").forEach((zone) => {
      const category = zone.getAttribute("data-dropzone");
      zone.addEventListener("dragover", (e) => {
        e.preventDefault();
        zone.classList.add("dragover");
      });
      zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
      zone.addEventListener("drop", async (e) => {
        e.preventDefault();
        zone.classList.remove("dragover");
        await processIncomingFiles(category, e.dataTransfer.files);
      });
    });
  }

  const FileStore = {
    dbPromise: null,
    db() {
      if (this.dbPromise) return this.dbPromise;
      this.dbPromise = new Promise((resolve) => {
        try {
          if (!window.indexedDB) return resolve(null);
          const req = indexedDB.open(FILES_DB_NAME, 1);
          req.onupgradeneeded = () => req.result.createObjectStore("files");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
      return this.dbPromise;
    },
    async run(mode, fn) {
      const db = await this.db();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction("files", mode);
          const store = tx.objectStore("files");
          const req = fn(store);
          tx.oncomplete = () => resolve(req ? req.result : null);
          tx.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    },
    save(state) {
      return this.run("readwrite", (s) => s.put(state, "state"));
    },
    load() {
      return this.run("readonly", (s) => s.get("state"));
    },
    clear() {
      return this.run("readwrite", (s) => s.delete("state"));
    }
  };

  function persistFiles() {
    const strip = (arr) => arr.map(({ name, mimeType, size, dataBase64 }) => ({ name, mimeType, size, dataBase64 }));
    FileStore.save({
      photos: strip(filesState.photos),
      certificate: strip(filesState.certificate),
      documents: strip(filesState.documents),
      savedAt: Date.now()
    });
  }

  async function restoreFiles() {
    const saved = await FileStore.load();
    if (!saved) return 0;
    let count = 0;
    ["photos", "certificate", "documents"].forEach((cat) => {
      filesState[cat] = (saved[cat] || []).map((f) => ({
        ...f,
        previewUrl: f.mimeType && f.mimeType.startsWith("image/") ? `data:${f.mimeType};base64,${f.dataBase64}` : null
      }));
      count += filesState[cat].length;
      renderFileList(cat);
    });
    return count;
  }

  /* ==================== DRAFT (auto-save / restore) ==================== */
  function hasMeaningfulData() {
    const d = collectFormData(false);
    return Boolean(
      d.participated ||
        d.participantName ||
        d.participantEmail ||
        d.objectives ||
        d.experience ||
        d.keySkills.length ||
        d.practicalApplication.length ||
        d.actionPlan.length ||
        d.expectedOutcomes.length ||
        filesState.photos.length ||
        filesState.certificate.length ||
        filesState.documents.length
    );
  }

  function scheduleDraftSave() {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(saveDraftNow, 400);
  }

  function saveDraftNow() {
    clearTimeout(draftSaveTimer);
    if (submitted || restoring) return;
    try {
      if (!hasMeaningfulData()) return;
      const wingEl = document.querySelector('input[name="departmentWing"]:checked');
      const draft = {
        v: 4,
        savedAt: Date.now(),
        step: currentStep,
        clientKey,
        trainingName: TRAINING.trainingName || "",
        participated: getParticipated(),
        participantName: $("participantName").value,
        participantEmail: $("participantEmail").value,
        participantMobile: $("participantMobile").value,
        designation: $("designation").value,
        designationOther: $("designationOther").value,
        departmentWing: wingEl ? wingEl.value : "",
        department: $("department").value,
        objectives: $("objectives").value,
        keySkills: getRawListValues("keySkillsList"),
        practicalApplication: getRawListValues("practicalList"),
        actionPlan: getActionPlanValues(false),
        beneficiaryTags: getSelectedBeneficiaryChips(),
        beneficiaryOther: $("beneficiaryOtherText").value,
        beneficiaries: $("beneficiaries").value,
        expectedOutcomes: getRawListValues("outcomesList"),
        experience: $("experience").value,
        submissionDate: $("submissionDate").value,
        signatureName: $("signatureName").value,
        declarationAccepted: $("declarationCheck").checked
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch (_) {
      // storage full or blocked — ignore
    }
  }

  function readDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      // A draft for a different training is not restored
      if (d && d.trainingName && TRAINING.trainingName && d.trainingName !== TRAINING.trainingName) return null;
      return d;
    } catch (_) {
      return null;
    }
  }

  function applyDraft(d) {
    const setRadio = (name, value) => {
      document.querySelectorAll(`input[name="${name}"]`).forEach((r) => (r.checked = r.value === value));
    };
    setRadio("participated", d.participated || "");
    $("participantName").value = d.participantName || "";
    $("participantEmail").value = d.participantEmail || "";
    $("participantMobile").value = d.participantMobile || "";
    $("designation").value = d.designation || "";
    $("designationOther").value = d.designationOther || "";
    setRadio("departmentWing", d.departmentWing || "");
    $("department").value = d.department || "";
    $("objectives").value = d.objectives || "";
    $("beneficiaries").value = d.beneficiaries || "";
    $("beneficiaryOtherText").value = d.beneficiaryOther || "";
    const tags = Array.isArray(d.beneficiaryTags) ? d.beneficiaryTags : [];
    $("beneficiaryChips").querySelectorAll("input").forEach((cb) => (cb.checked = tags.indexOf(cb.value) !== -1));
    $("experience").value = d.experience || "";
    $("submissionDate").value = d.submissionDate || getTodayISO();
    $("signatureName").value = d.signatureName || "";
    $("declarationCheck").checked = Boolean(d.declarationAccepted);
    populateDefaultLists(d);
    syncDesignationOther();
    syncBeneficiaryOther();
    syncParticipation();
  }

  function formatSavedAt(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  async function clearDraftStorage() {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch (_) {}
    await FileStore.clear();
  }

  function resetAll() {
    clearTimeout(draftSaveTimer);
    restoring = true;
    clearDraftStorage();
    $("trainingReportForm").reset();
    initTrainingInfo();
    $("submissionDate").value = getTodayISO();
    populateDefaultLists(null);
    syncDesignationOther();
    syncBeneficiaryOther();
    filesState.photos = [];
    filesState.certificate = [];
    filesState.documents = [];
    ["photos", "certificate", "documents"].forEach(renderFileList);
    clearErrors();
    $("draftBanner").classList.add("hidden");
    submitted = false;
    lastSubmissionResult = null;
    editingFromPreview = false;
    clientKey = makeClientKey();
    aiState.key = "";
    aiState.result = null;
    showStep(0, { scroll: false });
    history.replaceState({ trStep: 0 }, "");
    restoring = false;
    syncParticipation();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function onFormChanged() {
    if (restoring) return;
    scheduleDraftSave();
    updateMeters();
  }

  /* ==================== PRINT VIEW ==================== */
  function buildPrintView(data, submissionMeta) {
    const typeOptions = ["आवासीय (Residential)", "गैर-आवासीय (Non-Residential)", "ऑनलाइन (Online)"];
    const typeText = typeOptions
      .map((o) => `${data.trainingType === o ? "☑" : "☐"} ${o.split(" (")[0]}`)
      .join(" &nbsp;&nbsp; ");
    const renderList = (items) =>
      items.length ? `<ol class="pv-list">${items.map((v) => `<li>${escapeHtml(v)}</li>`).join("")}</ol>` : "<p>—</p>";
    const actionRows = data.actionPlan.length
      ? data.actionPlan
          .map(
            (r, i) => `<tr><td style="text-align:center;">${i + 1}</td><td>${escapeHtml(r.activity)}</td><td>${escapeHtml(r.strategy)}</td><td>${escapeHtml(r.timeline)}</td><td>${escapeHtml(r.output)}</td></tr>`
          )
          .join("")
      : `<tr><td colspan="5" style="text-align:center;">—</td></tr>`;
    const attachmentSummary = [
      `1. फोटोग्राफ (Photographs): ${filesState.photos.length} फ़ाइल(ें)`,
      `2. प्रशिक्षण प्रमाण-पत्र: ${filesState.certificate.length ? escapeHtml(filesState.certificate[0].name) : "संलग्न नहीं"}`,
      `3. प्रस्तुति / अध्ययन सामग्री / अन्य दस्तावेज: ${filesState.documents.length ? filesState.documents.map((d) => escapeHtml(d.name)).join(", ") : "संलग्न नहीं"}`
    ];
    const refLine = submissionMeta && submissionMeta.submissionId ? `<div class="pv-ref">Submission ID: ${escapeHtml(submissionMeta.submissionId)}</div>` : "";

    $("printView").innerHTML = `
      ${refLine}
      <div class="pv-header">
        <div class="pv-header-text">
          <h1>${escapeHtml(CFG.REPORT_TITLE_HI || "प्रशिक्षण रिपोर्ट")} (${escapeHtml(CFG.REPORT_TITLE_EN || "TRAINING REPORT")})</h1>
          <p>${escapeHtml(CFG.REPORT_SUBTITLE || "")}</p>
        </div>
        <img src="assets/samagra-shiksha-logo.jpg" alt="समग्र शिक्षा" class="pv-header-logo" />
      </div>
      <div class="pv-heading">प्रशिक्षण संबंधी सामान्य विवरण (General Information)</div>
      <table class="pv-table">
        <tr><th style="width:42%;">1. प्रशिक्षण का नाम</th><td>${escapeHtml(data.trainingName)}</td></tr>
        <tr><th>2. प्रशिक्षण आयोजित करने वाला संस्थान</th><td>${escapeHtml(data.organizingInstitute)}</td></tr>
        <tr><th>3. प्रशिक्षण का स्थान</th><td>${escapeHtml(data.trainingLocation)}</td></tr>
        <tr><th>4. प्रशिक्षण की अवधि</th><td>दिनांक ${formatDisplayDate(data.startDate)} से ${formatDisplayDate(data.endDate)} तक</td></tr>
        <tr><th>5. प्रतिभागी का नाम</th><td>${escapeHtml(data.participantName)}</td></tr>
        <tr><th>ईमेल आईडी / मोबाइल</th><td>${escapeHtml(data.participantEmail)} / ${escapeHtml(data.participantMobile)}</td></tr>
        <tr><th>6. पदनाम</th><td>${escapeHtml(data.designation)}</td></tr>
        <tr><th>7. विभाग/कार्यालय</th><td>${data.departmentWing ? `<strong>${escapeHtml(data.departmentWing)}</strong> — ` : ""}${escapeHtml(data.department)}</td></tr>
        <tr><th>8. प्रशिक्षण का प्रकार</th><td>${typeText}</td></tr>
      </table>
      <div class="pv-section"><div class="pv-heading">1. प्रशिक्षण का उद्देश्य (Objectives of the Training)</div><div class="pv-box">${escapeHtml(data.objectives)}</div></div>
      <div class="pv-section"><div class="pv-heading">2. प्रशिक्षण से अर्जित प्रमुख कौशल (Key skills)</div>${renderList(data.keySkills)}</div>
      <div class="pv-section"><div class="pv-heading">3. कार्यक्षेत्र में प्रशिक्षण का व्यावहारिक उपयोग (Practical Application)</div>${renderList(data.practicalApplication)}</div>
      <div class="pv-section">
        <div class="pv-heading">4. कार्ययोजना एवं रणनीति (Action Plan and Strategy)</div>
        <table class="pv-table">
          <thead><tr><th style="width:7%;">क्र. सं.</th><th style="width:24%;">प्रस्तावित गतिविधि</th><th style="width:28%;">कार्यान्वयन की रणनीति</th><th style="width:16%;">समय-सीमा</th><th style="width:25%;">अपेक्षित आउटपुट</th></tr></thead>
          <tbody>${actionRows}</tbody>
        </table>
      </div>
      <div class="pv-section"><div class="pv-heading">5. संभावित लाभार्थी (Target Beneficiaries)</div><div class="pv-box">${escapeHtml(data.beneficiaries)}</div></div>
      <div class="pv-section"><div class="pv-heading">6. अपेक्षित परिणाम एवं प्रभाव (Expected Outcomes and Impact)</div>${renderList(data.expectedOutcomes)}</div>
      <div class="pv-section"><div class="pv-heading">7. प्रशिक्षण के अनुभव एवं सुझाव (Training Experience and Suggestions)</div><div class="pv-box">${escapeHtml(data.experience)}</div></div>
      <div class="pv-section"><div class="pv-heading">8. संलग्नक एवं फोटोग्राफ (Supporting Documents and Photographs)</div><ul class="pv-list">${attachmentSummary.map((l) => `<li>${l}</li>`).join("")}</ul></div>
      <div class="pv-sign">
        <div><strong>रिपोर्ट प्रस्तुत करने की तिथि:</strong> ${formatDisplayDate(data.submissionDate)}</div>
        <div style="text-align:right;">
          <div style="font-weight:700;font-size:11pt;">${escapeHtml(data.signatureName)}</div>
          <div style="font-size:9pt;color:#444;border-top:1px solid #222;padding-top:3px;margin-top:3px;">प्रतिभागी के हस्ताक्षर (डिजिटल घोषणा)</div>
        </div>
      </div>
      <div class="pv-footer">प्रशिक्षण प्रतिवेदन | Training Report</div>
    `;
  }

  function printCurrentReport() {
    buildPrintView(collectFormData(false), lastSubmissionResult);
    window.print();
  }

  /* ==================== PREVIEW + AI REVIEW ==================== */
  function renderPreviewScreen(data) {
    const renderList = (items) =>
      items.length ? `<ol class="pv-inline-list">${items.map((v) => `<li>${escapeHtml(v)}</li>`).join("")}</ol>` : "<p>—</p>";
    const actionRows = data.actionPlan
      .map(
        (r, i) => `<tr><td class="c">${i + 1}</td><td>${escapeHtml(r.activity)}</td><td>${escapeHtml(r.strategy)}</td><td>${escapeHtml(r.timeline)}</td><td>${escapeHtml(r.output)}</td></tr>`
      )
      .join("");
    const attachLines = [
      `<strong>फोटोग्राफ:</strong> ${filesState.photos.length ? filesState.photos.length + " फ़ाइल(ें)" : "संलग्न नहीं"}`,
      `<strong>प्रमाण-पत्र:</strong> ${filesState.certificate.length ? escapeHtml(filesState.certificate[0].name) : "संलग्न नहीं"}`,
      `<strong>अन्य दस्तावेज:</strong> ${filesState.documents.length ? filesState.documents.map((f) => escapeHtml(f.name)).join(", ") : "संलग्न नहीं"}`
    ];
    const head = (title, step) => `<div class="pv-inline-heading"><span>${title}</span><button type="button" class="pv-edit-link" data-jump="${step}">✎ बदलें</button></div>`;

    $("previewBody").innerHTML = `
      ${head("प्रशिक्षण एवं प्रतिभागी विवरण", 1)}
      <table class="pv-inline-table kv">
        <tr><th>प्रशिक्षण का नाम</th><td>${escapeHtml(data.trainingName)}</td></tr>
        <tr><th>आयोजक संस्थान / स्थान</th><td>${escapeHtml(data.organizingInstitute)} — ${escapeHtml(data.trainingLocation)}</td></tr>
        <tr><th>अवधि / प्रकार</th><td>${formatDisplayDate(data.startDate)} से ${formatDisplayDate(data.endDate)} तक · ${escapeHtml(data.trainingType)}</td></tr>
        <tr><th>प्रतिभाग की पुष्टि</th><td>${escapeHtml(data.participated)}</td></tr>
        <tr><th>प्रतिभागी का नाम</th><td>${escapeHtml(data.participantName)}</td></tr>
        <tr><th>ईमेल / मोबाइल</th><td>${escapeHtml(data.participantEmail)} · ${escapeHtml(data.participantMobile)}</td></tr>
        <tr><th>पदनाम</th><td>${escapeHtml(data.designation)}</td></tr>
        <tr><th>संवर्ग / जनपद</th><td>${escapeHtml(data.departmentWing)} — ${escapeHtml(data.department)}</td></tr>
      </table>
      ${head("1. प्रशिक्षण का उद्देश्य", 2)}
      <div class="pv-inline-box">${escapeHtml(data.objectives)}</div>
      ${head("2. अर्जित प्रमुख कौशल", 3)}
      ${renderList(data.keySkills)}
      ${head("3. व्यावहारिक उपयोग", 4)}
      ${renderList(data.practicalApplication)}
      ${head("4. कार्ययोजना एवं रणनीति", 5)}
      <div class="table-wrap">
        <table class="pv-inline-table ap">
          <thead><tr><th class="c">क्र.</th><th>प्रस्तावित गतिविधि</th><th>कार्यान्वयन की रणनीति</th><th>समय-सीमा</th><th>अपेक्षित आउटपुट</th></tr></thead>
          <tbody>${actionRows}</tbody>
        </table>
      </div>
      ${head("5. संभावित लाभार्थी", 6)}
      <div class="pv-inline-box">${escapeHtml(data.beneficiaries)}</div>
      ${head("6. अपेक्षित परिणाम एवं प्रभाव", 7)}
      ${renderList(data.expectedOutcomes)}
      ${head("7. अनुभव एवं सुझाव", 8)}
      <div class="pv-inline-box">${escapeHtml(data.experience)}</div>
      ${head("8. संलग्नक एवं फोटोग्राफ", 9)}
      <ul class="pv-inline-list">${attachLines.map((l) => `<li>${l}</li>`).join("")}</ul>
      ${head("घोषणा एवं प्रस्तुति", 10)}
      <div class="pv-inline-box"><strong>प्रस्तुति तिथि:</strong> ${formatDisplayDate(data.submissionDate)} &nbsp;|&nbsp; <strong>डिजिटल हस्ताक्षर:</strong> ${escapeHtml(data.signatureName)}</div>
    `;
  }

  function buildReviewFields(data) {
    return {
      trainingName: data.trainingName,
      organizingInstitute: data.organizingInstitute,
      trainingLocation: data.trainingLocation,
      startDate: data.startDate,
      endDate: data.endDate,
      designation: data.designation,
      objectives: data.objectives,
      keySkills: data.keySkills,
      practicalApplication: data.practicalApplication,
      actionPlan: data.actionPlan.map((r) => ({
        activity: r.activity,
        strategy: r.strategy,
        timelineFrom: r.timelineFrom,
        timelineTo: r.timelineTo,
        timeline: r.timeline,
        output: r.output
      })),
      beneficiaries: data.beneficiaries,
      expectedOutcomes: data.expectedOutcomes,
      experience: data.experience
    };
  }

  function renderQualityPanel(state, ai, totalWords) {
    const panel = $("qualityPanel");
    const ruleLine = `<div class="qp-rule">✓ नियम-आधारित जाँच सफल — कुल ${totalWords} शब्द (न्यूनतम ${MIN_TOTAL_WORDS}), कोई "ok/test" जैसा उत्तर नहीं।</div>`;
    if (state === "loading") {
      panel.className = "quality-panel qp-loading";
      panel.innerHTML = `${ruleLine}<div class="qp-ai"><span class="mini-spinner"></span> AI द्वारा रिपोर्ट की गुणवत्ता जाँची जा रही है... (10–20 सेकंड)</div>`;
      return;
    }
    if (state !== "done" || !ai) {
      panel.className = "quality-panel";
      panel.innerHTML = ruleLine + (state === "unavailable" ? `<div class="qp-note">AI जाँच अभी उपलब्ध नहीं है — आप रिपोर्ट सबमिट कर सकते हैं।</div>` : "");
      return;
    }
    const cls = ai.verdict === "pass" ? "qp-pass" : ai.verdict === "reject" ? "qp-reject" : "qp-improve";
    const title =
      ai.verdict === "pass"
        ? "✓ AI जाँच: रिपोर्ट उपयुक्त है"
        : ai.verdict === "reject"
        ? "✕ AI जाँच: रिपोर्ट में सुधार आवश्यक है — सुधार के बाद ही सबमिट होगी"
        : "! AI जाँच: रिपोर्ट को और बेहतर बनाया जा सकता है";
    const issues = (ai.issues || [])
      .map(
        (it) =>
          `<li class="${it.severity === "reject" ? "sev-reject" : ""}"><span class="qp-sec">${escapeHtml(SECTION_LABEL[it.section] || "")}</span> ${escapeHtml(it.message)} <button type="button" class="pv-edit-link" data-jump="${SECTION_STEP[it.section] || 2}">✎ सुधारें</button></li>`
      )
      .join("");
    panel.className = `quality-panel ${cls}`;
    panel.innerHTML = `
      ${ruleLine}
      <div class="qp-ai">
        <div class="qp-title">${title}${typeof ai.score === "number" ? ` <span class="qp-score">स्कोर ${ai.score}/10</span>` : ""}</div>
        ${ai.summary ? `<div class="qp-summary">${escapeHtml(ai.summary)}</div>` : ""}
        ${issues ? `<ul class="qp-issues">${issues}</ul>` : ""}
        ${ai.verdict === "needs_improvement" ? `<div class="qp-note">आप सुझावों के अनुसार सुधार कर सकते हैं, या ऐसे ही सबमिट कर सकते हैं।</div>` : ""}
      </div>`;
  }

  async function postToBackend(body, timeoutMs) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      // text/plain avoids the CORS preflight that Apps Script cannot answer
      const response = await fetch(CFG.APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
        redirect: "follow",
        signal: ctrl ? ctrl.signal : undefined
      });
      const raw = await response.text();
      try {
        return JSON.parse(raw);
      } catch (_) {
        throw new Error("सर्वर से सही जवाब नहीं मिला। कृपया कुछ देर बाद पुनः प्रयास करें।");
      }
    } catch (err) {
      if (err && err.name === "AbortError") throw new Error("सर्वर से जवाब आने में बहुत समय लगा। इंटरनेट जाँचें और पुनः प्रयास करें।");
      if (err instanceof TypeError) throw new Error("इंटरनेट कनेक्शन उपलब्ध नहीं है। नेटवर्क जाँचकर पुनः प्रयास करें — आपका ड्राफ्ट सुरक्षित है।");
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function runAiReview(data) {
    const totalWords = computeSectionWords(data).total;
    const confirmBtn = $("btnConfirmSubmit");
    if (!isConfigured || !AI_REVIEW_ENABLED) {
      renderQualityPanel("skipped", null, totalWords);
      confirmBtn.disabled = false;
      return;
    }
    const fields = buildReviewFields(data);
    const key = JSON.stringify(fields);
    if (aiState.key === key && aiState.result) {
      renderQualityPanel("done", aiState.result, totalWords);
      confirmBtn.disabled = aiState.result.verdict === "reject";
      return;
    }
    const seq = ++aiState.seq;
    aiState.pending = true;
    confirmBtn.disabled = true;
    renderQualityPanel("loading", null, totalWords);
    let state = "unavailable";
    let ai = null;
    try {
      const res = await postToBackend(Object.assign({ action: "aiReview" }, fields), 60000);
      if (res && res.status === "success" && res.ai && res.ai.available) {
        state = "done";
        ai = res.ai;
      } else if (res && res.status === "success" && res.ai && res.ai.enabled === false) {
        state = "skipped";
      }
    } catch (_) {
      state = "unavailable";
    }
    if (seq !== aiState.seq) return; // a newer review started
    aiState.pending = false;
    if (state === "done") {
      aiState.key = key;
      aiState.result = ai;
    }
    renderQualityPanel(state, ai, totalWords);
    confirmBtn.disabled = state === "done" && ai.verdict === "reject";
  }

  function handleShowPreview(opts = {}) {
    const res = validateAll();
    if (!res.ok) {
      showStep(res.step, { push: opts.push !== false });
      applyErrors(res.errs);
      return;
    }
    const data = collectFormData(false);
    renderPreviewScreen(data);
    buildPrintView(data, null);
    editingFromPreview = false;
    $("trainingReportForm").classList.add("hidden");
    $("successCard").classList.add("hidden");
    $("previewScreen").classList.remove("hidden");
    hideError();
    if (opts.push !== false) history.pushState({ trView: "preview" }, "");
    window.scrollTo({ top: 0, behavior: "smooth" });
    runAiReview(data);
  }

  function handleEditFromPreview() {
    editingFromPreview = true;
    showStep(1, { push: true });
  }

  /* ==================== SUBMIT ==================== */
  async function handleConfirmSubmit() {
    const res = validateAll();
    if (!res.ok) {
      showStep(res.step, { push: true });
      applyErrors(res.errs);
      return;
    }
    if (!isConfigured) {
      showError("config.js में Google Apps Script Web App URL सेट नहीं है। कृपया README.md के अनुसार APPS_SCRIPT_URL अपडेट करें।");
      return;
    }
    saveDraftNow();
    const payload = collectFormData(true);
    const confirmBtn = $("btnConfirmSubmit");
    const editBtn = $("btnEditFromPreview");
    confirmBtn.disabled = true;
    editBtn.disabled = true;
    const totalFiles = payload.files.photos.length + payload.files.certificate.length + payload.files.documents.length;
    setLoading(
      true,
      "रिपोर्ट सबमिट हो रही है...",
      totalFiles > 0
        ? `${totalFiles} संलग्न फ़ाइलें अपलोड हो रही हैं और PDF रिपोर्ट बन रही है। कृपया यह पेज बंद न करें।`
        : "डेटा सेव हो रहा है और PDF रिपोर्ट तैयार हो रही है। कृपया यह पेज बंद न करें।"
    );

    try {
      const result = await postToBackend(payload, 330000);
      if (result && result.status === "quality_rejected") {
        aiState.key = JSON.stringify(buildReviewFields(payload));
        aiState.result = result.ai || null;
        renderQualityPanel(result.ai ? "done" : "unavailable", result.ai, payload.totalWords);
        showError(result.message || "AI जाँच में रिपोर्ट में सुधार आवश्यक पाया गया। ऊपर दिए गए सुझाव देखें।");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      if (!result || result.status !== "success") {
        throw new Error((result && result.message) || "सबमिट करने में अज्ञात त्रुटि हुई।");
      }
      lastSubmissionResult = result;
      submitted = true;
      await clearDraftStorage();
      buildPrintView(payload, result);
      renderSuccessScreen(payload, result);
      history.pushState({ trView: "success" }, "");
    } catch (err) {
      showError("सबमिट विफल रहा: " + (err.message || err) + " आपका ड्राफ्ट सुरक्षित है — पुनः 'सबमिट' दबाएँ।");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setLoading(false);
      editBtn.disabled = false;
      if (!submitted) confirmBtn.disabled = Boolean(aiState.result && aiState.result.verdict === "reject");
    }
  }

  function renderSuccessScreen(data, result) {
    $("trainingReportForm").classList.add("hidden");
    $("previewScreen").classList.add("hidden");
    hideError();
    $("draftBanner").classList.add("hidden");
    $("resultRefId").textContent = `Submission ID: ${result.submissionId || "Recorded"}`;
    $("successText").textContent = result.emailSent
      ? `आपकी रिपोर्ट दर्ज कर ली गई है। आधिकारिक PDF प्रति ${data.participantEmail} पर ईमेल कर दी गई है।`
      : "आपकी प्रशिक्षण रिपोर्ट दर्ज कर ली गई है एवं PDF रिपोर्ट तैयार हो गई है।";
    $("resultSummary").innerHTML = `
      <div><strong>प्रतिभागी का नाम</strong><span>${escapeHtml(data.participantName)}</span></div>
      <div><strong>पदनाम</strong><span>${escapeHtml(data.designation)}</span></div>
      <div><strong>संवर्ग / जनपद</strong><span>${escapeHtml(data.departmentWing)} — ${escapeHtml(data.department)}</span></div>
      <div><strong>प्रशिक्षण</strong><span>${escapeHtml(data.trainingName)}</span></div>
      <div><strong>प्रस्तुति तिथि</strong><span>${formatDisplayDate(data.submissionDate)}</span></div>
    `;
    const pdfLink = result.pdfDownloadUrl || result.pdfUrl;
    $("resultLinks").innerHTML = pdfLink
      ? `<a class="btn btn-primary" href="${escapeHtml(pdfLink)}" target="_blank" rel="noopener">📄 PDF रिपोर्ट डाउनलोड करें</a>`
      : "";
    $("successCard").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ==================== INIT ==================== */
  async function init() {
    restoring = true;
    initTrainingInfo();
    bindUploadZones();
    bindBeneficiaryChips();

    const draft = readDraft();
    if (draft) {
      applyDraft(draft);
      clientKey = draft.clientKey || makeClientKey();
    } else {
      $("submissionDate").value = getTodayISO();
      populateDefaultLists(null);
      clientKey = makeClientKey();
    }
    const fileCount = await restoreFiles();

    let startStep = 0;
    if (draft && typeof draft.step === "number") {
      startStep = draft.participated === YES ? Math.max(0, Math.min(10, draft.step)) : 0;
    }
    if (draft || fileCount) {
      $("draftBannerText").textContent = `आपका पिछला ड्राफ्ट${draft && draft.savedAt ? ` (${formatSavedAt(draft.savedAt)})` : ""} वापस लाया गया है${fileCount ? ` — ${fileCount} संलग्न फ़ाइल(ें) सहित` : ""}। जहाँ छोड़ा था वहीं से आगे भरें।`;
      $("draftBanner").classList.remove("hidden");
    }

    // Build browser history so the Back button walks back through the steps
    const isReload = history.state && typeof history.state.trStep === "number";
    if (isReload) {
      history.replaceState({ trStep: startStep }, "");
    } else {
      history.replaceState({ trStep: 0 }, "");
      for (let s = 1; s <= startStep; s++) history.pushState({ trStep: s }, "");
    }
    showStep(startStep, { scroll: false });
    syncParticipation();
    restoring = false;

    // Change tracking
    const form = $("trainingReportForm");
    form.addEventListener("input", onFormChanged);
    form.addEventListener("change", (e) => {
      if (e.target && e.target.name === "participated") {
        syncParticipation();
        clearErrors();
      }
      if (e.target && e.target.id === "designation") {
        syncDesignationOther();
        if (e.target.value === OTHER_DESIGNATION) $("designationOther").focus();
      }
      onFormChanged();
    });
    form.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.tagName === "INPUT") e.preventDefault();
    });
    form.addEventListener("submit", (e) => e.preventDefault());

    $("participantName").addEventListener("blur", () => {
      const n = $("participantName").value.trim();
      if (n && !$("signatureName").value.trim()) $("signatureName").placeholder = n;
    });

    $("addKeySkill").addEventListener("click", () => createNumberedItem("keySkillsList").focus());
    $("addPractical").addEventListener("click", () => createNumberedItem("practicalList").focus());
    $("addOutcome").addEventListener("click", () => createNumberedItem("outcomesList").focus());
    $("addActionRow").addEventListener("click", () => {
      addActionRow();
      onFormChanged();
    });

    $("btnPrevStep").addEventListener("click", goPrev);
    $("btnNextStep").addEventListener("click", goNext);
    $("btnBackToPreview").addEventListener("click", () => {
      if (!validateStep(currentStep)) return;
      handleShowPreview({ push: true });
    });
    $("btnEditFromPreview").addEventListener("click", handleEditFromPreview);
    $("btnConfirmSubmit").addEventListener("click", handleConfirmSubmit);
    $("btnPrintFromPreview").addEventListener("click", printCurrentReport);
    $("btnPrintSuccess").addEventListener("click", printCurrentReport);
    $("btnSubmitAnother").addEventListener("click", resetAll);

    // Jump links in preview, AI issues and word summaries
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-jump]");
      if (!btn) return;
      const step = parseInt(btn.getAttribute("data-jump"), 10);
      if (!isNaN(step)) jumpToStep(step);
    });

    // "Start fresh" with inline confirmation (no browser dialogs)
    $("btnStartFresh").addEventListener("click", () => {
      $("btnStartFresh").classList.add("hidden");
      $("startFreshConfirm").classList.remove("hidden");
    });
    $("btnStartFreshNo").addEventListener("click", () => {
      $("btnStartFresh").classList.remove("hidden");
      $("startFreshConfirm").classList.add("hidden");
    });
    $("btnStartFreshYes").addEventListener("click", () => {
      $("btnStartFresh").classList.remove("hidden");
      $("startFreshConfirm").classList.add("hidden");
      resetAll();
    });

    window.addEventListener("popstate", onPopState);
    window.addEventListener("pagehide", saveDraftNow);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saveDraftNow();
    });
    window.addEventListener("beforeunload", (e) => {
      if (submitted || !hasMeaningfulData()) return;
      saveDraftNow();
      e.preventDefault();
      e.returnValue = "";
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
