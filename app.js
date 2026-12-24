(function () {
  "use strict";

  const CFG = window.TRAINING_REPORT_CONFIG || {};
  const DRAFT_KEY = CFG.DRAFT_STORAGE_KEY || "training_report_draft_v2";
  const DEFAULT_TRAINING = CFG.DEFAULT_TRAINING || {};
  const LOCK_PREFILLED = Boolean(CFG.LOCK_PREFILLED);
  const MAX_FILE_BYTES = (CFG.MAX_FILE_SIZE_MB || 5) * 1024 * 1024;
  const MAX_TOTAL_BYTES = (CFG.MAX_TOTAL_UPLOAD_MB || 15) * 1024 * 1024;
  const MAX_PHOTOS = CFG.MAX_PHOTOS || 10;
  const MAX_DOCS = CFG.MAX_DOCS || 5;
  const COMPRESS_IMAGES = CFG.COMPRESS_IMAGES !== false;
  const IMAGE_MAX_DIM = CFG.IMAGE_MAX_DIMENSION || 1600;
  const IMAGE_QUALITY = CFG.IMAGE_JPEG_QUALITY || 0.82;

  const isConfigured =
    typeof CFG.APPS_SCRIPT_URL === "string" &&
    CFG.APPS_SCRIPT_URL.startsWith("https://script.google.com/") &&
    !CFG.APPS_SCRIPT_URL.includes("YOUR_DEPLOYMENT_ID");

  // In-memory attachment state
  const filesState = {
    photos: [],       // array of { name, mimeType, size, dataBase64, previewUrl }
    certificate: [],  // max 1
    documents: []     // max MAX_DOCS
  };

  let lastSubmissionResult = null;
  let draftSaveTimer = null;
  let currentStep = 0;
  let totalSteps = 11;

  // Helpers
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || "")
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
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "________";
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  }

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getTotalUploadBytes() {
    return [...filesState.photos, ...filesState.certificate, ...filesState.documents].reduce(
      (sum, f) => sum + (f.size || 0),
      0
    );
  }

  function showError(message) {
    const banner = $("errorBanner");
    $("errorBannerText").textContent = message;
    banner.classList.remove("hidden");
    banner.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function hideError() {
    $("errorBanner").classList.add("hidden");
    $("errorBannerText").textContent = "";
  }

  function setLoading(show, title, message) {
    const overlay = $("loadingOverlay");
    if (title) $("loadingTitle").textContent = title;
    if (message) $("loadingMessage").textContent = message;
    overlay.classList.toggle("hidden", !show);
  }

  // Apply branding from config.js
  function initBranding() {
    if (CFG.REPORT_TITLE_HI) $("titleHi").textContent = CFG.REPORT_TITLE_HI;
    if (CFG.REPORT_TITLE_EN) $("titleEn").textContent = CFG.REPORT_TITLE_EN;
    if (CFG.REPORT_SUBTITLE) $("reportSubtitle").textContent = CFG.REPORT_SUBTITLE;
    if (!isConfigured) {
      $("configBanner").classList.remove("hidden");
    }
  }

  // Dynamic numbered list builders
  function createNumberedItem(containerId, index, placeholder, value = "") {
    const container = $(containerId);
    const row = document.createElement("div");
    row.className = "numbered-item";
    row.innerHTML = `
      <span class="item-index">${index}.</span>
      <input type="text" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(value)}" />
      <button type="button" class="icon-btn" title="हटाएं" aria-label="हटाएं">&times;</button>
    `;
    const input = row.querySelector("input");
    const btn = row.querySelector("button");
    input.addEventListener("input", () => {
      scheduleDraftSave();
      updateProgress();
    });
    btn.addEventListener("click", () => {
      if (container.children.length <= 1) {
        input.value = "";
      } else {
        row.remove();
        renumberList(containerId);
      }
      scheduleDraftSave();
      updateProgress();
    });
    container.appendChild(row);
  }

  function renumberList(containerId) {
    const items = $(containerId).querySelectorAll(".numbered-item .item-index");
    items.forEach((el, i) => {
      el.textContent = `${i + 1}.`;
    });
  }

  function getListValues(containerId) {
    return Array.from($(containerId).querySelectorAll("input"))
      .map((el) => el.value.trim())
      .filter(Boolean);
  }

  function getRawListValues(containerId) {
    return Array.from($(containerId).querySelectorAll("input")).map((el) => el.value);
  }

  // Dynamic Action Plan table rows (with From / To calendar dates in Timeline)
  function addActionRow(data = {}) {
    const tbody = $("actionPlanBody");
    const idx = tbody.children.length + 1;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td class="sno-cell">${idx}</td>
      <td><textarea data-col="activity" placeholder="प्रस्तावित गतिविधि"></textarea></td>
      <td><textarea data-col="strategy" placeholder="कार्यान्वयन की रणनीति"></textarea></td>
      <td>
        <div class="timeline-range">
          <label class="timeline-mini-label">से (From)
            <input type="date" data-col="timelineFrom" aria-label="समय-सीमा प्रारंभ तिथि" />
          </label>
          <label class="timeline-mini-label">तक (To)
            <input type="date" data-col="timelineTo" aria-label="समय-सीमा समाप्ति तिथि" />
          </label>
        </div>
      </td>
      <td><textarea data-col="output" placeholder="अपेक्षित आउटपुट"></textarea></td>
      <td class="act-cell"><button type="button" class="icon-btn" title="पंक्ति हटाएं" aria-label="पंक्ति हटाएं">&times;</button></td>
    `;
    tr.querySelector('[data-col="activity"]').value = data.activity || "";
    tr.querySelector('[data-col="strategy"]').value = data.strategy || "";
    tr.querySelector('[data-col="timelineFrom"]').value = data.timelineFrom || "";
    tr.querySelector('[data-col="timelineTo"]').value = data.timelineTo || "";
    tr.querySelector('[data-col="output"]').value = data.output || "";
    tr.querySelectorAll("textarea, input").forEach((el) => {
      el.addEventListener("input", () => {
        scheduleDraftSave();
        updateProgress();
      });
      el.addEventListener("change", () => {
        scheduleDraftSave();
        updateProgress();
      });
    });
    tr.querySelector("button").addEventListener("click", () => {
      if (tbody.children.length <= 1) {
        tr.querySelectorAll("textarea, input").forEach((el) => (el.value = ""));
      } else {
        tr.remove();
        renumberActionRows();
      }
      scheduleDraftSave();
      updateProgress();
    });
    tbody.appendChild(tr);
  }

  function renumberActionRows() {
    Array.from($("actionPlanBody").children).forEach((tr, i) => {
      tr.querySelector(".sno-cell").textContent = i + 1;
    });
  }

  function formatTimelineRange(from, to) {
    if (from && to) return `${formatDisplayDate(from)} से ${formatDisplayDate(to)}`;
    if (from) return `${formatDisplayDate(from)} से`;
    if (to) return `${formatDisplayDate(to)} तक`;
    return "";
  }

  function getActionPlanValues(filterEmpty = true) {
    const rows = Array.from($("actionPlanBody").children).map((tr) => {
      const timelineFrom = tr.querySelector('[data-col="timelineFrom"]').value;
      const timelineTo = tr.querySelector('[data-col="timelineTo"]').value;
      return {
        activity: tr.querySelector('[data-col="activity"]').value.trim(),
        strategy: tr.querySelector('[data-col="strategy"]').value.trim(),
        timelineFrom,
        timelineTo,
        timeline: formatTimelineRange(timelineFrom, timelineTo),
        output: tr.querySelector('[data-col="output"]').value.trim()
      };
    });
    if (!filterEmpty) return rows;
    return rows.filter(
      (r) => r.activity || r.strategy || r.timelineFrom || r.timelineTo || r.output
    );
  }

  // Image compression + Base64 reading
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
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", IMAGE_QUALITY);
        const base64 = dataUrl.split(",")[1];
        const approxBytes = Math.round((base64.length * 3) / 4);
        const cleanName = file.name.replace(/\.[^.]+$/, "") + ".jpg";
        resolve({
          name: cleanName,
          mimeType: "image/jpeg",
          size: approxBytes,
          dataBase64: base64,
          previewUrl: dataUrl
        });
      };
      img.onerror = async () => {
        URL.revokeObjectURL(objUrl);
        const dataUrl = await readFileAsDataURL(file);
        resolve({
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          dataBase64: dataUrl.split(",")[1],
          previewUrl: dataUrl
        });
      };
      img.src = objUrl;
    });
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
        COMPRESS_IMAGES && file.type.startsWith("image/") && file.size > 400 * 1024
          ? await compressImageFile(file)
          : await toEncodedObject(file);

      const newTotal = getTotalUploadBytes() - (filesState.certificate[0]?.size || 0) + processed.size;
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
  }

  async function toEncodedObject(file) {
    const dataUrl = await readFileAsDataURL(file);
    return {
      name: file.name,
      mimeType: file.type || "application/octet-stream",
      size: file.size,
      dataBase64: dataUrl.split(",")[1],
      previewUrl: file.type.startsWith("image/") ? dataUrl : null
    };
  }

  function renderFileList(category) {
    const containerId = category === "photos" ? "photosList" : category === "certificate" ? "certificateList" : "documentsList";
    const list = $(containerId);
    list.innerHTML = "";
    filesState[category].forEach((f, idx) => {
      const item = document.createElement("div");
      item.className = "file-item";
      const thumb = f.previewUrl
        ? `<img src="${f.previewUrl}" class="file-thumb" alt="" />`
        : `<span style="font-size:1.15rem;">📄</span>`;
      item.innerHTML = `
        <div class="file-item-info">
          ${thumb}
          <div style="min-width:0;">
            <div class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
            <div class="file-meta">${formatBytes(f.size)}</div>
          </div>
        </div>
        <button type="button" class="icon-btn" title="हटाएं" aria-label="हटाएं">&times;</button>
      `;
      item.querySelector("button").addEventListener("click", () => {
        filesState[category].splice(idx, 1);
        renderFileList(category);
      });
      list.appendChild(item);
    });
    updateTotalUploadInfo();
  }

  function updateTotalUploadInfo() {
    const usedMB = (getTotalUploadBytes() / (1024 * 1024)).toFixed(2);
    const maxMB = CFG.MAX_TOTAL_UPLOAD_MB || 15;
    $("totalUploadInfo").textContent = `कुल संलग्न फ़ाइल आकार: ${usedMB} MB / ${maxMB} MB`;
  }

  function bindUploadZones() {
    const map = [
      { id: "photosInput", category: "photos" },
      { id: "certificateInput", category: "certificate" },
      { id: "documentsInput", category: "documents" }
    ];
    map.forEach(({ id, category }) => {
      const input = $(id);
      input.addEventListener("change", async (e) => {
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
      zone.addEventListener("dragleave", () => {
        zone.classList.remove("dragover");
      });
      zone.addEventListener("drop", async (e) => {
        e.preventDefault();
        zone.classList.remove("dragover");
        await processIncomingFiles(category, e.dataTransfer.files);
      });
    });
  }

  // Target beneficiaries chip sync
  function getSelectedBeneficiaryChips() {
    return Array.from($("beneficiaryChips").querySelectorAll("input:checked")).map((el) => el.value);
  }

  function bindBeneficiaryChips() {
    const otherChip = $("beneficiaryOtherChip");
    const otherWrap = $("beneficiaryOtherWrap");
    const otherInput = $("beneficiaryOtherText");

    function syncOtherVisibility() {
      if (!otherChip || !otherWrap) return;
      otherWrap.classList.toggle("hidden", !otherChip.checked);
    }

    $("beneficiaryChips").addEventListener("change", (e) => {
      if (e.target.tagName !== "INPUT") return;
      syncOtherVisibility();
      if (e.target === otherChip) {
        if (otherChip.checked && otherInput) otherInput.focus();
        scheduleDraftSave();
        updateProgress();
        return;
      }
      const textarea = $("beneficiaries");
      const val = e.target.value;
      const current = textarea.value.trim();
      if (e.target.checked) {
        if (!current) {
          textarea.value = val;
        } else if (!current.includes(val)) {
          textarea.value = `${current}, ${val}`;
        }
      }
      scheduleDraftSave();
      updateProgress();
    });

    if (otherInput) {
      otherInput.addEventListener("input", () => {
        scheduleDraftSave();
        updateProgress();
      });
    }
    syncOtherVisibility();
  }

  // Designation "Other" toggle + resolved value
  function getResolvedDesignation() {
    const sel = $("designation");
    const val = (sel ? sel.value : "").trim();
    if (val === "अन्य (Other)") {
      return ($("designationOther")?.value || "").trim();
    }
    return val;
  }

  function bindDesignationOther() {
    const sel = $("designation");
    const wrap = $("designationOtherWrap");
    const otherInput = $("designationOther");
    if (!sel || !wrap) return;
    function sync() {
      const isOther = sel.value === "अन्य (Other)";
      wrap.classList.toggle("hidden", !isOther);
    }
    sel.addEventListener("change", () => {
      sync();
      if (sel.value === "अन्य (Other)" && otherInput) otherInput.focus();
      scheduleDraftSave();
      updateProgress();
    });
    if (otherInput) {
      otherInput.addEventListener("input", () => {
        scheduleDraftSave();
        updateProgress();
      });
    }
    sync();
  }

  // Gather full payload
  function collectFormData(includeFiles = true) {
    const typeEl = document.querySelector('input[name="trainingType"]:checked');
    const wingEl = document.querySelector('input[name="departmentWing"]:checked');
    const otherChecked = $("beneficiaryOtherChip")?.checked;
    const otherText = ($("beneficiaryOtherText")?.value || "").trim();
    const baseBeneficiaries = $("beneficiaries").value.trim();
    const beneficiariesCombined =
      otherChecked && otherText
        ? baseBeneficiaries
          ? `${baseBeneficiaries}\nअन्य (Other): ${otherText}`
          : `अन्य (Other): ${otherText}`
        : baseBeneficiaries;

    const payload = {
      trainingName: $("trainingName").value.trim(),
      organizingInstitute: $("organizingInstitute").value.trim(),
      trainingLocation: $("trainingLocation").value.trim(),
      startDate: $("startDate").value,
      endDate: $("endDate").value,
      participantName: $("participantName").value.trim(),
      participantEmail: ($("participantEmail")?.value || "").trim(),
      designation: getResolvedDesignation(),
      designationChoice: $("designation").value,
      departmentWing: wingEl ? wingEl.value : "",
      department: $("department").value.trim(),
      trainingType: typeEl ? typeEl.value : "",
      objectives: $("objectives").value.trim(),
      keySkills: getListValues("keySkillsList"),
      practicalApplication: getListValues("practicalList"),
      actionPlan: getActionPlanValues(true),
      beneficiaryTags: getSelectedBeneficiaryChips(),
      beneficiaryOther: otherText,
      beneficiaries: beneficiariesCombined,
      expectedOutcomes: getListValues("outcomesList"),
      experience: $("experience").value.trim(),
      submissionDate: $("submissionDate").value,
      signatureName: $("signatureName").value.trim(),
      declarationAccepted: $("declarationCheck").checked
    };

    if (includeFiles) {
      payload.files = {
        photos: filesState.photos.map(({ name, mimeType, size, dataBase64 }) => ({
          name, mimeType, size, dataBase64
        })),
        certificate: filesState.certificate.map(({ name, mimeType, size, dataBase64 }) => ({
          name, mimeType, size, dataBase64
        })),
        documents: filesState.documents.map(({ name, mimeType, size, dataBase64 }) => ({
          name, mimeType, size, dataBase64
        }))
      };
    }
    return payload;
  }

  // Draft Auto-save (text fields only, not binary files)
  function scheduleDraftSave() {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(saveDraft, 450);
  }

  function saveDraft() {
    try {
      const typeEl = document.querySelector('input[name="trainingType"]:checked');
      const wingEl = document.querySelector('input[name="departmentWing"]:checked');
      const draft = {
        trainingName: $("trainingName").value,
        organizingInstitute: $("organizingInstitute").value,
        trainingLocation: $("trainingLocation").value,
        startDate: $("startDate").value,
        endDate: $("endDate").value,
        participantName: $("participantName").value,
        participantEmail: $("participantEmail") ? $("participantEmail").value : "",
        designation: $("designation").value,
        designationOther: $("designationOther") ? $("designationOther").value : "",
        departmentWing: wingEl ? wingEl.value : "",
        department: $("department").value,
        trainingType: typeEl ? typeEl.value : "",
        objectives: $("objectives").value,
        keySkills: getRawListValues("keySkillsList"),
        practicalApplication: getRawListValues("practicalList"),
        actionPlan: getActionPlanValues(false),
        beneficiaryTags: getSelectedBeneficiaryChips(),
        beneficiaryOther: $("beneficiaryOtherText") ? $("beneficiaryOtherText").value : "",
        beneficiaries: $("beneficiaries").value,
        expectedOutcomes: getRawListValues("outcomesList"),
        experience: $("experience").value,
        submissionDate: $("submissionDate").value,
        signatureName: $("signatureName").value
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      const ind = $("draftIndicator");
      if (ind) {
        ind.classList.remove("hidden");
        setTimeout(() => ind.classList.add("hidden"), 2500);
      }
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  // Apply prefilled training defaults from config.js
  function applyPrefilledDefaults(forceOverwrite = false) {
    const textMap = [
      ["trainingName", DEFAULT_TRAINING.trainingName],
      ["organizingInstitute", DEFAULT_TRAINING.organizingInstitute],
      ["trainingLocation", DEFAULT_TRAINING.trainingLocation],
      ["startDate", DEFAULT_TRAINING.startDate],
      ["endDate", DEFAULT_TRAINING.endDate]
    ];

    textMap.forEach(([id, val]) => {
      if (!val) return;
      const el = $(id);
      if (forceOverwrite || LOCK_PREFILLED || !el.value) {
        el.value = val;
      }
      if (LOCK_PREFILLED) {
        el.readOnly = true;
        el.classList.add("prefilled-locked");
      }
    });

    if (DEFAULT_TRAINING.trainingType) {
      const target = document.querySelector(
        `input[name="trainingType"][value="${CSS.escape(DEFAULT_TRAINING.trainingType)}"]`
      );
      if (target) {
        if (forceOverwrite || LOCK_PREFILLED || !document.querySelector('input[name="trainingType"]:checked')) {
          target.checked = true;
        }
      }
      if (LOCK_PREFILLED) {
        document.querySelectorAll('input[name="trainingType"]').forEach((r) => {
          r.disabled = r.value !== DEFAULT_TRAINING.trainingType;
          if (r.parentElement) r.parentElement.classList.add("prefilled-radio");
        });
      }
    }
  }

  function loadDraft() {
    let draft = null;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) draft = JSON.parse(raw);
    } catch (_) {
      draft = null;
    }

    if (draft) {
      $("trainingName").value = draft.trainingName || "";
      $("organizingInstitute").value = draft.organizingInstitute || "";
      $("trainingLocation").value = draft.trainingLocation || "";
      $("startDate").value = draft.startDate || "";
      $("endDate").value = draft.endDate || "";
      $("participantName").value = draft.participantName || "";
      if ($("participantEmail")) {
        $("participantEmail").value = draft.participantEmail || "";
      }
      $("designation").value = draft.designation || "";
      if ($("designationOther")) {
        $("designationOther").value = draft.designationOther || "";
      }
      if ($("designationOtherWrap")) {
        $("designationOtherWrap").classList.toggle("hidden", $("designation").value !== "अन्य (Other)");
      }
      if (draft.departmentWing) {
        const wingRadio = document.querySelector(`input[name="departmentWing"][value="${CSS.escape(draft.departmentWing)}"]`);
        if (wingRadio) wingRadio.checked = true;
      }
      $("department").value = draft.department || "";
      if (draft.trainingType) {
        const radio = document.querySelector(`input[name="trainingType"][value="${CSS.escape(draft.trainingType)}"]`);
        if (radio) radio.checked = true;
      }
      $("objectives").value = draft.objectives || "";
      $("beneficiaries").value = draft.beneficiaries || "";
      if ($("beneficiaryOtherText")) {
        $("beneficiaryOtherText").value = draft.beneficiaryOther || "";
      }
      if (Array.isArray(draft.beneficiaryTags)) {
        $("beneficiaryChips").querySelectorAll("input").forEach((cb) => {
          cb.checked = draft.beneficiaryTags.includes(cb.value);
        });
      }
      if ($("beneficiaryOtherWrap") && $("beneficiaryOtherChip")) {
        $("beneficiaryOtherWrap").classList.toggle("hidden", !$("beneficiaryOtherChip").checked);
      }
      $("experience").value = draft.experience || "";
      $("submissionDate").value = draft.submissionDate || getTodayISO();
      $("signatureName").value = draft.signatureName || "";

      // Rebuild dynamic lists
      populateDefaultLists(draft);
      applyPrefilledDefaults(false);
    } else {
      $("submissionDate").value = getTodayISO();
      populateDefaultLists(null);
      applyPrefilledDefaults(true);
    }
  }

  function populateDefaultLists(draft) {
    $("keySkillsList").innerHTML = "";
    const skills = draft && Array.isArray(draft.keySkills) && draft.keySkills.length
      ? draft.keySkills
      : ["", "", ""];
    skills.forEach((v, i) => createNumberedItem("keySkillsList", i + 1, `प्रमुख कौशल / नई अवधारणा बिंदु ${i + 1}`, v));

    $("practicalList").innerHTML = "";
    const practicals = draft && Array.isArray(draft.practicalApplication) && draft.practicalApplication.length
      ? draft.practicalApplication
      : ["", "", ""];
    practicals.forEach((v, i) => createNumberedItem("practicalList", i + 1, `व्यावहारिक उपयोग बिंदु ${i + 1}`, v));

    $("outcomesList").innerHTML = "";
    const outcomes = draft && Array.isArray(draft.expectedOutcomes) && draft.expectedOutcomes.length
      ? draft.expectedOutcomes
      : ["", "", ""];
    outcomes.forEach((v, i) => createNumberedItem("outcomesList", i + 1, `अपेक्षित परिणाम एवं प्रभाव बिंदु ${i + 1}`, v));

    $("actionPlanBody").innerHTML = "";
    const rows = draft && Array.isArray(draft.actionPlan) && draft.actionPlan.length
      ? draft.actionPlan
      : [{}, {}, {}];
    rows.forEach((r) => addActionRow(r));
  }

  function resetAll() {
    localStorage.removeItem(DRAFT_KEY);
    $("trainingReportForm").reset();
    $("submissionDate").value = getTodayISO();
    populateDefaultLists(null);
    applyPrefilledDefaults(true);
    if ($("designationOtherWrap")) $("designationOtherWrap").classList.add("hidden");
    if ($("beneficiaryOtherWrap")) $("beneficiaryOtherWrap").classList.add("hidden");
    filesState.photos = [];
    filesState.certificate = [];
    filesState.documents = [];
    renderFileList("photos");
    renderFileList("certificate");
    renderFileList("documents");
    hideError();
    document.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
    $("successCard").classList.add("hidden");
    if ($("previewScreen")) $("previewScreen").classList.add("hidden");
    $("trainingReportForm").classList.remove("hidden");
    showStep(0, false);
    lastSubmissionResult = null;
    updateProgress();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Multi-step wizard navigation
  function getSteps() {
    return Array.from(document.querySelectorAll(".wizard-step"));
  }

  function showStep(stepIndex, scrollTop = true) {
    const steps = getSteps();
    totalSteps = steps.length;
    if (stepIndex < 0) stepIndex = 0;
    if (stepIndex >= totalSteps) stepIndex = totalSteps - 1;
    currentStep = stepIndex;
    hideError();

    steps.forEach((sec, idx) => {
      sec.classList.toggle("hidden", idx !== currentStep);
    });

    const prevBtn = $("btnPrevStep");
    const nextBtn = $("btnNextStep");
    const footer = $("wizardFooter");
    if (footer) footer.classList.remove("hidden");

    if (prevBtn) {
      prevBtn.classList.toggle("btn-invisible", currentStep === 0);
    }
    if (nextBtn) {
      if (currentStep === totalSteps - 1) {
        nextBtn.textContent = "प्रिव्यू देखें (Preview) →";
      } else {
        nextBtn.textContent = "आगे बढ़ें (Next) →";
      }
    }

    updateProgress();
    if (scrollTop) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function validateStep(stepIndex) {
    hideError();
    document.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
    const data = collectFormData(false);
    const errors = [];
    let firstInvalid = null;

    if (stepIndex === 0) {
      // Pre-filled programme details — always valid if populated
      if (!data.trainingName || !data.organizingInstitute || !data.startDate || !data.endDate) {
        errors.push("कार्यक्रम का विवरण उपलब्ध नहीं है");
      }
    } else if (stepIndex === 1) {
      if (!data.participantName) {
        $("participantName").classList.add("invalid");
        errors.push("5. प्रतिभागी का नाम");
        if (!firstInvalid) firstInvalid = $("participantName");
      }
      const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!data.participantEmail || !emailRe.test(data.participantEmail)) {
        if ($("participantEmail")) $("participantEmail").classList.add("invalid");
        errors.push("सही ईमेल आईडी (Email ID)");
        if (!firstInvalid) firstInvalid = $("participantEmail");
      }
      if (!data.designationChoice) {
        $("designation").classList.add("invalid");
        errors.push("6. पदनाम");
        if (!firstInvalid) firstInvalid = $("designation");
      } else if (data.designationChoice === "अन्य (Other)" && !data.designation) {
        $("designationOther").classList.add("invalid");
        errors.push("6. अन्य पदनाम लिखें");
        if (!firstInvalid) firstInvalid = $("designationOther");
      }
      if (!data.departmentWing) {
        errors.push("7. शिक्षा संवर्ग (बेसिक / माध्यमिक)");
      }
      if (!data.department) {
        $("department").classList.add("invalid");
        errors.push("7. जनपद (District)");
        if (!firstInvalid) firstInvalid = $("department");
      }
    } else if (stepIndex === 2) {
      if (!data.objectives) {
        $("objectives").classList.add("invalid");
        errors.push("1. प्रशिक्षण का उद्देश्य");
        firstInvalid = $("objectives");
      }
    } else if (stepIndex === 3) {
      if (!data.keySkills.length) {
        errors.push("2. प्रमुख कौशल (कम से कम 1 बिंदु भरें)");
        firstInvalid = $("keySkillsList").querySelector("input");
      }
    } else if (stepIndex === 4) {
      if (!data.practicalApplication.length) {
        errors.push("3. व्यावहारिक उपयोग (कम से कम 1 बिंदु भरें)");
        firstInvalid = $("practicalList").querySelector("input");
      }
    } else if (stepIndex === 5) {
      if (!data.actionPlan.length) {
        errors.push("4. कार्ययोजना एवं रणनीति (कम से कम 1 पंक्ति भरें)");
        firstInvalid = $("actionPlanBody").querySelector("textarea");
      } else {
        data.actionPlan.forEach((r, i) => {
          if (r.timelineFrom && r.timelineTo && r.timelineTo < r.timelineFrom) {
            errors.push(`पंक्ति ${i + 1}: समाप्ति तिथि, प्रारंभ तिथि से पहले नहीं हो सकती`);
          }
        });
      }
    } else if (stepIndex === 6) {
      if (!data.beneficiaries) {
        $("beneficiaries").classList.add("invalid");
        errors.push("5. संभावित लाभार्थी (कम से कम 1 विकल्प चुनें या विवरण लिखें)");
        firstInvalid = $("beneficiaries");
      }
    } else if (stepIndex === 7) {
      if (!data.expectedOutcomes.length) {
        errors.push("6. अपेक्षित परिणाम एवं प्रभाव (कम से कम 1 बिंदु भरें)");
        firstInvalid = $("outcomesList").querySelector("input");
      }
    } else if (stepIndex === 8) {
      if (!data.experience) {
        $("experience").classList.add("invalid");
        errors.push("7. प्रशिक्षण के अनुभव एवं सुझाव");
        firstInvalid = $("experience");
      }
    } else if (stepIndex === 9) {
      // Section 8 uploads are optional
      return true;
    } else if (stepIndex === 10) {
      if (!data.submissionDate) {
        $("submissionDate").classList.add("invalid");
        errors.push("रिपोर्ट प्रस्तुत करने की तिथि");
        if (!firstInvalid) firstInvalid = $("submissionDate");
      }
      if (!data.signatureName) {
        $("signatureName").classList.add("invalid");
        errors.push("प्रतिभागी के हस्ताक्षर (पूरा नाम)");
        if (!firstInvalid) firstInvalid = $("signatureName");
      }
      if (!data.declarationAccepted) {
        errors.push("घोषणा चेकबॉक्स स्वीकार करें");
        if (!firstInvalid) firstInvalid = $("declarationCheck");
      }
    }

    if (errors.length) {
      showError("आगे बढ़ने से पहले कृपया भरें: " + errors.join(", ") + "।");
      if (firstInvalid) firstInvalid.focus({ preventScroll: false });
      return false;
    }
    return true;
  }

  // Bottom progress slider updater
  function updateProgress() {
    const label = $("wizardStepLabel");
    const pctLabel = $("wizardPercentLabel");
    const fill = $("wizardSliderFill");
    const bar = $("wizardProgressBar");
    if (!fill) return;
    const pct = Math.round(((currentStep + 1) / totalSteps) * 100);
    fill.style.width = `${pct}%`;
    if (bar) bar.setAttribute("aria-valuenow", String(pct));
    if (label) label.textContent = `भाग ${currentStep + 1} / ${totalSteps}`;
    if (pctLabel) pctLabel.textContent = `${pct}% पूर्ण`;
  }

  // Validation
  function validateForm() {
    hideError();
    document.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
    const errors = [];
    const data = collectFormData(false);

    const reqText = [
      { id: "trainingName", label: "प्रशिक्षण का नाम" },
      { id: "organizingInstitute", label: "आयोजक संस्थान" },
      { id: "trainingLocation", label: "प्रशिक्षण का स्थान" },
      { id: "startDate", label: "प्रारंभ तिथि" },
      { id: "endDate", label: "समाप्ति तिथि" },
      { id: "participantName", label: "प्रतिभागी का नाम" },
      { id: "participantEmail", label: "ईमेल आईडी (Email ID)" },
      { id: "department", label: "जनपद (District)" },
      { id: "objectives", label: "1. प्रशिक्षण का उद्देश्य" },
      { id: "beneficiaries", label: "5. संभावित लाभार्थी" },
      { id: "experience", label: "7. प्रशिक्षण के अनुभव एवं सुझाव" },
      { id: "submissionDate", label: "रिपोर्ट प्रस्तुत करने की तिथि" },
      { id: "signatureName", label: "प्रतिभागी के हस्ताक्षर (पूरा नाम)" }
    ];

    let firstInvalidEl = null;
    for (const f of reqText) {
      const el = $(f.id);
      if (!el.value.trim()) {
        el.classList.add("invalid");
        errors.push(f.label);
        if (!firstInvalidEl) firstInvalidEl = el;
      }
    }

    if (data.startDate && data.endDate && data.endDate < data.startDate) {
      $("endDate").classList.add("invalid");
      errors.push("समाप्ति तिथि, प्रारंभ तिथि से पहले नहीं हो सकती");
      if (!firstInvalidEl) firstInvalidEl = $("endDate");
    }

    if (!data.designation) {
      if (data.designationChoice === "अन्य (Other)") {
        $("designationOther").classList.add("invalid");
      } else {
        $("designation").classList.add("invalid");
      }
      errors.push("पदनाम");
    }
    if (!data.departmentWing) {
      errors.push("7. शिक्षा संवर्ग (बेसिक / माध्यमिक)");
    }
    if (!data.trainingType) {
      errors.push("8. प्रशिक्षण का प्रकार");
    }
    if (!data.keySkills.length) {
      errors.push("2. प्रमुख कौशल (कम से कम 1 बिंदु)");
      if (!firstInvalidEl) firstInvalidEl = $("keySkillsList").querySelector("input");
    }
    if (!data.practicalApplication.length) {
      errors.push("3. व्यावहारिक उपयोग (कम से कम 1 बिंदु)");
      if (!firstInvalidEl) firstInvalidEl = $("practicalList").querySelector("input");
    }
    if (!data.actionPlan.length) {
      errors.push("4. कार्ययोजना एवं रणनीति (कम से कम 1 पंक्ति)");
      if (!firstInvalidEl) firstInvalidEl = $("actionPlanBody").querySelector("textarea");
    } else {
      for (let i = 0; i < data.actionPlan.length; i++) {
        const r = data.actionPlan[i];
        if (r.timelineFrom && r.timelineTo && r.timelineTo < r.timelineFrom) {
          errors.push(`4. कार्ययोजना पंक्ति ${i + 1}: समाप्ति तिथि, प्रारंभ तिथि से पहले नहीं हो सकती`);
        }
      }
    }
    if (!data.expectedOutcomes.length) {
      errors.push("6. अपेक्षित परिणाम एवं प्रभाव (कम से कम 1 बिंदु)");
      if (!firstInvalidEl) firstInvalidEl = $("outcomesList").querySelector("input");
    }
    if (!data.declarationAccepted) {
      errors.push("घोषणा चेकबॉक्स (Declaration Checkbox)");
      if (!firstInvalidEl) firstInvalidEl = $("declarationCheck");
    }

    if (errors.length) {
      showError("कृपया ये आवश्यक फ़ील्ड भरें: " + errors.join(", ") + "।");
      if (firstInvalidEl) firstInvalidEl.focus({ preventScroll: false });
      return false;
    }
    return true;
  }

  // Render official DOCX-matched print view
  function buildPrintView(data, submissionMeta = null) {
    const typeOptions = [
      { key: "आवासीय (Residential)", label: "आवासीय" },
      { key: "गैर-आवासीय (Non-Residential)", label: "गैर-आवासीय" },
      { key: "ऑनलाइन (Online)", label: "ऑनलाइन" }
    ];
    const typeText = typeOptions
      .map((o) => `${data.trainingType === o.key ? "☑" : "☐"} ${o.label}`)
      .join(" &nbsp;&nbsp; ");

    const renderList = (items) => {
      const padded = [...items];
      if (!padded.length) return "<p style='color:#666;'>—</p>";
      return `<ol class="pv-list">${padded.map((v) => `<li>${escapeHtml(v)}</li>`).join("")}</ol>`;
    };

    const actionRows = data.actionPlan.length
      ? data.actionPlan
          .map(
            (r, i) => `
          <tr>
            <td style="text-align:center;">${i + 1}</td>
            <td>${escapeHtml(r.activity)}</td>
            <td>${escapeHtml(r.strategy)}</td>
            <td>${escapeHtml(r.timeline)}</td>
            <td>${escapeHtml(r.output)}</td>
          </tr>`
          )
          .join("")
      : `<tr><td colspan="5" style="text-align:center;color:#666;">—</td></tr>`;

    const attachmentSummary = [
      `1. फोटोग्राफ (Photographs): ${filesState.photos.length} फ़ाइल(ें)`,
      `2. प्रशिक्षण प्रमाण-पत्र (Training Certificate): ${filesState.certificate.length ? escapeHtml(filesState.certificate[0].name) : "संलग्न नहीं"}`,
      `3. प्रस्तुति / अध्ययन सामग्री / अन्य दस्तावेज: ${filesState.documents.length ? filesState.documents.map((d) => escapeHtml(d.name)).join(", ") : "संलग्न नहीं"}`
    ];

    const refLine = submissionMeta?.submissionId
      ? `<div class="pv-ref">Submission ID: ${escapeHtml(submissionMeta.submissionId)}</div>`
      : "";

    $("printView").innerHTML = `
      ${refLine}
      <div class="pv-header">
        <div class="pv-header-text">
          <h1>${escapeHtml(CFG.REPORT_TITLE_HI || "प्रशिक्षण रिपोर्ट")} (${escapeHtml(CFG.REPORT_TITLE_EN || "TRAINING REPORT")})</h1>
          <p>${escapeHtml(CFG.REPORT_SUBTITLE || "प्रशिक्षण कार्यक्रम में प्रतिभाग करने वाले अधिकारियों द्वारा प्रशिक्षण उपरांत प्रस्तुत किया जाने वाला रिपोर्ट प्रारूप")}</p>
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
        <tr><th>ईमेल आईडी</th><td>${escapeHtml(data.participantEmail)}</td></tr>
        <tr><th>6. पदनाम</th><td>${escapeHtml(data.designation)}</td></tr>
        <tr><th>7. विभाग/कार्यालय</th><td>${data.departmentWing ? `<strong>${escapeHtml(data.departmentWing)}</strong> — ` : ""}${escapeHtml(data.department)}</td></tr>
        <tr><th>8. प्रशिक्षण का प्रकार</th><td>${typeText}</td></tr>
      </table>

      <div class="pv-section">
        <div class="pv-heading">1. प्रशिक्षण का उद्देश्य (Objectives of the Training)</div>
        <div class="pv-box">${escapeHtml(data.objectives)}</div>
      </div>

      <div class="pv-section">
        <div class="pv-heading">2. प्रशिक्षण से अर्जित प्रमुख कौशल (Key skills)</div>
        ${renderList(data.keySkills)}
      </div>

      <div class="pv-section">
        <div class="pv-heading">3. कार्यक्षेत्र में प्रशिक्षण का व्यावहारिक उपयोग (Practical Application)</div>
        ${renderList(data.practicalApplication)}
      </div>

      <div class="pv-section">
        <div class="pv-heading">4. कार्ययोजना एवं रणनीति (Action Plan and Strategy)</div>
        <table class="pv-table">
          <thead>
            <tr>
              <th style="width:7%;">क्र. सं.</th>
              <th style="width:24%;">प्रस्तावित गतिविधि<br/>(Proposed Activity)</th>
              <th style="width:28%;">कार्यान्वयन की रणनीति<br/>(Implementation Strategy)</th>
              <th style="width:16%;">समय-सीमा<br/>(Timeline)</th>
              <th style="width:25%;">अपेक्षित आउटपुट<br/>(Expected Output)</th>
            </tr>
          </thead>
          <tbody>${actionRows}</tbody>
        </table>
      </div>

      <div class="pv-section">
        <div class="pv-heading">5. संभावित लाभार्थी (Target Beneficiaries)</div>
        <div class="pv-box">${escapeHtml(data.beneficiaries)}</div>
      </div>

      <div class="pv-section">
        <div class="pv-heading">6. अपेक्षित परिणाम एवं प्रभाव (Expected Outcomes and Impact)</div>
        ${renderList(data.expectedOutcomes)}
      </div>

      <div class="pv-section">
        <div class="pv-heading">7. प्रशिक्षण के अनुभव एवं सुझाव (Training Experience and Suggestions)</div>
        <div class="pv-box">${escapeHtml(data.experience)}</div>
      </div>

      <div class="pv-section">
        <div class="pv-heading">8. संलग्नक एवं फोटोग्राफ (Supporting Documents and Photographs)</div>
        <ul class="pv-list">${attachmentSummary.map((line) => `<li>${line}</li>`).join("")}</ul>
      </div>

      <div class="pv-sign">
        <div><strong>रिपोर्ट प्रस्तुत करने की तिथि:</strong> ${formatDisplayDate(data.submissionDate)}</div>
        <div style="text-align:right;">
          <div style="font-weight:700;font-size:11pt;">${escapeHtml(data.signatureName)}</div>
          <div style="font-size:9pt;color:#444;border-top:1px solid #222;padding-top:3px;margin-top:3px;">
            प्रतिभागी के हस्ताक्षर (डिजिटल घोषणा)
          </div>
        </div>
      </div>

      <div class="pv-footer">प्रशिक्षण प्रतिवेदन | Training Report</div>
    `;
  }

  function printCurrentReport() {
    const data = collectFormData(false);
    buildPrintView(data, lastSubmissionResult);
    window.print();
  }

  // Render in-page Preview before final Submit
  function renderPreviewScreen(data) {
    const renderList = (items) => {
      if (!items.length) return "<p style='color:#666;'>—</p>";
      return `<ol class="pv-inline-list">${items.map((v) => `<li>${escapeHtml(v)}</li>`).join("")}</ol>`;
    };

    const actionRows = data.actionPlan.length
      ? data.actionPlan
          .map(
            (r, i) => `
          <tr>
            <td style="text-align:center;">${i + 1}</td>
            <td>${escapeHtml(r.activity || "—")}</td>
            <td>${escapeHtml(r.strategy || "—")}</td>
            <td>${escapeHtml(r.timeline || "—")}</td>
            <td>${escapeHtml(r.output || "—")}</td>
          </tr>`
          )
          .join("")
      : `<tr><td colspan="5" style="text-align:center;color:#666;">—</td></tr>`;

    const attachLines = [
      `<strong>1. फोटोग्राफ:</strong> ${filesState.photos.length} फ़ाइल(ें)${filesState.photos.length ? " (" + filesState.photos.map((f) => escapeHtml(f.name)).join(", ") + ")" : ""}`,
      `<strong>2. प्रमाण-पत्र:</strong> ${filesState.certificate.length ? escapeHtml(filesState.certificate[0].name) : "संलग्न नहीं"}`,
      `<strong>3. अन्य दस्तावेज:</strong> ${filesState.documents.length ? filesState.documents.map((f) => escapeHtml(f.name)).join(", ") : "संलग्न नहीं"}`
    ];

    $("previewBody").innerHTML = `
      <div class="pv-inline-heading">कार्यक्रम एवं प्रतिभागी विवरण (General Information) <button type="button" class="pv-edit-link" data-jump="1">✎ बदलें</button></div>
      <table class="pv-inline-table">
        <tr><th style="width:38%;">1. प्रशिक्षण का नाम</th><td>${escapeHtml(data.trainingName)}</td></tr>
        <tr><th>2. आयोजक संस्थान</th><td>${escapeHtml(data.organizingInstitute)}</td></tr>
        <tr><th>3. प्रशिक्षण का स्थान</th><td>${escapeHtml(data.trainingLocation)}</td></tr>
        <tr><th>4. प्रशिक्षण की अवधि</th><td>${formatDisplayDate(data.startDate)} से ${formatDisplayDate(data.endDate)} तक</td></tr>
        <tr><th>5. प्रतिभागी का नाम</th><td>${escapeHtml(data.participantName)}</td></tr>
        <tr><th>ईमेल आईडी</th><td>${escapeHtml(data.participantEmail)}</td></tr>
        <tr><th>6. पदनाम</th><td>${escapeHtml(data.designation)}</td></tr>
        <tr><th>7. विभाग/कार्यालय</th><td><strong>${escapeHtml(data.departmentWing)}</strong> — ${escapeHtml(data.department)}</td></tr>
        <tr><th>8. प्रशिक्षण का प्रकार</th><td>${escapeHtml(data.trainingType)}</td></tr>
      </table>

      <div class="pv-inline-heading">1. प्रशिक्षण का उद्देश्य (Objectives) <button type="button" class="pv-edit-link" data-jump="2">✎ बदलें</button></div>
      <div class="pv-inline-box">${escapeHtml(data.objectives)}</div>

      <div class="pv-inline-heading">2. अर्जित प्रमुख कौशल (Key Skills) <button type="button" class="pv-edit-link" data-jump="3">✎ बदलें</button></div>
      ${renderList(data.keySkills)}

      <div class="pv-inline-heading">3. व्यावहारिक उपयोग (Practical Application) <button type="button" class="pv-edit-link" data-jump="4">✎ बदलें</button></div>
      ${renderList(data.practicalApplication)}

      <div class="pv-inline-heading">4. कार्ययोजना एवं रणनीति (Action Plan &amp; Strategy) <button type="button" class="pv-edit-link" data-jump="5">✎ बदलें</button></div>
      <div class="table-wrap">
        <table class="pv-inline-table" style="margin-bottom:0;min-width:600px;">
          <thead>
            <tr>
              <th style="width:7%;text-align:center;">क्र.</th>
              <th style="width:24%;">प्रस्तावित गतिविधि</th>
              <th style="width:27%;">कार्यान्वयन की रणनीति</th>
              <th style="width:18%;">समय-सीमा</th>
              <th style="width:24%;">अपेक्षित आउटपुट</th>
            </tr>
          </thead>
          <tbody>${actionRows}</tbody>
        </table>
      </div>

      <div class="pv-inline-heading">5. संभावित लाभार्थी (Target Beneficiaries) <button type="button" class="pv-edit-link" data-jump="6">✎ बदलें</button></div>
      <div class="pv-inline-box">${escapeHtml(data.beneficiaries)}</div>

      <div class="pv-inline-heading">6. अपेक्षित परिणाम एवं प्रभाव (Expected Outcomes) <button type="button" class="pv-edit-link" data-jump="7">✎ बदलें</button></div>
      ${renderList(data.expectedOutcomes)}

      <div class="pv-inline-heading">7. अनुभव एवं सुझाव (Experience &amp; Suggestions) <button type="button" class="pv-edit-link" data-jump="8">✎ बदलें</button></div>
      <div class="pv-inline-box">${escapeHtml(data.experience)}</div>

      <div class="pv-inline-heading">8. संलग्नक एवं फोटोग्राफ <button type="button" class="pv-edit-link" data-jump="9">✎ बदलें</button></div>
      <ul class="pv-inline-list">${attachLines.map((l) => `<li>${l}</li>`).join("")}</ul>

      <div class="pv-inline-heading">घोषणा एवं प्रस्तुति <button type="button" class="pv-edit-link" data-jump="10">✎ बदलें</button></div>
      <div class="pv-inline-box"><strong>प्रस्तुति तिथि:</strong> ${formatDisplayDate(data.submissionDate)} &nbsp;&nbsp;|&nbsp;&nbsp; <strong>डिजिटल हस्ताक्षर:</strong> ${escapeHtml(data.signatureName)}</div>
    `;

    $("previewBody").querySelectorAll(".pv-edit-link").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = parseInt(btn.getAttribute("data-jump"), 10);
        $("previewScreen").classList.add("hidden");
        $("trainingReportForm").classList.remove("hidden");
        showStep(isNaN(target) ? 1 : target);
      });
    });
  }

  function handleShowPreview(e) {
    if (e) e.preventDefault();
    if (!validateForm()) return;
    const data = collectFormData(false);
    renderPreviewScreen(data);
    buildPrintView(data, null);
    $("trainingReportForm").classList.add("hidden");
    $("previewScreen").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleEditFromPreview() {
    $("previewScreen").classList.add("hidden");
    $("trainingReportForm").classList.remove("hidden");
    showStep(1);
  }

  // Final Submit handler (called when user clicks "OK — Submit" on Preview screen)
  async function handleConfirmSubmit() {
    if (!validateForm()) {
      handleEditFromPreview();
      return;
    }

    const payload = collectFormData(true);

    if (!isConfigured) {
      showError(
        "अभी config.js में आपका Google Apps Script Web App URL सेट नहीं है। कृपया README.md के अनुसार Apps Script deploy करके APPS_SCRIPT_URL अपडेट करें।"
      );
      return;
    }

    const confirmBtn = $("btnConfirmSubmit");
    const editBtn = $("btnEditFromPreview");
    if (confirmBtn) confirmBtn.disabled = true;
    if (editBtn) editBtn.disabled = true;
    const totalFiles =
      payload.files.photos.length +
      payload.files.certificate.length +
      payload.files.documents.length;

    setLoading(
      true,
      "रिपोर्ट सबमिट हो रही है...",
      totalFiles > 0
        ? `${totalFiles} संलग्न फ़ाइलें अपलोड हो रही हैं और PDF रिपोर्ट बन रही है। कृपया यह पेज बंद न करें।`
        : "डेटा Google Sheet में सेव हो रहा है और PDF रिपोर्ट तैयार हो रही है।"
    );

    try {
      // Use text/plain to avoid CORS OPTIONS preflight against Google Apps Script Web App
      const response = await fetch(CFG.APPS_SCRIPT_URL, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=utf-8"
        },
        body: JSON.stringify(payload),
        redirect: "follow"
      });

      const rawText = await response.text();
      let result;
      try {
        result = JSON.parse(rawText);
      } catch (_) {
        throw new Error(
          "Apps Script से सही जवाब नहीं मिला। सुनिश्चित करें कि Web App 'Execute as: Me' और 'Who has access: Anyone' के साथ deploy हुआ है।"
        );
      }

      if (!result || result.status !== "success") {
        throw new Error(result?.message || "सबमिट करने में अज्ञात त्रुटि हुई।");
      }

      lastSubmissionResult = result;
      localStorage.removeItem(DRAFT_KEY);
      buildPrintView(payload, result);
      renderSuccessScreen(payload, result);
    } catch (err) {
      showError("सबमिट विफल रहा: " + (err.message || err));
    } finally {
      setLoading(false);
      if (confirmBtn) confirmBtn.disabled = false;
      if (editBtn) editBtn.disabled = false;
    }
  }

  function renderSuccessScreen(data, result) {
    $("trainingReportForm").classList.add("hidden");
    if ($("previewScreen")) $("previewScreen").classList.add("hidden");
    const sb = $("statusBar");
    if (sb) sb.classList.add("hidden");
    hideError();

    $("resultRefId").textContent = `Submission ID: ${result.submissionId || "Recorded"}`;
    $("resultSummary").innerHTML = `
      <div><strong>प्रतिभागी का नाम:</strong><span>${escapeHtml(data.participantName)}</span></div>
      <div><strong>ईमेल आईडी:</strong><span>${escapeHtml(data.participantEmail || "—")}${result.emailSent ? " (PDF भेजी गई ✓)" : ""}</span></div>
      <div><strong>संवर्ग / विभाग:</strong><span>${escapeHtml(data.departmentWing)}${data.department ? " — " + escapeHtml(data.department) : ""}</span></div>
      <div><strong>प्रशिक्षण का नाम:</strong><span>${escapeHtml(data.trainingName)}</span></div>
      <div><strong>अवधि:</strong><span>${formatDisplayDate(data.startDate)} से ${formatDisplayDate(data.endDate)}</span></div>
      <div><strong>प्रस्तुत तिथि:</strong><span>${formatDisplayDate(data.submissionDate)}</span></div>
    `;

    const links = [];
    const userPdfLink = result.pdfDownloadUrl || result.pdfUrl;
    if (userPdfLink) {
      links.push(
        `<a class="btn btn-primary" href="${escapeHtml(userPdfLink)}" target="_blank" rel="noopener">📄 PDF रिपोर्ट डाउनलोड करें</a>`
      );
    }
    $("resultLinks").innerHTML = links.join("");
    $("successCard").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Initialize app
  function init() {
    initBranding();
    loadDraft();
    bindDesignationOther();
    bindUploadZones();
    bindBeneficiaryChips();
    updateTotalUploadInfo();
    showStep(0, false);

    // Auto-fill hint for signature name when participant name is entered
    $("participantName").addEventListener("blur", () => {
      if (!$("signatureName").value.trim() && $("participantName").value.trim()) {
        $("signatureName").placeholder = $("participantName").value.trim();
      }
    });

    // Track changes for draft autosave and progress
    $("trainingReportForm").addEventListener("input", () => {
      scheduleDraftSave();
      updateProgress();
    });
    $("trainingReportForm").addEventListener("change", () => {
      scheduleDraftSave();
      updateProgress();
    });

    $("addKeySkill").addEventListener("click", () => {
      const next = $("keySkillsList").children.length + 1;
      createNumberedItem("keySkillsList", next, `प्रमुख कौशल / नई अवधारणा बिंदु ${next}`);
    });
    $("addPractical").addEventListener("click", () => {
      const next = $("practicalList").children.length + 1;
      createNumberedItem("practicalList", next, `व्यावहारिक उपयोग बिंदु ${next}`);
    });
    $("addOutcome").addEventListener("click", () => {
      const next = $("outcomesList").children.length + 1;
      createNumberedItem("outcomesList", next, `अपेक्षित परिणाम एवं प्रभाव बिंदु ${next}`);
    });
    $("addActionRow").addEventListener("click", () => addActionRow());

    const btnPreviewDraft = $("btnPreviewDraft");
    if (btnPreviewDraft) btnPreviewDraft.addEventListener("click", printCurrentReport);
    const btnPrintPreview = $("btnPrintPreview");
    if (btnPrintPreview) btnPrintPreview.addEventListener("click", printCurrentReport);
    const btnPrintFromPreview = $("btnPrintFromPreview");
    if (btnPrintFromPreview) btnPrintFromPreview.addEventListener("click", printCurrentReport);
    $("btnPrintSuccess").addEventListener("click", printCurrentReport);

    $("btnEditFromPreview").addEventListener("click", handleEditFromPreview);
    $("btnConfirmSubmit").addEventListener("click", handleConfirmSubmit);

    // Multi-step Next / Back buttons
    $("btnPrevStep").addEventListener("click", () => {
      if (currentStep > 0) showStep(currentStep - 1);
    });
    $("btnNextStep").addEventListener("click", () => {
      if (!validateStep(currentStep)) return;
      if (currentStep < totalSteps - 1) {
        showStep(currentStep + 1);
      } else {
        handleShowPreview(null);
      }
    });

    // Prevent Enter key in text inputs from accidentally submitting entire form
    $("trainingReportForm").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type !== "submit") {
        e.preventDefault();
      }
    });

    const btnClearForm = $("btnClearForm");
    if (btnClearForm) {
      btnClearForm.addEventListener("click", () => {
        if (confirm("क्या आप वाकई पूरा फ़ॉर्म और सेव किया गया ड्राफ्ट साफ़ करना चाहते हैं?")) {
          resetAll();
        }
      });
    }
    $("btnSubmitAnother").addEventListener("click", resetAll);

    $("trainingReportForm").addEventListener("submit", handleShowPreview);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
