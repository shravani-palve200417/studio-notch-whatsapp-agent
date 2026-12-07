/**
 * Studio Notch lead sheet <-> WhatsApp bot.
 *
 * Paste this into the sheet: Extensions > Apps Script. Fill in the three settings,
 * run setup() once, then deploy as a web app and put its URL in the SHEET_WEBAPP_URL secret.
 */

// ---- Settings ---------------------------------------------------------------
// The notch-bot function's address, no trailing slash
const BOT_URL = 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot';
const BOT_SECRET = 'CHANGE-ME';              // must equal the bot's BOT_SECRET secret
const SHEET_NAME = '';                       // tab name; leave blank for the first tab

// Column headers the script looks for, first match wins. Add yours if they differ.
const COLUMNS = {
  name: ['full_name', 'full name', 'name'],
  phone: ['phone_number', 'phone number', 'phone', 'mobile', 'whatsapp', 'contact'],
  interest: ['interest', 'product', 'requirement', 'looking for', 'message', 'enquiry'],
  source: ['platform', 'source', 'ad_name', 'campaign_name'],
};
const TRACKING_HEADERS = ['Status', 'Interest', 'Budget', 'Timeline', 'Location', 'Chat summary', 'Next action'];
const MAX_PER_RUN = 20;
// -----------------------------------------------------------------------------

/** Run once by hand: adds the tracking columns and the triggers. */
function setup() {
  const sheet = getSheet_();
  TRACKING_HEADERS.forEach(function (header) { columnFor_(sheet, header, true); });

  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'sendNewLeads') ScriptApp.deleteTrigger(trigger);
  });
  // Rows added by Meta or an integration do not fire edit triggers reliably,
  // so a one-minute timer is the dependable path; onChange catches the rest sooner.
  ScriptApp.newTrigger('sendNewLeads').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('sendNewLeads').forSpreadsheet(SpreadsheetApp.getActive()).onChange().create();
}

/** Sends every row that has a phone number and an empty Status to the bot. */
function sendNewLeads() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;   // another run is already working
  try {
    const sheet = getSheet_();
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return;

    const statusCol = columnFor_(sheet, 'Status', true);
    const cols = {};
    Object.keys(COLUMNS).forEach(function (key) { cols[key] = findColumn_(sheet, COLUMNS[key]); });
    if (!cols.phone) throw new Error('No phone column found. Add its header to COLUMNS.phone.');

    const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getDisplayValues();
    let sent = 0;
    for (let i = 0; i < values.length && sent < MAX_PER_RUN; i++) {
      const row = values[i];
      const phone = row[cols.phone - 1];
      if (!phone || row[statusCol - 1]) continue;

      const response = UrlFetchApp.fetch(BOT_URL + '/leads/new', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'X-Bot-Secret': BOT_SECRET },
        payload: JSON.stringify({
          row: i + 2,
          phone: phone,
          name: cols.name ? row[cols.name - 1] : '',
          interest: cols.interest ? row[cols.interest - 1] : '',
          source: cols.source ? row[cols.source - 1] : '',
        }),
        muteHttpExceptions: true,
      });
      sent++;
      if (response.getResponseCode() !== 200) {
        // Leave Status blank so the next run retries; the bot ignores repeats of the same number.
        console.error('Bot returned ' + response.getResponseCode() + ': ' + response.getContentText());
        continue;
      }
      const result = JSON.parse(response.getContentText());
      sheet.getRange(i + 2, statusCol).setValue(result.status || 'Sent to bot');
    }
  } finally {
    lock.releaseLock();
  }
}

/** The bot posts here to write status, budget, summary and so on back to a row. */
function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  if (body.secret !== BOT_SECRET) return json_({ ok: false, error: 'bad secret' });

  const sheet = getSheet_();
  const row = Number(body.row);
  if (!row || row < 2 || row > sheet.getLastRow()) return json_({ ok: false, error: 'bad row' });

  Object.keys(body.fields || {}).forEach(function (header) {
    sheet.getRange(row, columnFor_(sheet, header, true)).setValue(body.fields[header]);
  });
  return json_({ ok: true });
}

function getSheet_() {
  const book = SpreadsheetApp.getActive();
  return SHEET_NAME ? book.getSheetByName(SHEET_NAME) : book.getSheets()[0];
}

function headers_(sheet) {
  const width = Math.max(sheet.getLastColumn(), 1);
  return sheet.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (h) {
    return String(h).trim().toLowerCase();
  });
}

/** 1-based column of the first candidate header present: exact match first, then "contains". */
function findColumn_(sheet, candidates) {
  const headers = headers_(sheet);
  for (let c = 0; c < candidates.length; c++) {
    const exact = headers.indexOf(candidates[c]);
    if (exact !== -1) return exact + 1;
  }
  for (let c = 0; c < candidates.length; c++) {
    for (let h = 0; h < headers.length; h++) {
      if (headers[h].indexOf(candidates[c]) !== -1) return h + 1;
    }
  }
  return 0;
}

/** 1-based column for an exact header, optionally creating it at the end. */
function columnFor_(sheet, header, create) {
  const index = headers_(sheet).indexOf(header.toLowerCase());
  if (index !== -1) return index + 1;
  if (!create) return 0;
  const column = sheet.getLastColumn() + 1;
  sheet.getRange(1, column).setValue(header);
  return column;
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
