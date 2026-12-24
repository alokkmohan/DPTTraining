/* Admin dashboard - login, list, filter, detail view and CSV export of submitted training reports. */
(function () {
  "use strict";

  const CFG = window.TRAINING_REPORT_CONFIG || {};
  const API = CFG.APPS_SCRIPT_URL || "";
  const SESSION_KEY = "tr_admin_session_v1";

  const $ = (id) => document.getElementById(id);
  const els = {
    error: $("adminError"),
    loginView: $("loginView"),
    loginForm: $("loginForm"),
    user: $("adminUser"),
    pass: $("adminPass"),
    loginError: $("loginError"),
    btnLogin: $("btnLogin"),
    dashView: $("dashView"),
    dashTitle: $("dashTitle"),
    dashUpdated: $("dashUpdated"),
    statGrid: $("statGrid"),
    fSearch: $("fSearch"),
    fWing: $("fWing"),
    fDistrict: $("fDistrict"),
    fDesignation: $("fDesignation"),
    fFrom: $("fFrom"),
    fTo: $("fTo"),
    resultCount: $("resultCount"),
    resultBody: $("resultBody"),
    emptyState: $("emptyState"),
    districtBars: $("districtBars"),
    designationBars: $("designationBars"),
    modal: $("detailModal"),
    detailName: $("detailName"),
    detailSub: $("detailSub"),
    detailBody: $("detailBody"),
    overlay: $("adminOverlay"),
    overlayTitle: $("overlayTitle"),
    overlayText: $("overlayText"),
    masterList: $("masterList"),
    btnMasterNew: $("btnMasterNew")
  };

  let records = [];
  let masterReports = [];
  let filtered = [];
  let lastFocus = null;

  /* ---------- helpers ---------- */

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(u) {
    const s = String(u || "").trim();
    return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : "";
  }

  function driveFileId(u) {
    const m = safeUrl(u).match(/^https:\/\/drive\.google\.com\/(?:file\/d\/([\w-]+)|open\?id=([\w-]+)|uc\?(?:[^#]*&)?id=([\w-]+))/);
    return m ? m[1] || m[2] || m[3] : "";
  }

  // Word button: a Drive link clicked in a signed-in Chrome can open the .docx
  // in Google Docs, so the click fetches the file from the backend and saves it
  // here (downloadDocx). The href is only a fallback.
  function wordLink(u, label, extraAttrs) {
    const href = safeUrl(u);
    if (!href) return "";
    const id = driveFileId(href);
    const fallback = id ? "https://drive.google.com/uc?export=download&id=" + id : href;
    return `<a class="btn btn-outline btn-sm" href="${escapeHtml(fallback)}" rel="noopener"${id ? ` data-docx-id="${escapeHtml(id)}"` : ""}${extraAttrs || ""}>${label}</a>`;
  }

  async function downloadDocx(link) {
    if (link.dataset.busy) return;
    const s = getSession();
    if (!s) return logout("कृपया पुनः लॉगिन करें।");
    const label = link.textContent;
    link.dataset.busy = "1";
    link.textContent = "...";
    showError("");
    try {
      const res = await post({ action: "downloadFile", token: s.token, fileId: link.dataset.docxId }, 60000);
      if (res.status === "auth_error") return logout(res.message);
      if (res.status !== "success" || !res.base64) throw new Error(res.message || "Word फ़ाइल डाउनलोड नहीं हो सकी।");
      const bin = atob(res.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType || "application/octet-stream" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = res.name || "Training_Report.docx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) {
      showError(err.message);
    } finally {
      link.textContent = label;
      delete link.dataset.busy;
    }
  }

  document.addEventListener("click", (e) => {
    const link = e.target.closest && e.target.closest("a[data-docx-id]");
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    downloadDocx(link);
  });

  function showError(msg) {
    if (!msg) {
      els.error.classList.add("hidden");
      els.error.textContent = "";
      return;
    }
    els.error.textContent = msg;
    els.error.classList.remove("hidden");
  }

  function setLoading(on, title, text) {
    els.overlayTitle.textContent = title || "डेटा लोड हो रहा है...";
    els.overlayText.textContent = text || "कृपया प्रतीक्षा करें।";
    els.overlay.classList.toggle("hidden", !on);
  }

  async function post(body, timeoutMs) {
    if (!API || API.indexOf("script.google.com") === -1) {
      throw new Error("config.js में APPS_SCRIPT_URL सेट नहीं है।");
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 90000);
    try {
      const res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch (_) {
        throw new Error("सर्वर से सही उत्तर नहीं मिला। Apps Script का नया version deploy हुआ है या नहीं, जाँचें।");
      }
      // Backend older than 2.0.0 treats every request as a report submission
      if (json && json.status === "error" && /आवश्यक फ़ील्ड खाली है/.test(json.message || "")) {
        throw new Error(
          "Apps Script का नया version अभी deploy नहीं हुआ है। Apps Script में नया Code.gs पेस्ट करके Deploy → Manage deployments → Edit → New version → Deploy करें।"
        );
      }
      return json;
    } catch (err) {
      if (err.name === "AbortError") throw new Error("सर्वर ने समय पर उत्तर नहीं दिया। कृपया पुनः प्रयास करें।");
      if (err instanceof TypeError) throw new Error("सर्वर से कनेक्ट नहीं हो सका। इंटरनेट जाँचें और पुनः प्रयास करें।");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  function getSession() {
    try {
      const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
      if (s && s.token && s.expiresAt > Date.now()) return s;
    } catch (_) {}
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }

  // "dd/MM/yyyy HH:mm:ss" -> Date
  function parseStamp(s) {
    const m = String(s || "").match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (!m) return null;
    return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }

  function isoDay(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function wingKey(w) {
    const s = String(w || "");
    if (s.indexOf("माध्यमिक") !== -1 || /secondary/i.test(s)) return "Secondary";
    if (s.indexOf("बेसिक") !== -1 || /basic/i.test(s)) return "Basic";
    if (s.indexOf("अन्य") !== -1 || /other/i.test(s)) return "Other";
    return "";
  }

  function wingLabel(w) {
    const k = wingKey(w);
    if (k === "Basic") return "बेसिक";
    if (k === "Secondary") return "माध्यमिक";
    if (k === "Other") return String(w || "अन्य").replace(/^अन्य\s*\((.*)\)$/, "अन्य: $1");
    return w || "-";
  }

  // "name: url" lines -> [{name, url}]
  function parseLinks(text) {
    return String(text || "")
      .split(/\n+/)
      .map((line) => {
        const i = line.lastIndexOf(": https://");
        if (i === -1) return null;
        const url = safeUrl(line.slice(i + 2));
        return url ? { name: line.slice(0, i).trim() || "फ़ाइल", url: url } : null;
      })
      .filter(Boolean);
  }

  /* ---------- login / logout ---------- */

  async function handleLogin(e) {
    e.preventDefault();
    els.loginError.textContent = "";
    showError("");
    const username = els.user.value.trim();
    const password = els.pass.value;
    if (!username || !password) {
      els.loginError.textContent = "यूज़रनेम और पासवर्ड दोनों भरें।";
      return;
    }
    els.btnLogin.disabled = true;
    els.btnLogin.textContent = "जाँच हो रही है...";
    try {
      const res = await post({ action: "adminLogin", username: username, password: password });
      if (res.status !== "success" || !res.token) {
        els.loginError.textContent = res.message || "लॉगिन नहीं हो सका।";
        return;
      }
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: res.token, expiresAt: res.expiresAt, username: res.username }));
      els.pass.value = "";
      await openDashboard();
    } catch (err) {
      els.loginError.textContent = err.message;
    } finally {
      els.btnLogin.disabled = false;
      els.btnLogin.textContent = "लॉगिन करें";
    }
  }

  function logout(message) {
    sessionStorage.removeItem(SESSION_KEY);
    records = [];
    filtered = [];
    els.resultBody.innerHTML = "";
    closeModal();
    els.dashView.classList.add("hidden");
    els.loginView.classList.remove("hidden");
    els.loginError.textContent = message || "";
    els.user.focus();
  }

  /* ---------- data ---------- */

  async function openDashboard() {
    els.loginView.classList.add("hidden");
    els.dashView.classList.remove("hidden");
    await loadData();
  }

  async function loadData() {
    const s = getSession();
    if (!s) {
      logout("सत्र समाप्त हो गया है। कृपया पुनः लॉगिन करें।");
      return;
    }
    showError("");
    setLoading(true);
    try {
      const res = await post({ action: "adminList", token: s.token });
      if (res.status === "auth_error") {
        logout(res.message);
        return;
      }
      if (res.status !== "success") throw new Error(res.message || "डेटा लोड नहीं हो सका।");
      records = Array.isArray(res.records) ? res.records : [];
      records.forEach((r) => {
        r._date = parseStamp(r.timestamp);
        r._wing = wingKey(r.wing);
        r._search = [r.participantName, r.email, r.mobile, r.id, r.district, r.designation].join(" ").toLowerCase();
      });
      els.dashUpdated.textContent = "अंतिम अपडेट: " + (res.generatedAt || new Date().toLocaleString("en-IN")) + " · लॉगिन: " + (s.username || "");
      masterReports = Array.isArray(res.masterReports) ? res.masterReports : [];
      fillFilterOptions();
      renderStats();
      renderMasterPanel();
      applyFilters();
    } catch (err) {
      showError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function fillSelect(sel, values, allLabel) {
    const current = sel.value;
    sel.innerHTML = `<option value="">${escapeHtml(allLabel)}</option>` + values.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    if (values.indexOf(current) !== -1) sel.value = current;
  }

  function uniqueSorted(key) {
    return Array.from(new Set(records.map((r) => r[key]).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  }

  function fillFilterOptions() {
    fillSelect(els.fDistrict, uniqueSorted("district"), "सभी जनपद");
    fillSelect(els.fDesignation, uniqueSorted("designation"), "सभी पदनाम");
  }

  /* ---------- stats & charts ---------- */

  function renderStats() {
    const today = isoDay(new Date());
    const count = (fn) => records.filter(fn).length;
    const districts = new Set(records.map((r) => r.district).filter(Boolean)).size;
    const cards = [
      { label: "कुल रिपोर्ट", value: records.length },
      { label: "बेसिक शिक्षा", value: count((r) => r._wing === "Basic") },
      { label: "माध्यमिक शिक्षा", value: count((r) => r._wing === "Secondary") },
      { label: "आज प्राप्त", value: count((r) => r._date && isoDay(r._date) === today) },
      { label: "जनपद (कवर)", value: districts + " / 75" }
    ];
    els.statGrid.innerHTML = cards
      .map((c) => `<div class="stat-card ${c.cls || ""}"><div class="stat-value">${escapeHtml(c.value)}</div><div class="stat-label">${escapeHtml(c.label)}</div></div>`)
      .join("");
  }

  function renderBars(container, rows, filterSel) {
    const counts = {};
    rows.forEach((r) => {
      const k = r || "-";
      counts[k] = (counts[k] || 0) + 1;
    });
    const list = Object.keys(counts)
      .map((k) => ({ k: k, n: counts[k] }))
      .sort((a, b) => b.n - a.n || a.k.localeCompare(b.k));
    if (!list.length) {
      container.innerHTML = `<div class="empty-state">अभी कोई डेटा नहीं।</div>`;
      return;
    }
    const max = list[0].n;
    container.innerHTML = list
      .map(
        (it) =>
          `<div class="bar-row" data-value="${escapeHtml(it.k)}" title="${escapeHtml(it.k)}"><span class="bar-label">${escapeHtml(it.k)}</span><span class="bar-track"><span class="bar-fill" style="display:block;width:${Math.max(4, Math.round((it.n / max) * 100))}%"></span></span><span class="bar-value">${it.n}</span></div>`
      )
      .join("");
    container.querySelectorAll(".bar-row").forEach((row) => {
      row.addEventListener("click", () => {
        const v = row.getAttribute("data-value");
        filterSel.value = filterSel.value === v ? "" : v;
        applyFilters();
      });
    });
  }

  /* ---------- filtering & table ---------- */

  function applyFilters() {
    const q = els.fSearch.value.trim().toLowerCase();
    const wing = els.fWing.value;
    const district = els.fDistrict.value;
    const desig = els.fDesignation.value;
    const from = els.fFrom.value;
    const to = els.fTo.value;

    filtered = records.filter((r) => {
      if (q && r._search.indexOf(q) === -1) return false;
      if (wing && r._wing !== wing) return false;
      if (district && r.district !== district) return false;
      if (desig && r.designation !== desig) return false;
      if (from || to) {
        if (!r._date) return false;
        const d = isoDay(r._date);
        if (from && d < from) return false;
        if (to && d > to) return false;
      }
      return true;
    });

    els.resultCount.textContent = filtered.length === records.length ? `कुल ${records.length} रिपोर्ट` : `${filtered.length} रिपोर्ट मिलीं (कुल ${records.length} में से)`;
    els.emptyState.classList.toggle("hidden", filtered.length > 0);

    els.resultBody.innerHTML = filtered
      .map((r, i) => {
        const pdf = safeUrl(r.pdfUrl);
        const docx = wordLink(r.docxUrl, "Word", ' data-stop="1"');
        return `<tr data-idx="${i}" tabindex="0">
          <td data-label="#">${i + 1}</td>
          <td class="name-cell"><strong>${escapeHtml(r.participantName || "-")}</strong><span class="muted">${escapeHtml(r.designation || "")}</span></td>
          <td data-label="जनपद">${escapeHtml(r.district || "-")}</td>
          <td data-label="संवर्ग">${escapeHtml(wingLabel(r.wing))}</td>
          <td data-label="सबमिट">${escapeHtml(r.timestamp || "-")}</td>
          <td data-label="रिपोर्ट"><div class="file-cell">${pdf ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(pdf)}" target="_blank" rel="noopener" data-stop="1">PDF</a>` : ""}${
            docx
          }${pdf || docx ? "" : "-"}</div></td>
        </tr>`;
      })
      .join("");

    renderBars(els.districtBars, filtered.map((r) => r.district), els.fDistrict);
    renderBars(els.designationBars, filtered.map((r) => r.designation), els.fDesignation);
  }

  function clearFilters() {
    [els.fSearch, els.fWing, els.fDistrict, els.fDesignation, els.fFrom, els.fTo].forEach((el) => (el.value = ""));
    applyFilters();
  }

  /* ---------- detail modal ---------- */

  function listHtml(items, fallbackText) {
    const arr = Array.isArray(items) ? items.filter((v) => String(v || "").trim()) : null;
    if (arr && arr.length) return `<ol class="pv-inline-list">${arr.map((v) => `<li>${escapeHtml(v)}</li>`).join("")}</ol>`;
    return `<div class="pv-inline-box">${escapeHtml(fallbackText || "-")}</div>`;
  }

  function boxHtml(text) {
    return `<div class="pv-inline-box">${escapeHtml(text || "-")}</div>`;
  }

  function actionPlanHtml(rows, fallbackText) {
    if (!Array.isArray(rows) || !rows.length) return boxHtml(fallbackText);
    return `<div class="table-wrap"><table class="pv-inline-table ap">
      <thead><tr><th class="c">क्र.</th><th>प्रस्तावित गतिविधि</th><th>कार्यान्वयन की रणनीति</th><th>समय-सीमा</th><th>अपेक्षित आउटपुट</th></tr></thead>
      <tbody>${rows
        .map(
          (r, i) =>
            `<tr><td class="c">${i + 1}</td><td>${escapeHtml(r.activity)}</td><td>${escapeHtml(r.strategy)}</td><td>${escapeHtml(r.timeline)}</td><td>${escapeHtml(r.output)}</td></tr>`
        )
        .join("")}</tbody></table></div>`;
  }

  function linksHtml(label, text) {
    const links = parseLinks(text);
    if (!links.length) return `<div><small>${escapeHtml(label)}</small>संलग्न नहीं</div>`;
    return `<div><small>${escapeHtml(label)} (${links.length})</small>${links
      .map((l) => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener">${escapeHtml(l.name)}</a>`)
      .join("<br/>")}</div>`;
  }

  function openDetail(r) {
    const d = r.data || {};
    const t = r.text || {};
    lastFocus = document.activeElement;
    els.detailName.textContent = r.participantName || "-";
    els.detailSub.textContent = [r.designation, r.district, wingLabel(r.wing)].filter(Boolean).join(" · ");

    const link = (url, label) => {
      const u = safeUrl(url);
      return u ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(u)}" target="_blank" rel="noopener">${label}</a>` : "";
    };

    const info = [
      ["Submission ID", r.id],
      ["सबमिट समय", r.timestamp],
      ["रिपोर्ट तिथि", r.submissionDate],
      ["ईमेल", r.email],
      ["मोबाइल", r.mobile],
      ["प्रशिक्षण", r.trainingName],
      ["अवधि", [r.startDate, r.endDate].filter(Boolean).join(" से ")],
      ["ईमेल स्थिति", r.emailStatus]
    ];

    els.detailBody.innerHTML = `
      <div class="detail-links">
        ${link(r.pdfUrl, "📄 PDF रिपोर्ट")}
        ${wordLink(r.docxUrl, "📝 Word फ़ाइल")}
        ${link(r.folderUrl, "📁 Drive फ़ोल्डर")}
      </div>
      <div class="detail-grid">${info.map((p) => `<div><small>${escapeHtml(p[0])}</small>${escapeHtml(p[1] || "-")}</div>`).join("")}</div>

      <div class="pv-inline-heading">1. प्रशिक्षण का उद्देश्य</div>
      ${boxHtml(d.objectives || t.objectives)}
      <div class="pv-inline-heading">2. अर्जित प्रमुख कौशल</div>
      ${listHtml(d.keySkills, t.keySkills)}
      <div class="pv-inline-heading">3. व्यावहारिक उपयोग</div>
      ${listHtml(d.practicalApplication, t.practicalApplication)}
      <div class="pv-inline-heading">4. कार्ययोजना एवं रणनीति</div>
      ${actionPlanHtml(d.actionPlan, t.actionPlan)}
      <div class="pv-inline-heading">5. संभावित लाभार्थी</div>
      ${boxHtml(d.beneficiaries || t.beneficiaries)}
      <div class="pv-inline-heading">6. अपेक्षित परिणाम एवं प्रभाव</div>
      ${listHtml(d.expectedOutcomes, t.expectedOutcomes)}
      <div class="pv-inline-heading">7. अनुभव एवं सुझाव</div>
      ${boxHtml(d.experience || t.experience)}

      <div class="pv-inline-heading">8. संलग्नक</div>
      <div class="detail-grid">
        ${linksHtml("फोटोग्राफ", r.photos)}
        ${linksHtml("प्रमाण-पत्र", r.certificate)}
        ${linksHtml("अन्य दस्तावेज", r.documents)}
      </div>
      <div class="field-hint">डिजिटल हस्ताक्षर: ${escapeHtml(r.signatureName || "-")}</div>
    `;
    els.modal.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    $("btnCloseModal").focus();
  }

  function closeModal() {
    if (els.modal.classList.contains("hidden")) return;
    els.modal.classList.add("hidden");
    document.body.style.overflow = "";
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  /* ---------- AI master report ---------- */

  function describeFilters() {
    const parts = [];
    const q = els.fSearch.value.trim();
    if (q) parts.push("खोज: " + q);
    if (els.fWing.value) parts.push("संवर्ग: " + ({ Basic: "बेसिक", Secondary: "माध्यमिक", Other: "अन्य" }[els.fWing.value] || els.fWing.value));
    if (els.fDistrict.value) parts.push("जनपद: " + els.fDistrict.value);
    if (els.fDesignation.value) parts.push("पदनाम: " + els.fDesignation.value);
    if (els.fFrom.value || els.fTo.value) parts.push("सबमिट तिथि: " + (els.fFrom.value || "शुरू") + " से " + (els.fTo.value || "आज"));
    return parts.length ? parts.join(" · ") : "सभी रिपोर्ट";
  }

  function fileButtons(m) {
    const pdf = safeUrl(m.pdfUrl);
    return (
      (pdf ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(pdf)}" target="_blank" rel="noopener">📄 PDF</a>` : "") +
      wordLink(m.docxUrl, "📝 Word")
    );
  }

  function renderMasterPanel() {
    if (!masterReports.length) {
      els.masterList.innerHTML = "";
      return;
    }
    els.masterList.innerHTML = masterReports
      .map((m, i) => {
        return `<div class="master-item${i === 0 ? " latest" : ""}">
          <div class="master-meta">
            <div><strong>${escapeHtml(m.createdAt || "-")}</strong>${i === 0 ? ` <span class="master-tag">नवीनतम</span>` : ""}</div>
            <span class="master-sub">${escapeHtml(m.used || 0)} रिपोर्ट · ${escapeHtml(m.scope || "")}</span>
          </div>
          <div class="master-actions">
            ${m.report ? `<button type="button" class="btn btn-primary btn-sm" data-master="${i}">देखें</button>` : ""}
            ${fileButtons(m)}
            <button type="button" class="btn btn-ghost btn-sm btn-delete" data-master-del="${i}">हटाएँ</button>
          </div>
        </div>`;
      })
      .join("");
  }

  function themeTable(list) {
    if (!Array.isArray(list) || !list.length) return boxHtml("-");
    return `<div class="table-wrap"><table class="pv-inline-table">
      <thead><tr><th class="c">क्र.</th><th>विषय</th><th>विवरण</th><th class="c">रिपोर्ट</th></tr></thead>
      <tbody>${list
        .map((t, i) => `<tr><td class="c">${i + 1}</td><td>${escapeHtml(t.theme)}</td><td>${escapeHtml(t.detail)}</td><td class="c">${escapeHtml(t.reportCount)}</td></tr>`)
        .join("")}</tbody></table></div>`;
  }

  function simpleTable(head, rows) {
    if (!rows.length) return boxHtml("-");
    return `<div class="table-wrap"><table class="pv-inline-table">
      <thead><tr>${head.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  function openMaster(m) {
    const rep = m.report || {};
    const st = m.stats || {};
    lastFocus = document.activeElement;
    els.detailName.textContent = "Master Report";
    els.detailSub.textContent = [m.createdAt, (m.used || 0) + " रिपोर्ट", m.scope].filter(Boolean).join(" · ");

    const districts = Array.isArray(st.districts) ? st.districts : [];
    const info = [
      ["शामिल रिपोर्ट", st.total != null ? st.total : m.used],
      ["बेसिक / माध्यमिक" + (st.other ? " / अन्य" : ""), st.basic != null ? st.basic + " / " + st.secondary + (st.other ? " / " + st.other : "") : "-"],
      ["जनपद (कवर)", districts.filter((d) => d.name !== "-").length + " / 75"],
      ["सबमिट अवधि", st.firstSubmitted ? st.firstSubmitted + " से " + st.lastSubmitted : "-"],
      ["दायरा", m.scope],
      ["AI मॉडल", m.model]
    ];
    const count = (name) => {
      const d = districts.find((x) => x.name === name);
      return d ? " (" + d.count + ")" : "";
    };

    els.detailBody.innerHTML = `
      <div class="detail-links">${fileButtons(m)}</div>
      <div class="detail-grid">${info.map((p) => `<div><small>${escapeHtml(p[0])}</small>${escapeHtml(p[1] == null || p[1] === "" ? "-" : p[1])}</div>`).join("")}</div>
      <div class="ai-note-box">यह रिपोर्ट AI द्वारा अधिकारियों की रिपोर्टों से तैयार की गई है। किसी निर्णय से पहले मूल रिपोर्ट अवश्य देखें।</div>
      ${rep.truncated ? `<div class="ai-note-box">पूरी रिपोर्ट यहाँ दिखाने के लिए बड़ी है। कृपया PDF या Word खोलें।</div>` : ""}

      <div class="pv-inline-heading">1. सारांश</div>
      ${boxHtml(rep.executiveSummary)}
      <div class="pv-inline-heading">2. जनपद-वार मुख्य बिंदु</div>
      ${simpleTable(["जनपद", "मुख्य बिंदु"], (rep.districtHighlights || []).map((d) => [d.district + count(d.district), d.highlights]))}
      <div class="pv-inline-heading">3. प्रमुख सीख एवं कौशल</div>
      ${themeTable(rep.keyLearnings)}
      <div class="pv-inline-heading">4. व्यावहारिक उपयोग</div>
      ${themeTable(rep.practicalApplications)}
      <div class="pv-inline-heading">5. प्रस्तावित कार्ययोजनाएँ</div>
      ${simpleTable(
        ["गतिविधि", "रणनीति", "समय-सीमा", "अपेक्षित आउटपुट", "रिपोर्ट"],
        (rep.actionPlanThemes || []).map((a) => [a.activity, a.strategy, a.timeline, a.expectedOutput, a.reportCount])
      )}
      <div class="pv-inline-heading">6. संभावित लाभार्थी</div>
      ${simpleTable(["लाभार्थी समूह", "रिपोर्ट"], (rep.beneficiaries || []).map((b) => [b.group, b.reportCount]))}
      <div class="pv-inline-heading">7. अपेक्षित परिणाम एवं प्रभाव</div>
      ${themeTable(rep.expectedOutcomes)}
      <div class="pv-inline-heading">8. प्रशिक्षण के प्रति प्रतिक्रिया</div>
      ${listHtml(rep.trainingFeedback, "-")}
      <div class="pv-inline-heading">9. भविष्य के प्रशिक्षण हेतु सुझाव</div>
      ${listHtml(rep.suggestions, "-")}
      <div class="pv-inline-heading">10. राज्य कार्यालय हेतु अनुशंसाएँ</div>
      ${listHtml(rep.recommendations, "-")}
      <div class="pv-inline-heading">11. उल्लेखनीय उदाहरण</div>
      ${simpleTable(
        ["अधिकारी", "जनपद", "उल्लेखनीय बिंदु"],
        (rep.notableExamples || []).map((e) => [e.name + (e.designation ? ", " + e.designation : ""), e.district, e.point])
      )}
      ${
        rep.insufficient && rep.insufficient.length
          ? `<div class="pv-inline-heading">12. अपर्याप्त विवरण वाली रिपोर्ट (${rep.insufficient.length})</div>
             <div class="ai-note-box">इन रिपोर्ट में सार्थक विवरण नहीं मिला, इसलिए इन्हें विश्लेषण में शामिल नहीं किया गया।</div>
             ${listHtml(rep.insufficient.map((p) => p.name + " (" + [p.designation, p.district].filter(Boolean).join(", ") + ")"), "-")}`
          : ""
      }
    `;
    els.modal.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    els.modal.querySelector(".modal-body").scrollTop = 0;
    $("btnCloseModal").focus();
  }

  async function createMaster() {
    const s = getSession();
    if (!s) return logout("कृपया पुनः लॉगिन करें।");
    if (!filtered.length) {
      showError("Master Report के लिए कोई रिपोर्ट नहीं है।");
      return;
    }
    const scope = describeFilters();
    if (!window.confirm(`${filtered.length} रिपोर्ट (${scope}) से Master Report बनेगी। इसमें 1-3 मिनट लग सकते हैं। आगे बढ़ें?`)) return;
    showError("");
    setLoading(true, "Master Report तैयार हो रही है...", "इसमें 1-3 मिनट लग सकते हैं। कृपया यह पेज बंद न करें।");
    try {
      const res = await post({ action: "masterReport", token: s.token, ids: filtered.map((r) => r.id), scope: scope }, 340000);
      if (res.status === "auth_error") return logout(res.message);
      if (res.status !== "success") throw new Error(res.message || "मास्टर रिपोर्ट नहीं बन सकी।");
      masterReports.unshift(res);
      renderMasterPanel();
      openMaster(res);
    } catch (err) {
      showError(err.name === "AbortError" ? "मास्टर रिपोर्ट में समय अधिक लग रहा है। कुछ देर बाद रिफ्रेश करके सूची देखें।" : err.message);
    } finally {
      setLoading(false);
    }
  }

  async function deleteMaster(m) {
    const s = getSession();
    if (!s) return logout("कृपया पुनः लॉगिन करें।");
    if (!window.confirm(`${m.createdAt} की Master Report हटाएँ? इसकी PDF और Word फ़ाइल Drive के trash में चली जाएँगी।`)) return;
    showError("");
    setLoading(true, "Master Report हटाई जा रही है...", "कृपया प्रतीक्षा करें।");
    try {
      const res = await post({ action: "deleteMasterReport", token: s.token, createdAt: m.createdAt, pdfUrl: m.pdfUrl || "" });
      if (res.status === "auth_error") return logout(res.message);
      if (res.status !== "success") throw new Error(res.message || "Master Report नहीं हटाई जा सकी।");
      masterReports = masterReports.filter((x) => x !== m);
      renderMasterPanel();
    } catch (err) {
      showError(err.message);
    } finally {
      setLoading(false);
    }
  }

  /* ---------- CSV ---------- */

  function csvCell(v) {
    let s = String(v == null ? "" : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // keep Excel from running formulas
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportCsv() {
    if (!filtered.length) {
      showError("डाउनलोड के लिए कोई रिपोर्ट नहीं है।");
      return;
    }
    const cols = [
      ["Submission ID", (r) => r.id],
      ["सबमिट समय", (r) => r.timestamp],
      ["नाम", (r) => r.participantName],
      ["पदनाम", (r) => r.designation],
      ["संवर्ग", (r) => r.wing],
      ["जनपद", (r) => r.district],
      ["ईमेल", (r) => r.email],
      ["मोबाइल", (r) => r.mobile],
      ["प्रशिक्षण", (r) => r.trainingName],
      ["1. उद्देश्य", (r) => r.text && r.text.objectives],
      ["2. प्रमुख कौशल", (r) => r.text && r.text.keySkills],
      ["3. व्यावहारिक उपयोग", (r) => r.text && r.text.practicalApplication],
      ["4. कार्ययोजना", (r) => r.text && r.text.actionPlan],
      ["5. लाभार्थी", (r) => r.text && r.text.beneficiaries],
      ["6. अपेक्षित परिणाम", (r) => r.text && r.text.expectedOutcomes],
      ["7. अनुभव एवं सुझाव", (r) => r.text && r.text.experience],
      ["PDF", (r) => r.pdfUrl],
      ["Word", (r) => r.docxUrl],
      ["Drive फ़ोल्डर", (r) => r.folderUrl]
    ];
    const lines = [cols.map((c) => csvCell(c[0])).join(",")].concat(filtered.map((r) => cols.map((c) => csvCell(c[1](r))).join(",")));
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "training_reports_" + isoDay(new Date()) + ".csv";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  }

  /* ---------- events ---------- */

  function bind() {
    els.loginForm.addEventListener("submit", handleLogin);
    $("btnLogout").addEventListener("click", () => logout(""));
    $("btnRefresh").addEventListener("click", loadData);
    $("btnCsv").addEventListener("click", exportCsv);
    $("btnClearFilters").addEventListener("click", clearFilters);
    $("btnCloseModal").addEventListener("click", closeModal);
    els.btnMasterNew.addEventListener("click", createMaster);
    els.masterList.addEventListener("click", (e) => {
      const del = e.target.closest("[data-master-del]");
      if (del) return deleteMaster(masterReports[+del.getAttribute("data-master-del")]);
      const b = e.target.closest("[data-master]");
      if (b) openMaster(masterReports[+b.getAttribute("data-master")]);
    });

    let searchTimer = null;
    els.fSearch.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applyFilters, 150);
    });
    [els.fWing, els.fDistrict, els.fDesignation, els.fFrom, els.fTo].forEach((el) => el.addEventListener("change", applyFilters));

    els.resultBody.addEventListener("click", (e) => {
      if (e.target.closest("[data-stop]")) return;
      const tr = e.target.closest("tr[data-idx]");
      if (tr) openDetail(filtered[+tr.getAttribute("data-idx")]);
    });
    els.resultBody.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const tr = e.target.closest("tr[data-idx]");
      if (tr) openDetail(filtered[+tr.getAttribute("data-idx")]);
    });

    els.modal.addEventListener("click", (e) => {
      if (e.target === els.modal) closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeModal();
    });
  }

  function init() {
    bind();
    if (getSession()) openDashboard();
    else els.user.focus();
  }

  init();
})();
