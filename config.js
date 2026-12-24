/**
 * Training Report Online Form - Configuration
 *
 * Google Apps Script ko Web App ke roop me deploy karne ke baad
 * mila hua URL (https://script.google.com/macros/s/.../exec) niche paste karein.
 */
window.TRAINING_REPORT_CONFIG = {
  // Deployed Google Apps Script Web App URL (alok.mohan@educategirls.ngo)
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbwkgpGBqtjzKUwsA0qWH4Fp4wKIZPZMtBuUSxUkvyKe78InIrs6b7NkKpGAMlK56V59/exec",

  // Organization / Department branding (optional customization)
  DEPARTMENT_LABEL: "",
  REPORT_TITLE_HI: "प्रशिक्षण रिपोर्ट",
  REPORT_TITLE_EN: "TRAINING REPORT",
  REPORT_SUBTITLE:
    "प्रशिक्षण कार्यक्रम में प्रतिभाग करने वाले अधिकारियों द्वारा प्रशिक्षण उपरांत प्रस्तुत किया जाने वाला रिपोर्ट प्रारूप",

  // Upload limits (in MB)
  MAX_FILE_SIZE_MB: 5,
  MAX_TOTAL_UPLOAD_MB: 15,
  MAX_PHOTOS: 10,
  MAX_DOCS: 5,

  // Auto-compress camera images before uploading so submissions succeed reliably on mobile
  COMPRESS_IMAGES: true,
  IMAGE_MAX_DIMENSION: 1600,
  IMAGE_JPEG_QUALITY: 0.82,

  // Training shown on the home page (change here for future trainings)
  DEFAULT_TRAINING: {
    trainingName: "Officers Orientation Programme",
    organizingInstitute: "IIM Shillong",
    trainingLocation: "IIM Shillong, Umsawali Campus",
    startDate: "2026-12-15",
    endDate: "2026-12-20",
    trainingType: "आवासीय (Residential)"
  },

  // Quality rules (keep the same numbers in apps-script/Code.gs -> CONFIG.QUALITY)
  QUALITY: {
    // Minimum words across all written sections together
    MIN_TOTAL_WORDS: 180,
    // Minimum words per field
    MIN_WORDS: {
      objectives: 20,
      experience: 25,
      beneficiaries: 5,
      listItem: 3,
      actionActivity: 2,
      actionStrategy: 3,
      actionOutput: 2
    },
    // Minimum number of filled points / rows
    MIN_POINTS: {
      keySkills: 2,
      practicalApplication: 2,
      expectedOutcomes: 2,
      actionPlan: 1
    }
  },

  // AI quality review on the Preview screen (works once ANTHROPIC_API_KEY is set in Apps Script)
  AI_REVIEW_ENABLED: true,

  // Browser draft storage (text in localStorage, attachments in IndexedDB)
  DRAFT_STORAGE_KEY: "training_report_draft_v4",
  FILES_DB_NAME: "training_report_files_v1"
};
