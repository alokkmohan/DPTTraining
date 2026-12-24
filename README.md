# प्रशिक्षण रिपोर्ट (Training Report) — Online Portal Setup

बेसिक एवं माध्यमिक शिक्षा (Basic & Secondary Education) के अधिकारियों द्वारा प्रशिक्षण उपरांत ऑनलाइन रिपोर्ट भरने के लिए **Google Workspace + Apps Script + GitHub Pages** पर आधारित complete system।

यह पोर्टल आपकी मूल फ़ाइल [Training_Report_Format.docx](Training_Report_Format.docx) के सभी सेक्शन (General Information, Sections 1–8, Action Plan Table, Photographs/Certificate/Documents Upload, Date & Digital Declaration Signature) को हूबहू ऑनलाइन लाता है।

---

## फ़ाइल स्ट्रक्चर

```text
├── index.html                  # मुख्य ऑनलाइन फ़ॉर्म (Hindi + English)
├── styles.css                  # Responsive UI + Official Print/PDF लेआउट
├── config.js                   # Apps Script Web App URL और upload settings
├── app.js                      # Draft autosave, validation, image compression, submit logic
├── apps-script/
│   ├── Code.gs                 # Google Sheets + Drive + Google Docs PDF Backend
│   └── appsscript.json         # Apps Script manifest (Asia/Kolkata, scopes)
├── Training_Report_Format.docx # मूल संदर्भ प्रारूप
└── README.md                   # यह setup guide
```

---

## Pipeline कैसे काम करता है?

1. **GitHub Pages** पर फ़ॉर्म एक clean public link के रूप में host होता है — अधिकारी मोबाइल या कंप्यूटर से बिना Google login के फ़ॉर्म भर सकते हैं।
2. सबमिट करने पर फ़ोटो अपने आप browser में compress होकर **Google Apps Script Web App** को भेजे जाते हैं।
3. **Google Apps Script** automatically:
   - **Google Drive** में `Training_Reports_Submissions / YYYY-MM / Basic_या_Secondary_<नाम>_<ID>` फ़ोल्डर बनाता है।
   - सभी फ़ोटोग्राफ़ (`01_Photographs`), प्रमाण-पत्र (`02_Certificate`) और दस्तावेज (`03_Documents`) सेव करता है।
   - **Google Docs → PDF** के ज़रिए सही Hindi/Devanagari फ़ॉन्ट में official PDF रिपोर्ट तैयार करके Drive में सेव करता है।
   - **Google Sheet** (`Responses` टैब) में पूरी entry और PDF/Drive/attachment links दर्ज करता है।
4. अधिकारी को तुरंत confirmation screen पर **Submission ID**, **Official PDF link**, **Drive folder link**, और **Print / Save PDF** बटन मिलता है।

---

## Step-by-Step Deployment Guide

### Step 1: Google Sheet बनाएं
1. [Google Sheets](https://sheets.google.com) खोलें और एक नई Blank Sheet बनाएं।
2. उसका नाम रखें: `Training Report Submissions`

### Step 2: Google Apps Script जोड़ें
1. उस Google Sheet में ऊपर मेन्यू से **Extensions → Apps Script** खोलें।
2. डिफ़ॉल्ट `Code.gs` का सारा कोड हटाकर इस प्रोजेक्ट की [`apps-script/Code.gs`](apps-script/Code.gs) का पूरा कोड कॉपी-पेस्ट करें।
3. बाएँ साइड में **Project Settings (⚙️)** पर जाएं और **"Show 'appsscript.json' manifest file in editor"** को ON करें।
4. `appsscript.json` में [`apps-script/appsscript.json`](apps-script/appsscript.json) का कंटेंट पेस्ट करें और Save (`Ctrl + S`) करें।
5. ऊपर function dropdown से **`setup`** चुनें और **Run** दबाएं।
   - पहली बार permissions मांगने पर **Review Permissions → अपना Google Account चुनें → Advanced → Go to ... (unsafe) → Allow** करें।
   - इससे Google Sheet में `Responses` टैब की headers अपने आप बन जाएंगी और Google Drive में `Training_Reports_Submissions` फ़ोल्डर बन जाएगा।

### Step 3: Apps Script को Web App के रूप में Deploy करें
1. ऊपर दाएँ कोने में **Deploy → New deployment** पर क्लिक करें।
2. Gear icon (Select type) पर क्लिक करके **Web app** चुनें।
3. ये settings रखें:
   - **Description**: `Training Report v1`
   - **Execute as**: `Me` (आपका Google Account)
   - **Who has access**: `Anyone`
4. **Deploy** दबाएं और मिला हुआ **Web app URL** (`https://script.google.com/macros/s/.../exec`) कॉपी कर लें।

> **टिप:** अगर आपके Google Workspace (institutional) account में `Anyone` विकल्प बंद हो या Drive public link share करने पर रोक हो, तो `Code.gs` में `SHARE_PDF_WITH_LINK: false` कर दें (फ़िर भी admin को Sheet में सारे links दिखेंगे)।

### Step 4: `config.js` में URL डालें
[`config.js`](config.js) खोलें और `APPS_SCRIPT_URL` में अपना deploy किया हुआ URL पेस्ट करें:

```js
APPS_SCRIPT_URL: "https://script.google.com/macros/s/YOUR_ACTUAL_DEPLOYMENT_ID/exec",
```

### Step 5: GitHub पर Push करें और GitHub Pages चालू करें
1. GitHub पर एक नया **Public** repository बनाएं (जैसे `training-report-portal`)।
2. इस फ़ोल्डर की फ़ाइलें push करें:
   ```bash
   git init
   git add .
   git commit -m "Initial online training report portal"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<repo-name>.git
   git push -u origin main
   ```
3. GitHub Repository में **Settings → Pages** खोलें।
4. **Source**: `Deploy from a branch`, Branch: `main`, Folder: `/ (root)` चुनकर **Save** दबाएं।
5. 1–2 मिनट में आपका ऑनलाइन लिंक तैयार हो जाएगा:
   ```
   https://<your-username>.github.io/<repo-name>/
   ```

---

## बाद में बदलाव कैसे करें?
- **फ़ॉर्म UI / प्रश्न / पदनाम बदलने के लिए**: `index.html`, `styles.css`, `app.js`, या `config.js` एडिट करके `git push` करें — GitHub Pages 1 मिनट में अपडेट हो जाएगा।
- **Apps Script (`Code.gs`) बदलने के लिए**: कोड सेव करने के बाद **Deploy → Manage deployments → Pencil icon (Edit) → Version: New version → Deploy** करें (इससे URL वही रहेगा)।

---

## सुरक्षा व सीमाएँ
- प्रति फ़ाइल अधिकतम आकार: **5 MB** (बड़ी मोबाइल फ़ोटो अपने आप compress होकर छोटी हो जाती हैं)।
- एक submission में कुल संलग्न फ़ाइल आकार: **15 MB**।
- **Draft Auto-Save**: अगर अधिकारी फ़ॉर्म भरते समय पेज refresh या नेटवर्क बंद कर दें, तो लिखा हुआ टेक्स्ट उसी डिवाइस में safe रहता है।
- **Concurrent Submissions**: `LockService` के कारण एक साथ कई अधिकारियों के सबमिट करने पर भी Google Sheet में कोई row overwrite नहीं होती।
