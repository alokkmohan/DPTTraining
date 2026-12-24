# प्रशिक्षण रिपोर्ट (Training Report): Online Portal Setup

बेसिक एवं माध्यमिक शिक्षा (Basic & Secondary Education) के अधिकारियों द्वारा प्रशिक्षण उपरांत ऑनलाइन रिपोर्ट भरने के लिए **Google Workspace + Apps Script + GitHub Pages** पर आधारित complete system।

यह पोर्टल मूल फ़ाइल [Training_Report_Format.docx](Training_Report_Format.docx) के सभी सेक्शन (General Information, Sections 1-8, Action Plan Table, Photographs/Certificate/Documents Upload, Date & Digital Declaration Signature) को ऑनलाइन लाता है।

---

## मुख्य सुविधाएँ

- **होम पेज**: प्रशिक्षण की जानकारी (नाम, संस्थान, स्थान, अवधि, प्रकार) सुंदर कार्ड्स में; फिर प्रश्न, *"क्या आपने इस प्रशिक्षण में प्रतिभाग किया था?"*, "हाँ" चुनने पर ही फ़ॉर्म आगे बढ़ता है।
- **11-step wizard**: हर step पर अनिवार्य (mandatory) फ़ील्ड की जाँच, फ़ील्ड के नीचे ही त्रुटि संदेश, नीचे progress bar।
- **गुणवत्ता जाँच (नियम-आधारित)**: हर भाग में न्यूनतम शब्द; तीन-बिंदु वाले भागों (कौशल, व्यावहारिक उपयोग, अपेक्षित परिणाम) में केवल **1 बिंदु अनिवार्य**, बाकी वैकल्पिक। "ok", "test", "ठीक है", "asdf", "aaafi aadfi" जैसे उत्तर, दोहराए शब्द और प्रश्न की कॉपी रोके जाते हैं। पूरी रिपोर्ट की कुल शब्द-सीमा डिफ़ॉल्ट रूप से बंद है (`MIN_TOTAL_WORDS: 0`)। यही नियम सर्वर (`Code.gs`) पर भी दोबारा चलते हैं।
- **AI गुणवत्ता जाँच (Groq)**: सबमिट होते समय सर्वर पर AI देखता है कि उत्तर सार्थक और प्रशिक्षण से संबंधित हैं या नहीं। परिणाम केवल Google Sheet के AI कॉलम में दर्ज होता है, अधिकारी या Dashboard में नहीं दिखता। AI कभी भी रिपोर्ट को सबमिट होने से नहीं रोकता।
- **ड्राफ्ट कभी नहीं खोता**: टेक्स्ट, चुना हुआ step और संलग्न फ़ाइलें उसी डिवाइस में सेव रहती हैं, गलती से Back, Refresh या ब्राउज़र बंद होने पर भी वहीं से आगे भरें। मोबाइल/ब्राउज़र का Back बटन पिछले step पर ले जाता है।
- **मोबाइल-फ्रेंडली**: छोटी स्क्रीन पर कार्ययोजना तालिका कार्ड्स में बदल जाती है, बटन बड़े और नीचे fixed।
- **Admin Dashboard** (`admin.html`): लॉगिन करके सभी रिपोर्ट एक जगह, खोज, जनपद/संवर्ग/पदनाम/तिथि फ़िल्टर, जनपद-वार गिनती, हर रिपोर्ट का पूरा विवरण (Word फ़ाइल या Sheet खोले बिना), हर पंक्ति में PDF और Word बटन, Drive लिंक और CSV डाउनलोड।
- **AI मास्टर रिपोर्ट (Gemini)**: सभी रिपोर्ट को मिलाकर एक समेकित रिपोर्ट: सारांश, जनपद-वार मुख्य बिंदु, प्रमुख सीख, कार्ययोजनाएँ, लाभार्थी, सुझाव, अनुशंसाएँ और उल्लेखनीय उदाहरण, PDF और Word में। रोज़ सुबह लगभग 10 बजे नई रिपोर्ट आने पर अपने आप बनती है (trigger), और Dashboard के बटन से फ़िल्टर की गई रिपोर्ट से कभी भी बनाई जा सकती है। Gemini को अधिकारियों के नाम, ईमेल या मोबाइल नहीं भेजे जाते। सभी मास्टर रिपोर्ट Drive के `00_Master_Reports` फ़ोल्डर और Sheet के `Master_Reports` टैब में रहती हैं।
- **डुप्लीकेट से बचाव**: नेटवर्क की वजह से दोबारा सबमिट होने पर भी एक ही entry बनती है।

---

## फ़ाइल स्ट्रक्चर

```text
├── index.html                  # अधिकारियों का ऑनलाइन फ़ॉर्म (Hindi + English)
├── admin.html / admin.js       # Admin Dashboard (लॉगिन, सूची, फ़िल्टर, विवरण, CSV)
├── styles.css                  # Responsive UI + Admin + Official Print/PDF लेआउट
├── config.js                   # Apps Script URL, प्रशिक्षण विवरण, upload और गुणवत्ता नियम
├── app.js                      # Wizard, validation, ड्राफ्ट/फ़ाइल सेव, AI जाँच, submit
├── apps-script/
│   ├── Code.gs                 # Sheets + Drive + PDF/Word + Email + AI जाँच + Admin API
│   └── appsscript.json         # Apps Script manifest (Asia/Kolkata, scopes)
├── Training_Report_Format.docx # मूल संदर्भ प्रारूप
└── README.md                   # यह setup guide
```

---

## Pipeline कैसे काम करता है?

1. **GitHub Pages** पर फ़ॉर्म public link के रूप में host होता है, अधिकारी बिना Google login के भर सकते हैं।
2. अधिकारी Preview देखकर सबमिट करता है (Preview पर कोई AI परिणाम नहीं दिखता)।
3. सबमिट करने पर Apps Script:
   - नियम-आधारित और AI जाँच दोबारा करता है;
   - **Google Drive** में `Training_Reports_Submissions / YYYY-MM / Basic_या_Secondary_<नाम>_<ID>` फ़ोल्डर बनाकर फ़ोटो, प्रमाण-पत्र और दस्तावेज सेव करता है;
   - **Google Docs → PDF** (और Word .docx) रिपोर्ट बनाता है, PDF अधिकारी को ईमेल करता है;
   - **Google Sheet** (`Responses`) में पूरी entry, शब्द संख्या, AI परिणाम/स्कोर/टिप्पणी और सभी links दर्ज करता है।
4. Admin `admin.html` पर लॉगिन करके सब कुछ देख सकते हैं।

---

## Step-by-Step Deployment Guide

### Step 1: Google Sheet बनाएं
1. [Google Sheets](https://sheets.google.com) खोलें और एक नई Blank Sheet बनाएं (नाम: `Training Report Submissions`)।

### Step 2: Google Apps Script जोड़ें
1. Sheet में **Extensions → Apps Script** खोलें।
2. `Code.gs` का सारा कोड हटाकर [`apps-script/Code.gs`](apps-script/Code.gs) का पूरा कोड पेस्ट करें।
3. **Project Settings (⚙️)** → **"Show 'appsscript.json' manifest file in editor"** ON करें, और `appsscript.json` में [`apps-script/appsscript.json`](apps-script/appsscript.json) पेस्ट करके Save करें।

### Step 3: Script Properties (पासवर्ड और AI key) जोड़ें
ये गोपनीय मान **कभी भी** `config.js` या GitHub में न डालें, GitHub repo public है।

**Project Settings (⚙️) → Script Properties → Add script property**:

| Property | मान | किस लिए |
|---|---|---|
| `ADMIN_USERNAME` | जैसे `admin` | Admin Dashboard लॉगिन |
| `ADMIN_PASSWORD` | मज़बूत पासवर्ड (12+ अक्षर) | Admin Dashboard लॉगिन |
| `GROQ_API_KEY` | [console.groq.com/keys](https://console.groq.com/keys) से बनी key | AI गुणवत्ता जाँच |
| `GROQ_MODEL` | (वैकल्पिक) Groq model का नाम | डिफ़ॉल्ट model बदलने के लिए |
| `GEMINI_API_KEY` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) से बनी key | AI मास्टर रिपोर्ट |
| `GEMINI_MODEL` | (वैकल्पिक) Gemini model का नाम | अपने आप चुना गया नवीनतम Flash model बदलने के लिए |

- पासवर्ड बदलते ही सभी पुराने admin सत्र अपने आप समाप्त हो जाते हैं।
- 5 गलत लॉगिन प्रयासों के बाद 15 मिनट के लिए लॉगिन रुक जाता है।
- `TOKEN_SECRET` property script खुद बनाता है, उसे न बदलें, न किसी से साझा करें।

### Step 4: `setup` और `testAiReview` चलाएँ
1. Function dropdown से **`setup`** चुनें → **Run**। पहली बार permissions मांगने पर **Review Permissions → Account → Advanced → Go to ... → Allow** करें।
   - Sheet में `Responses` टैब की headers और Drive में `Training_Reports_Submissions` फ़ोल्डर बन जाएगा। पुरानी Sheet में नए कॉलम (मोबाइल, कुल शब्द, AI परिणाम...) अपने आप अंत में जुड़ जाते हैं।
2. **`testAiReview`** चलाएँ, Execution log में `"verdict": "reject"` दिखे तो AI जाँच ठीक काम कर रही है।
3. **दैनिक मास्टर रिपोर्ट का trigger (एक बार)**: बाईं ओर **Triggers (⏰) → Add Trigger** → function: `dailyMasterReport` → event source: **Time-driven** → type: **Day timer** → time: **10am to 11am** → **Save**। नई रिपोर्ट न आई हो तो उस दिन मास्टर रिपोर्ट नहीं बनती।

### Step 5: Web App Deploy करें
- **पहली बार**: **Deploy → New deployment → Web app**; Execute as: `Me`; Who has access: `Anyone` → **Deploy** → मिला URL `config.js` के `APPS_SCRIPT_URL` में डालें।
- **कोड बदलने के बाद (ज़रूरी)**: **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**। ऐसा न करने पर पुराना कोड ही चलता रहेगा। URL वही रहता है।
- जाँच: Web App URL ब्राउज़र में खोलें, `"version": "2.4.0"` और `features.aiReview: true`, `features.adminLogin: true`, `features.masterReport: true` दिखना चाहिए।

> **टिप:** Workspace account में `Anyone` विकल्प बंद हो या Drive public link पर रोक हो, तो `Code.gs` में `SHARE_PDF_WITH_LINK: false` कर दें (admin को सारे links फिर भी दिखेंगे)।

### Step 6: GitHub Pages
1. फ़ाइलें `main` branch पर push करें; **Settings → Pages → Deploy from a branch → main → / (root)**।
2. लिंक:
   - अधिकारियों के लिए: `https://<username>.github.io/<repo>/`
   - Admin के लिए: `https://<username>.github.io/<repo>/admin.html`

---

## बाद में बदलाव कैसे करें?
- **नई ट्रेनिंग के लिए**: `config.js` में `DEFAULT_TRAINING` (नाम, संस्थान, स्थान, तिथियाँ, प्रकार) बदलें। पुरानी ट्रेनिंग का ड्राफ्ट अपने आप नई ट्रेनिंग में नहीं आता।
- **शब्द-सीमा / गुणवत्ता नियम**: `config.js` → `QUALITY` और `Code.gs` → `CONFIG.QUALITY`, **दोनों में एक जैसे** मान रखें।
- **UI बदलाव** के बाद `index.html` / `admin.html` में `?v=14` को `?v=15` करें ताकि मोबाइल पर पुरानी cached फ़ाइलें न चलें।
- **AI जाँच बंद करनी हो**: `Code.gs` में `AI_REVIEW_ENABLED: false`। AI से अस्वीकृत रिपोर्ट को रोकना हो तो `AI_BLOCK_ON_REJECT: true` (डिफ़ॉल्ट `false`)।

---

## सुरक्षा व सीमाएँ
- प्रति फ़ाइल अधिकतम **5 MB**, एक submission में कुल **15 MB** (बड़ी फ़ोटो अपने आप compress होती हैं)।
- Sheet में लिखते समय `=`, `+`, `-`, `@` से शुरू होने वाला टेक्स्ट सादा टेक्स्ट बनाकर लिखा जाता है (formula injection से बचाव)।
- एक साथ कई अधिकारी सबमिट करें तो lock केवल फ़ोल्डर बनाने और Sheet में row जोड़ने के कुछ सेकंड के लिए लगता है।
- AI API calls की सीमा: `AI_MAX_CALLS_PER_HOUR` (डिफ़ॉल्ट 300/घंटा)। सीमा पार होने पर AI जाँच छोड़कर नियम-आधारित जाँच से काम चलता है।
- Admin Dashboard का सत्र 8 घंटे बाद या ब्राउज़र टैब बंद करने पर समाप्त होता है।
