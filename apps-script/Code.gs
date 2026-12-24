/**
 * Google Apps Script Backend — प्रशिक्षण रिपोर्ट (Training Report)
 * Basic & Secondary Education Officers Online Submission Pipeline
 *
 * Features:
 * 1. Receives POST submissions from GitHub Pages frontend (CORS-safe text/plain JSON).
 * 2. Auto-creates and styles the master "Responses" sheet if missing.
 * 3. Creates an organized Drive folder per submission:
 *      Training_Reports / YYYY-MM / <Wing>_<Participant>_<SubmissionID>
 * 4. Saves uploaded Photographs, Certificate, and Study Material/Docs in subfolders.
 * 5. Builds an official bilingual PDF matching Training_Report_Format.docx via Google Docs
 *    (native Devanagari rendering — no garbled/missing Hindi matras!).
 * 6. Writes a row to Google Sheet with clickable links to PDF, Drive folder & attachments.
 */

const CONFIG = {
  // Sheet name inside the bound Google Spreadsheet (or specify SPREADSHEET_ID below)
  SHEET_NAME: "Responses",

  // Optional: If using a standalone Apps Script project (not bound to a Sheet),
  // paste your Spreadsheet ID here. Leave empty "" if bound to the Sheet.
  SPREADSHEET_ID: "",

  // Root Google Drive folder name where all submissions will be stored
  ROOT_FOLDER_NAME: "Training_Reports_Submissions",

  // Optional: Paste a specific Google Drive Folder ID to store inside it.
  // Leave empty "" to auto-create ROOT_FOLDER_NAME in My Drive.
  ROOT_FOLDER_ID: "",

  // Generate and save editable Microsoft Word (.docx) file in Drive
  SAVE_WORD_FILE: true,

  // Automatically email ONLY the PDF report copy to the participant
  EMAIL_PDF_TO_PARTICIPANT: true,

  // Set true if you want to keep the editable Google Doc alongside the PDF & Word file
  KEEP_GOOGLE_DOC: false,

  // Make generated PDF & submission folder viewable by anyone with the link
  // so participants can immediately open/download their PDF from the confirmation page.
  SHARE_PDF_WITH_LINK: true,

  // Timezone for timestamps & IDs
  TIMEZONE: "Asia/Kolkata"
};

const SHEET_HEADERS = [
  "Submission ID",
  "Timestamp (IST)",
  "रिपोर्ट प्रस्तुत तिथि",
  "प्रशिक्षण का नाम",
  "आयोजक संस्थान",
  "प्रशिक्षण स्थान",
  "प्रारंभ तिथि",
  "समाप्ति तिथि",
  "प्रतिभागी का नाम",
  "पदनाम",
  "शिक्षा संवर्ग (Basic / Secondary)",
  "विभाग/कार्यालय",
  "प्रशिक्षण का प्रकार",
  "1. प्रशिक्षण का उद्देश्य",
  "2. अर्जित प्रमुख कौशल",
  "3. व्यावहारिक उपयोग",
  "4. कार्ययोजना एवं रणनीति",
  "5. संभावित लाभार्थी",
  "6. अपेक्षित परिणाम एवं प्रभाव",
  "7. अनुभव एवं सुझाव",
  "डिजिटल हस्ताक्षर (नाम)",
  "फोटोग्राफ (संख्या व लिंक)",
  "प्रमाण-पत्र लिंक",
  "अन्य दस्तावेज लिंक",
  "आधिकारिक PDF रिपोर्ट",
  "Drive फ़ोल्डर लिंक",
  "Raw JSON Backup",
  "Word फ़ाइल (.docx)",
  "ईमेल आईडी (Email)",
  "ईमेल स्थिति"
];

/**
 * Run this once manually from the Apps Script Editor to:
 * - authorize Sheets, Drive & Docs permissions
 * - initialize & style the "Responses" sheet
 * - create the root Google Drive folder
 */
function setup() {
  const sheet = getOrCreateSheet_();
  const rootFolder = getOrCreateRootFolder_();
  Logger.log("Setup complete!");
  Logger.log("Sheet Name: " + sheet.getName());
  Logger.log("Root Drive Folder URL: " + rootFolder.getUrl());
}

/**
 * Health check endpoint (GET request in browser).
 */
function doGet() {
  return jsonResponse_({
    status: "ok",
    service: "Training Report Backend (Basic & Secondary Education)",
    timestamp: formatTimestamp_(new Date())
  });
}

/**
 * Main submission endpoint (POST request from GitHub Pages form).
 * Accepts text/plain or application/json containing JSON string.
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({
        status: "error",
        message: "Empty request body received."
      });
    }

    const data = JSON.parse(e.postData.contents);
    validatePayload_(data);

    const now = new Date();
    const submissionId = generateSubmissionId_(now);
    const rootFolder = getOrCreateRootFolder_();

    // Organize by YYYY-MM subfolder
    const monthKey = Utilities.formatDate(now, CONFIG.TIMEZONE, "yyyy-MM");
    const monthFolder = getOrCreateChildFolder_(rootFolder, monthKey);

    // Organize submission folder by wing + participant name + ID
    const wingShort = (data.departmentWing || "").indexOf("माध्यमिक") !== -1 ? "Secondary"
      : (data.departmentWing || "").indexOf("बेसिक") !== -1 ? "Basic"
      : "Dept";
    const safeName = sanitizeName_(data.participantName || "Officer").slice(0, 32);
    const submissionFolder = monthFolder.createFolder(
      wingShort + "_" + safeName + "_" + submissionId
    );

    // Upload attached files into subfolders
    const filesObj = data.files || {};
    const photoResults = saveFileList_(submissionFolder, "01_Photographs", filesObj.photos || []);
    const certResults = saveFileList_(submissionFolder, "02_Certificate", filesObj.certificate || []);
    const docResults = saveFileList_(submissionFolder, "03_Documents", filesObj.documents || []);

    // Generate official formatted PDF via Google Docs
    const pdfResult = generateReportPdf_(submissionFolder, submissionId, data, {
      photos: photoResults,
      certificate: certResults,
      documents: docResults
    });

    // Share ONLY the PDF file with link so participants can download their report.
    // Word (.docx) file and Drive folder remain private to the admin account.
    if (CONFIG.SHARE_PDF_WITH_LINK) {
      try {
        pdfResult.pdfFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      } catch (shareErr) {
        Logger.log("PDF sharing skipped (domain policy may restrict public links): " + shareErr);
      }
    }

    // Email ONLY the official PDF attachment to the participant (no Word/Drive links)
    let emailSent = false;
    let emailStatus = "Skipped";
    const recipient = String(data.participantEmail || "").trim();
    if (CONFIG.EMAIL_PDF_TO_PARTICIPANT && recipient && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      try {
        const subject = "प्रशिक्षण रिपोर्ट (Training Report) — " + submissionId + " | " + (data.trainingName || "");
        const htmlBody =
          "<div style='font-family:sans-serif;line-height:1.6;color:#1b2430;max-width:600px;'>" +
          "<h2 style='color:#14365d;margin-bottom:4px;'>प्रशिक्षण रिपोर्ट सफलतापूर्वक प्राप्त हुई</h2>" +
          "<p style='margin-top:0;color:#556274;'>Submission ID: <strong>" + submissionId + "</strong></p>" +
          "<p>प्रिय <strong>" + escapeEmailHtml_(data.participantName) + "</strong>,</p>" +
          "<p>आपकी प्रशिक्षण रिपोर्ट सफलतापूर्वक दर्ज कर ली गई है। आपकी आधिकारिक <strong>PDF प्रति</strong> इस ईमेल के साथ संलग्न है।</p>" +
          "<table style='border-collapse:collapse;width:100%;font-size:14px;margin:14px 0;'>" +
          "<tr><td style='border:1px solid #d8e0ea;padding:8px;background:#f8fafc;width:38%;'><strong>प्रशिक्षण का नाम</strong></td><td style='border:1px solid #d8e0ea;padding:8px;'>" + escapeEmailHtml_(data.trainingName) + "</td></tr>" +
          "<tr><td style='border:1px solid #d8e0ea;padding:8px;background:#f8fafc;'><strong>आयोजक संस्थान</strong></td><td style='border:1px solid #d8e0ea;padding:8px;'>" + escapeEmailHtml_(data.organizingInstitute) + "</td></tr>" +
          "<tr><td style='border:1px solid #d8e0ea;padding:8px;background:#f8fafc;'><strong>अवधि</strong></td><td style='border:1px solid #d8e0ea;padding:8px;'>" + formatDisplayDate_(data.startDate) + " से " + formatDisplayDate_(data.endDate) + " तक</td></tr>" +
          "<tr><td style='border:1px solid #d8e0ea;padding:8px;background:#f8fafc;'><strong>जनपद</strong></td><td style='border:1px solid #d8e0ea;padding:8px;'>" + escapeEmailHtml_(data.department) + "</td></tr>" +
          "</table>" +
          "<p style='color:#556274;font-size:13px;margin-top:20px;'>सादर,<br/><strong>प्रशिक्षण प्रतिवेदन प्रणाली | समग्र शिक्षा</strong></p>" +
          "</div>";

        MailApp.sendEmail({
          to: recipient,
          subject: subject,
          htmlBody: htmlBody,
          name: "प्रशिक्षण प्रतिवेदन | Samagra Shiksha",
          attachments: [pdfResult.pdfFile.getBlob()]
        });
        emailSent = true;
        emailStatus = "Sent (" + formatTimestamp_(new Date()) + ")";
      } catch (mailErr) {
        emailStatus = "Failed: " + (mailErr.message || String(mailErr)).slice(0, 120);
        Logger.log("Email sending failed: " + mailErr);
      }
    }

    // Append row to Google Sheet (admin has PDF, Word .docx & Drive folder links)
    const sheet = getOrCreateSheet_();
    const backupCopy = JSON.parse(JSON.stringify(data));
    delete backupCopy.files; // Keep Sheet cell clean & under 50k char limit

    const row = [
      submissionId,
      formatTimestamp_(now),
      formatDisplayDate_(data.submissionDate),
      data.trainingName || "",
      data.organizingInstitute || "",
      data.trainingLocation || "",
      formatDisplayDate_(data.startDate),
      formatDisplayDate_(data.endDate),
      data.participantName || "",
      data.designation || "",
      data.departmentWing || "",
      data.department || "",
      data.trainingType || "",
      data.objectives || "",
      formatNumberedList_(data.keySkills),
      formatNumberedList_(data.practicalApplication),
      formatActionPlanText_(data.actionPlan),
      data.beneficiaries || "",
      formatNumberedList_(data.expectedOutcomes),
      data.experience || "",
      data.signatureName || "",
      formatFileLinks_(photoResults),
      formatFileLinks_(certResults),
      formatFileLinks_(docResults),
      pdfResult.pdfUrl,
      submissionFolder.getUrl(),
      JSON.stringify(backupCopy).slice(0, 45000),
      pdfResult.docxUrl || "",
      recipient,
      emailStatus
    ];

    sheet.appendRow(row);

    // Return ONLY the PDF download link to the participant (keep Word/Drive folder admin-only)
    const pdfDownloadUrl =
      "https://drive.google.com/uc?export=download&id=" + pdfResult.pdfFile.getId();

    return jsonResponse_({
      status: "success",
      submissionId: submissionId,
      pdfUrl: pdfResult.pdfUrl,
      pdfDownloadUrl: pdfDownloadUrl,
      emailSent: emailSent
    });
  } catch (err) {
    Logger.log("doPost Error: " + err + "\n" + (err.stack || ""));
    return jsonResponse_({
      status: "error",
      message: err.message || String(err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}

/* ==================== VALIDATION & HELPERS ==================== */

function validatePayload_(data) {
  const required = [
    ["trainingName", "प्रशिक्षण का नाम"],
    ["organizingInstitute", "आयोजक संस्थान"],
    ["trainingLocation", "प्रशिक्षण का स्थान"],
    ["startDate", "प्रारंभ तिथि"],
    ["endDate", "समाप्ति तिथि"],
    ["participantName", "प्रतिभागी का नाम"],
    ["designation", "पदनाम"],
    ["department", "विभाग/कार्यालय"],
    ["trainingType", "प्रशिक्षण का प्रकार"],
    ["objectives", "प्रशिक्षण का उद्देश्य"],
    ["beneficiaries", "संभावित लाभार्थी"],
    ["experience", "प्रशिक्षण के अनुभव एवं सुझाव"],
    ["submissionDate", "रिपोर्ट प्रस्तुत करने की तिथि"],
    ["signatureName", "डिजिटल हस्ताक्षर (नाम)"]
  ];
  for (let i = 0; i < required.length; i++) {
    const key = required[i][0];
    const label = required[i][1];
    if (!data[key] || String(data[key]).trim() === "") {
      throw new Error("आवश्यक फ़ील्ड खाली है: " + label);
    }
  }
  if (!data.declarationAccepted) {
    throw new Error("घोषणा चेकबॉक्स स्वीकार करना अनिवार्य है।");
  }
}

function getSpreadsheet_() {
  if (CONFIG.SPREADSHEET_ID) {
    return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error(
      "Spreadsheet नहीं मिली। इस स्क्रिप्ट को Google Sheet के Extensions > Apps Script से जोड़ें या CONFIG.SPREADSHEET_ID भरें।"
    );
  }
  return active;
}

function getOrCreateSheet_() {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(SHEET_HEADERS);
    const headerRange = sheet.getRange(1, 1, 1, SHEET_HEADERS.length);
    headerRange
      .setBackground("#14365d")
      .setFontColor("#ffffff")
      .setFontWeight("bold")
      .setWrap(true)
      .setVerticalAlignment("middle");
    sheet.setRowHeight(1, 42);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, SHEET_HEADERS.length).createFilter();

    // Helpful default column widths
    const widths = [150, 145, 115, 220, 180, 140, 105, 105, 170, 160, 155, 200, 150, 260, 260, 260, 320, 220, 260, 260, 160, 200, 180, 200, 210, 210, 180, 210, 210, 170];
    widths.forEach((w, idx) => sheet.setColumnWidth(idx + 1, w));
  } else if (sheet.getLastColumn() < SHEET_HEADERS.length) {
    // Safely append any newly added trailing headers to an existing sheet
    const startCol = sheet.getLastColumn() + 1;
    const missing = SHEET_HEADERS.slice(startCol - 1);
    const range = sheet.getRange(1, startCol, 1, missing.length);
    range
      .setValues([missing])
      .setBackground("#14365d")
      .setFontColor("#ffffff")
      .setFontWeight("bold")
      .setWrap(true)
      .setVerticalAlignment("middle");
    for (let i = 0; i < missing.length; i++) {
      sheet.setColumnWidth(startCol + i, 210);
    }
  }
  return sheet;
}

function getOrCreateRootFolder_() {
  if (CONFIG.ROOT_FOLDER_ID) {
    return DriveApp.getFolderById(CONFIG.ROOT_FOLDER_ID);
  }
  const existing = DriveApp.getFoldersByName(CONFIG.ROOT_FOLDER_NAME);
  if (existing.hasNext()) {
    return existing.next();
  }
  return DriveApp.createFolder(CONFIG.ROOT_FOLDER_NAME);
}

function getOrCreateChildFolder_(parent, name) {
  const existing = parent.getFoldersByName(name);
  if (existing.hasNext()) {
    return existing.next();
  }
  return parent.createFolder(name);
}

function saveFileList_(parentFolder, subFolderName, files) {
  if (!Array.isArray(files) || files.length === 0) return [];
  const targetFolder = getOrCreateChildFolder_(parentFolder, subFolderName);
  const results = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f || !f.dataBase64) continue;
    const safeFileName = sanitizeFileName_(f.name || "attachment_" + (i + 1));
    const decoded = Utilities.base64Decode(f.dataBase64);
    const blob = Utilities.newBlob(decoded, f.mimeType || "application/octet-stream", safeFileName);
    const created = targetFolder.createFile(blob);
    results.push({
      name: safeFileName,
      url: created.getUrl(),
      id: created.getId()
    });
  }
  return results;
}

/* ==================== PDF REPORT GENERATOR (GOOGLE DOCS -> PDF) ==================== */

function generateReportPdf_(folder, submissionId, data, attachments) {
  const docTitle = "Training_Report_" + submissionId + "_" + sanitizeName_(data.participantName || "Officer");
  const doc = DocumentApp.create(docTitle);
  const body = doc.getBody();

  // Page margins (points: 1 inch = 72 pt)
  body.setPageWidth(595.28);  // A4 width
  body.setPageHeight(841.89); // A4 height
  body.setMarginTop(42);
  body.setMarginBottom(42);
  body.setMarginLeft(44);
  body.setMarginRight(44);

  const FONT_FAMILY = "Noto Sans Devanagari";

  // Small Reference ID line top-right
  const refPara = body.appendParagraph("Submission ID: " + submissionId);
  refPara.setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
  refPara.editAsText().setFontFamily(FONT_FAMILY).setFontSize(8.5).setForegroundColor("#555555");
  refPara.setSpacingAfter(4);

  // Title
  const titlePara = body.appendParagraph("प्रशिक्षण रिपोर्ट (TRAINING REPORT)");
  titlePara.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  titlePara
    .editAsText()
    .setFontFamily(FONT_FAMILY)
    .setFontSize(15)
    .setBold(true)
    .setUnderline(true)
    .setForegroundColor("#111111");
  titlePara.setSpacingAfter(4);

  // Subtitle
  const subPara = body.appendParagraph(
    "प्रशिक्षण कार्यक्रम में प्रतिभाग करने वाले अधिकारियों द्वारा प्रशिक्षण उपरांत प्रस्तुत किया जाने वाला रिपोर्ट प्रारूप"
  );
  subPara.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  subPara.editAsText().setFontFamily(FONT_FAMILY).setFontSize(10).setForegroundColor("#222222");
  subPara.setSpacingAfter(12);

  // General Information Heading
  addHeading_(body, "प्रशिक्षण संबंधी सामान्य विवरण (General Information)", FONT_FAMILY);

  const typeLabel = [
    data.trainingType === "आवासीय (Residential)" ? "☑ आवासीय" : "☐ आवासीय",
    data.trainingType === "गैर-आवासीय (Non-Residential)" ? "☑ गैर-आवासीय" : "☐ गैर-आवासीय",
    data.trainingType === "ऑनलाइन (Online)" ? "☑ ऑनलाइन" : "☐ ऑनलाइन"
  ].join("    ");

  const deptFull = data.departmentWing
    ? data.departmentWing + " — " + (data.department || "")
    : (data.department || "");

  const genRows = [
    ["1. प्रशिक्षण का नाम", data.trainingName || ""],
    ["2. प्रशिक्षण आयोजित करने वाला संस्थान", data.organizingInstitute || ""],
    ["3. प्रशिक्षण का स्थान", data.trainingLocation || ""],
    ["4. प्रशिक्षण की अवधि", "दिनांक " + formatDisplayDate_(data.startDate) + " से " + formatDisplayDate_(data.endDate) + " तक"],
    ["5. प्रतिभागी का नाम", data.participantName || ""],
    ["6. पदनाम", data.designation || ""],
    ["7. विभाग/कार्यालय", deptFull],
    ["8. प्रशिक्षण का प्रकार", typeLabel]
  ];

  const genTable = body.appendTable(genRows);
  genTable.setBorderColor("#333333");
  genTable.setBorderWidth(0.75);
  genTable.setColumnWidth(0, 210);
  genTable.setColumnWidth(1, 297);

  for (let r = 0; r < genRows.length; r++) {
    const c0 = genTable.getCell(r, 0);
    const c1 = genTable.getCell(r, 1);
    c0.setBackgroundColor("#f3f6fa").setPaddingTop(5).setPaddingBottom(5).setPaddingLeft(7).setPaddingRight(7);
    c1.setPaddingTop(5).setPaddingBottom(5).setPaddingLeft(7).setPaddingRight(7);
    c0.editAsText().setFontFamily(FONT_FAMILY).setFontSize(9.5).setBold(true);
    c1.editAsText().setFontFamily(FONT_FAMILY).setFontSize(9.5).setBold(false);
  }

  // Section 1: Objectives
  addHeading_(body, "1. प्रशिक्षण का उद्देश्य (Objectives of the Training)", FONT_FAMILY);
  addDesc_(body, "प्रशिक्षण आयोजित किए जाने का मुख्य उद्देश्य एवं इससे अपेक्षित दक्षताओं/क्षमताओं का संक्षिप्त विवरण।", FONT_FAMILY);
  addBoxedText_(body, data.objectives || "—", FONT_FAMILY);

  // Section 2: Key Skills
  addHeading_(body, "2. प्रशिक्षण से अर्जित प्रमुख कौशल (Key skills)", FONT_FAMILY);
  addDesc_(body, "प्रशिक्षण के दौरान प्राप्त महत्वपूर्ण जानकारियों, नई अवधारणाओं, कौशलों एवं नवाचारों का बिंदुवार उल्लेख करें।", FONT_FAMILY);
  addNumberedParagraphs_(body, data.keySkills, FONT_FAMILY);

  // Section 3: Practical Application
  addHeading_(body, "3. कार्यक्षेत्र में प्रशिक्षण का व्यावहारिक उपयोग (Practical Application)", FONT_FAMILY);
  addDesc_(body, "प्रशिक्षण के दौरान प्राप्त ज्ञान एवं कौशल का वर्तमान विभागीय कार्यों, योजनाओं एवं गतिविधियों में किस प्रकार उपयोग किया जाएगा, इसका उल्लेख करें।", FONT_FAMILY);
  addNumberedParagraphs_(body, data.practicalApplication, FONT_FAMILY);

  // Section 4: Action Plan and Strategy
  addHeading_(body, "4. कार्ययोजना एवं रणनीति (Action Plan and Strategy)", FONT_FAMILY);
  addDesc_(body, "प्रशिक्षण से प्राप्त सीख को कार्यक्षेत्र में लागू करने हेतु प्रस्तावित कार्ययोजना का विवरण दें।", FONT_FAMILY);

  const apData = [
    ["क्र.\nसं.", "प्रस्तावित गतिविधि\n(Proposed Activity)", "कार्यान्वयन की रणनीति\n(Implementation Strategy)", "समय-सीमा\n(Timeline)", "अपेक्षित आउटपुट\n(Expected Output)"]
  ];
  const actionRows = Array.isArray(data.actionPlan) ? data.actionPlan : [];
  if (actionRows.length === 0) {
    apData.push(["1", "—", "—", "—", "—"]);
  } else {
    for (let i = 0; i < actionRows.length; i++) {
      const item = actionRows[i];
      apData.push([
        String(i + 1),
        item.activity || "",
        item.strategy || "",
        item.timeline || "",
        item.output || ""
      ]);
    }
  }
  const apTable = body.appendTable(apData);
  apTable.setBorderColor("#333333");
  apTable.setBorderWidth(0.75);
  const apWidths = [32, 125, 145, 78, 127];
  for (let c = 0; c < apWidths.length; c++) {
    apTable.setColumnWidth(c, apWidths[c]);
  }
  for (let r = 0; r < apData.length; r++) {
    for (let c = 0; c < 5; c++) {
      const cell = apTable.getCell(r, c);
      cell.setPaddingTop(5).setPaddingBottom(5).setPaddingLeft(5).setPaddingRight(5);
      const t = cell.editAsText().setFontFamily(FONT_FAMILY).setFontSize(8.8);
      if (r === 0) {
        cell.setBackgroundColor("#eaf1f9");
        t.setBold(true);
      }
      if (c === 0) {
        cell.getChild(0).asParagraph().setAlignment(DocumentApp.HorizontalAlignment.CENTER);
      }
    }
  }

  // Section 5: Target Beneficiaries
  addHeading_(body, "5. संभावित लाभार्थी (Target Beneficiaries)", FONT_FAMILY);
  addDesc_(body, "प्रशिक्षण से प्राप्त ज्ञान एवं कौशल के प्रभाव से लाभान्वित होने वाले हितधारकों का उल्लेख करें।", FONT_FAMILY);
  addBoxedText_(body, data.beneficiaries || "—", FONT_FAMILY);

  // Section 6: Expected Outcomes
  addHeading_(body, "6. अपेक्षित परिणाम एवं प्रभाव (Expected Outcomes and Impact)", FONT_FAMILY);
  addDesc_(body, "प्रशिक्षण के उपरांत कार्यक्षमता, गुणवत्ता, दक्षता एवं विभागीय कार्यों में होने वाले संभावित प्रभावों का उल्लेख करें।", FONT_FAMILY);
  addNumberedParagraphs_(body, data.expectedOutcomes, FONT_FAMILY);

  // Section 7: Training Experience and Suggestions
  addHeading_(body, "7. प्रशिक्षण के अनुभव एवं सुझाव (Training Experience and Suggestions)", FONT_FAMILY);
  addDesc_(body, "(प्रशिक्षण की प्रमुख विशेषताएँ एवं उपयोगिता, महत्वपूर्ण जानकारियाँ/अनुभव, भविष्य में प्रशिक्षण को और अधिक प्रभावी बनाने हेतु सुझाव)", FONT_FAMILY);
  addBoxedText_(body, data.experience || "—", FONT_FAMILY);

  // Section 8: Supporting Documents and Photographs
  addHeading_(body, "8. संलग्नक एवं फोटोग्राफ (Supporting Documents and Photographs)", FONT_FAMILY);
  addAttachmentLine_(body, "1. प्रशिक्षण कार्यक्रम के दौरान लिए गए फोटोग्राफ:", attachments.photos, FONT_FAMILY);
  addAttachmentLine_(body, "2. प्रशिक्षण प्रमाण-पत्र (Training Certificate):", attachments.certificate, FONT_FAMILY);
  addAttachmentLine_(body, "3. प्रस्तुति, अध्ययन सामग्री अथवा अन्य महत्वपूर्ण दस्तावेज:", attachments.documents, FONT_FAMILY);

  // Declaration & Signature table
  const signSpacer = body.appendParagraph("");
  signSpacer.setSpacingBefore(14);

  const signTable = body.appendTable([
    [
      "रिपोर्ट प्रस्तुत करने की तिथि:\n" + formatDisplayDate_(data.submissionDate),
      (data.signatureName || "") + "\nप्रतिभागी के हस्ताक्षर (डिजिटल घोषणा)"
    ]
  ]);
  signTable.setBorderWidth(0);
  signTable.setColumnWidth(0, 250);
  signTable.setColumnWidth(1, 257);
  signTable.getCell(0, 0).editAsText().setFontFamily(FONT_FAMILY).setFontSize(9.5).setBold(true);
  const sigCell = signTable.getCell(0, 1);
  for (let k = 0; k < sigCell.getNumChildren(); k++) {
    const child = sigCell.getChild(k);
    if (child.getType() === DocumentApp.ElementType.PARAGRAPH) {
      child.asParagraph().setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
    }
  }
  sigCell.editAsText().setFontFamily(FONT_FAMILY).setFontSize(9.5).setBold(true);

  const declNote = body.appendParagraph(
    "घोषणा: मैं प्रमाणित करता/करती हूँ कि उपरोक्त प्रशिक्षण रिपोर्ट में दी गई सभी जानकारी मेरी जानकारी एवं विश्वास के अनुसार सत्य एवं पूर्ण है।"
  );
  declNote.setSpacingBefore(6);
  declNote.editAsText().setFontFamily(FONT_FAMILY).setFontSize(8.2).setItalic(true).setForegroundColor("#555555");

  // Footer
  const footer = doc.addFooter();
  const fp = footer.appendParagraph("प्रशिक्षण प्रतिवेदन | Training Report");
  fp.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  fp.editAsText().setFontFamily(FONT_FAMILY).setFontSize(8.5).setForegroundColor("#666666");

  // Save and export as PDF (+ Microsoft Word .docx)
  doc.saveAndClose();
  const docId = doc.getId();
  const docFile = DriveApp.getFileById(docId);
  const pdfBlob = docFile.getAs(MimeType.PDF).setName(docTitle + ".pdf");
  const pdfFile = folder.createFile(pdfBlob);

  let docxFile = null;
  let docxUrl = "";
  if (CONFIG.SAVE_WORD_FILE) {
    const exportUrl =
      "https://docs.google.com/document/d/" + docId + "/export?format=docx";
    const resp = UrlFetchApp.fetch(exportUrl, {
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() === 200) {
      const docxBlob = resp
        .getBlob()
        .setContentType(
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        .setName(docTitle + ".docx");
      docxFile = folder.createFile(docxBlob);
      docxUrl = docxFile.getUrl();
    } else {
      Logger.log(
        "DOCX export failed (" + resp.getResponseCode() + "): " + resp.getContentText().slice(0, 300)
      );
    }
  }

  if (CONFIG.KEEP_GOOGLE_DOC) {
    docFile.moveTo(folder);
  } else {
    docFile.setTrashed(true);
  }

  return {
    pdfFile: pdfFile,
    pdfUrl: pdfFile.getUrl(),
    docxFile: docxFile,
    docxUrl: docxUrl
  };
}

function addHeading_(body, text, fontFamily) {
  const p = body.appendParagraph(text);
  p.setSpacingBefore(12).setSpacingAfter(2);
  p.editAsText().setFontFamily(fontFamily).setFontSize(11).setBold(true).setForegroundColor("#14365d");
  return p;
}

function addDesc_(body, text, fontFamily) {
  const p = body.appendParagraph(text);
  p.setSpacingAfter(4);
  p.editAsText().setFontFamily(fontFamily).setFontSize(8.8).setForegroundColor("#444444");
  return p;
}

function addBoxedText_(body, text, fontFamily) {
  const tbl = body.appendTable([[text || "—"]]);
  tbl.setBorderColor("#777777");
  tbl.setBorderWidth(0.5);
  tbl.setColumnWidth(0, 507);
  const cell = tbl.getCell(0, 0);
  cell.setPaddingTop(6).setPaddingBottom(6).setPaddingLeft(8).setPaddingRight(8);
  cell.editAsText().setFontFamily(fontFamily).setFontSize(9.5).setForegroundColor("#111111");
}

function addNumberedParagraphs_(body, items, fontFamily) {
  const list = Array.isArray(items) ? items.filter((v) => String(v || "").trim() !== "") : [];
  if (list.length === 0) {
    const p = body.appendParagraph("—");
    p.editAsText().setFontFamily(fontFamily).setFontSize(9.5);
    return;
  }
  for (let i = 0; i < list.length; i++) {
    const p = body.appendParagraph(i + 1 + ".  " + list[i]);
    p.setIndentStart(14).setIndentFirstLine(0).setSpacingAfter(3);
    p.editAsText().setFontFamily(fontFamily).setFontSize(9.5);
  }
}

function addAttachmentLine_(body, label, files, fontFamily) {
  const p = body.appendParagraph(label + " ");
  p.setIndentStart(12).setSpacingAfter(3);
  p.editAsText().setFontFamily(fontFamily).setFontSize(9.3).setBold(true);

  if (!files || files.length === 0) {
    const none = p.appendText("संलग्न नहीं");
    none.setBold(false).setForegroundColor("#666666");
    return;
  }
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (i > 0) p.appendText(", ").setBold(false);
    const link = p.appendText(f.name);
    link.setBold(false).setLinkUrl(f.url).setForegroundColor("#1d4e89").setUnderline(true);
  }
}

/* ==================== FORMATTING UTILITIES ==================== */

function generateSubmissionId_(date) {
  const stamp = Utilities.formatDate(date, CONFIG.TIMEZONE, "yyyyMMdd");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return "TR-" + stamp + "-" + rand;
}

function formatTimestamp_(date) {
  return Utilities.formatDate(date, CONFIG.TIMEZONE, "dd/MM/yyyy HH:mm:ss");
}

function formatDisplayDate_(iso) {
  if (!iso || typeof iso !== "string") return "";
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  return match[3] + "/" + match[2] + "/" + match[1];
}

function formatNumberedList_(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  return items
    .map((v, i) => (v && String(v).trim() ? i + 1 + ". " + String(v).trim() : ""))
    .filter(Boolean)
    .join("\n");
}

function formatActionPlanText_(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  return rows
    .map((r, i) => {
      return (
        i + 1 + ") गतिविधि: " + (r.activity || "-") +
        " | रणनीति: " + (r.strategy || "-") +
        " | समय-सीमा: " + (r.timeline || "-") +
        " | आउटपुट: " + (r.output || "-")
      );
    })
    .join("\n");
}

function formatFileLinks_(results) {
  if (!Array.isArray(results) || results.length === 0) return "";
  return results.map((f) => f.name + ": " + f.url).join("\n");
}

function sanitizeName_(str) {
  return String(str || "file")
    .trim()
    .replace(/[\/\\:*?"<>|#%]+/g, "_")
    .replace(/\s+/g, "_");
}

function sanitizeFileName_(str) {
  return String(str || "attachment")
    .trim()
    .replace(/[\/\\:*?"<>|]+/g, "_");
}

function escapeEmailHtml_(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
