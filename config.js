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
  DEPARTMENT_LABEL: "बेसिक एवं माध्यमिक शिक्षा प्रशिक्षण प्रतिवेदन प्रणाली",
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

  // Prefilled training details (change here for future trainings; leave "" to keep blank)
  DEFAULT_TRAINING: {
    trainingName: "Officers Orientation Programme",
    organizingInstitute: "IIM Shillong",
    trainingLocation: "IIM Shillong, Umsawali Campus",
    startDate: "2026-12-15",
    endDate: "2026-12-20",
    trainingType: "आवासीय (Residential)"
  },

  // Set true to make prefilled training fields read-only so participants cannot accidentally alter them
  LOCK_PREFILLED: true,

  // LocalStorage draft key
  DRAFT_STORAGE_KEY: "training_report_draft_v2"
};
