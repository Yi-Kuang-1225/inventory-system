/**
 * 條碼庫存管理系統 - Google Apps Script (GAS) 後端 API
 *
 * 工作表結構（首次呼叫時會自動建立並設定格式）：
 * 1. 庫存總表：條碼 | 品名 | 分類 | 存放位置 | 目前庫存 | 備註 | 最後更新時間
 * 2. 異動紀錄：時間 | 條碼 | 品名 | 動作 | 異動數量 | 異動前 | 異動後 | 操作人 | 備註
 */

const SHEET_INVENTORY = '庫存總表';
const SHEET_LOGS = '異動紀錄';
const MAX_LOGS_RETURN = 200;

const INVENTORY_HEADERS = ['條碼', '品名', '分類', '存放位置', '目前庫存', '備註', '最後更新時間'];
const LOG_HEADERS = ['時間', '條碼', '品名', '動作', '異動數量', '異動前', '異動後', '操作人', '備註'];

/**
 * 處理 GET 請求（查詢庫存與異動紀錄）
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = params.action || 'init';

    if (action === 'ping') {
      return jsonResponse({ ok: true, message: 'pong', serverTime: formatNow_() });
    }

    if (action === 'list') {
      return jsonResponse({
        ok: true,
        data: {
          items: getAllInventory_(),
          serverTime: formatNow_()
        }
      });
    }

    if (action === 'logs') {
      const limit = Math.min(parseInt(params.limit, 10) || MAX_LOGS_RETURN, 500);
      return jsonResponse({
        ok: true,
        data: {
          logs: getRecentLogs_(limit),
          serverTime: formatNow_()
        }
      });
    }

    if (action === 'lookup') {
      const barcode = normalizeBarcode_(params.barcode);
      if (!barcode) throw new Error('請提供條碼');
      return jsonResponse({
        ok: true,
        data: lookupExternalBarcode_(barcode),
        serverTime: formatNow_()
      });
    }

    // 預設 action === 'init'：一次回傳庫存總表 + 最新異動紀錄
    return jsonResponse({
      ok: true,
      data: {
        items: getAllInventory_(),
        logs: getRecentLogs_(MAX_LOGS_RETURN),
        serverTime: formatNow_()
      }
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

/**
 * 處理 POST 請求（進貨、出貨、編輯商品資訊、刪除商品）
 * 前台使用 Content-Type: text/plain;charset=utf-8 傳送 JSON，以避開 CORS 預檢 (OPTIONS)
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    // 鎖定避免多人同時掃碼寫入造成覆蓋
    lock.waitLock(15000);

    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('缺少請求資料 (postData)');
    }

    const payload = JSON.parse(e.postData.contents);
    const action = payload.action;

    let result;
    switch (action) {
      case 'stock_in':
        result = handleStockChange_(payload, 'in');
        break;
      case 'stock_out':
        result = handleStockChange_(payload, 'out');
        break;
      case 'update_item':
        result = handleUpdateItem_(payload);
        break;
      case 'delete_item':
        result = handleDeleteItem_(payload);
        break;
      default:
        throw new Error('不支援的操作類型：' + action);
    }

    return jsonResponse({
      ok: true,
      data: result,
      serverTime: formatNow_()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {
      // 忽略尚未取得鎖時的釋放錯誤
    }
  }
}

/**
 * 進貨 (+N) 或 出貨 (-N)
 */
function handleStockChange_(payload, mode) {
  const barcode = normalizeBarcode_(payload.barcode);
  if (!barcode) throw new Error('請提供有效的條碼');

  const qty = Number(payload.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('數量必須為大於 0 的數字');
  }

  const operator = cleanText_(payload.operator) || '未填寫';
  const logNote = cleanText_(payload.logNote);
  const now = formatNow_();

  const invSheet = ensureSheet_(SHEET_INVENTORY, INVENTORY_HEADERS);
  const logSheet = ensureSheet_(SHEET_LOGS, LOG_HEADERS);

  const existing = findRowByBarcode_(invSheet, barcode);

  if (!existing) {
    if (mode === 'out') {
      throw new Error('查無此條碼商品，無法執行出貨：' + barcode);
    }

    const name = cleanText_(payload.name);
    if (!name) {
      throw new Error('新商品首次入庫請填寫「品名」');
    }

    const category = cleanText_(payload.category);
    const location = cleanText_(payload.location);
    const itemNote = cleanText_(payload.itemNote);

    const newRowIndex = invSheet.getLastRow() + 1;
    // 先將條碼儲存格設為純文字格式，避免前導 0 消失或變科學記號
    invSheet.getRange(newRowIndex, 1).setNumberFormat('@');
    invSheet.getRange(newRowIndex, 1, 1, INVENTORY_HEADERS.length).setValues([[
      barcode, name, category, location, qty, itemNote, now
    ]]);

    appendLog_(logSheet, {
      time: now,
      barcode: barcode,
      name: name,
      action: '新建並進貨',
      delta: qty,
      beforeQty: 0,
      afterQty: qty,
      operator: operator,
      note: logNote || itemNote
    });

    return {
      item: {
        barcode: barcode,
        name: name,
        category: category,
        location: location,
        quantity: qty,
        note: itemNote,
        updatedAt: now
      },
      isNew: true
    };
  }

  // 已存在商品
  const rowIndex = existing.rowIndex;
  const current = existing.item;
  const beforeQty = Number(current.quantity) || 0;
  const delta = mode === 'in' ? qty : -qty;
  const afterQty = beforeQty + delta;

  if (afterQty < 0 && !payload.allowNegative) {
    throw new Error('庫存不足（目前庫存：' + beforeQty + '，欲出貨：' + qty + '）');
  }

  // 若本次同時有更新分類/位置/備註/品名，也可一併更新
  const name = cleanText_(payload.name) || current.name;
  const category = payload.category !== undefined ? cleanText_(payload.category) : current.category;
  const location = payload.location !== undefined ? cleanText_(payload.location) : current.location;
  const itemNote = payload.itemNote !== undefined ? cleanText_(payload.itemNote) : current.note;

  invSheet.getRange(rowIndex, 1).setNumberFormat('@');
  invSheet.getRange(rowIndex, 1, 1, INVENTORY_HEADERS.length).setValues([[
    barcode, name, category, location, afterQty, itemNote, now
  ]]);

  appendLog_(logSheet, {
    time: now,
    barcode: barcode,
    name: name,
    action: mode === 'in' ? '進貨' : '出貨',
    delta: delta,
    beforeQty: beforeQty,
    afterQty: afterQty,
    operator: operator,
    note: logNote
  });

  return {
    item: {
      barcode: barcode,
      name: name,
      category: category,
      location: location,
      quantity: afterQty,
      note: itemNote,
      updatedAt: now
    },
    isNew: false
  };
}

/**
 * 修改商品基本資訊（品名、分類、存放位置、備註），不變更數量
 */
function handleUpdateItem_(payload) {
  const barcode = normalizeBarcode_(payload.barcode);
  if (!barcode) throw new Error('請提供條碼');

  const name = cleanText_(payload.name);
  if (!name) throw new Error('品名不可為空白');

  const operator = cleanText_(payload.operator) || '未填寫';
  const now = formatNow_();

  const invSheet = ensureSheet_(SHEET_INVENTORY, INVENTORY_HEADERS);
  const logSheet = ensureSheet_(SHEET_LOGS, LOG_HEADERS);

  const existing = findRowByBarcode_(invSheet, barcode);
  if (!existing) {
    throw new Error('找不到此條碼商品：' + barcode);
  }

  const category = cleanText_(payload.category);
  const location = cleanText_(payload.location);
  const itemNote = cleanText_(payload.note);
  const qty = Number(existing.item.quantity) || 0;

  invSheet.getRange(existing.rowIndex, 1).setNumberFormat('@');
  invSheet.getRange(existing.rowIndex, 1, 1, INVENTORY_HEADERS.length).setValues([[
    barcode, name, category, location, qty, itemNote, now
  ]]);

  appendLog_(logSheet, {
    time: now,
    barcode: barcode,
    name: name,
    action: '修改資訊',
    delta: 0,
    beforeQty: qty,
    afterQty: qty,
    operator: operator,
    note: cleanText_(payload.logNote) || '更新品名/分類/位置/備註'
  });

  return {
    item: {
      barcode: barcode,
      name: name,
      category: category,
      location: location,
      quantity: qty,
      note: itemNote,
      updatedAt: now
    }
  };
}

/**
 * 刪除商品（並寫入異動紀錄留底）
 */
function handleDeleteItem_(payload) {
  const barcode = normalizeBarcode_(payload.barcode);
  if (!barcode) throw new Error('請提供條碼');

  const operator = cleanText_(payload.operator) || '未填寫';
  const now = formatNow_();

  const invSheet = ensureSheet_(SHEET_INVENTORY, INVENTORY_HEADERS);
  const logSheet = ensureSheet_(SHEET_LOGS, LOG_HEADERS);

  const existing = findRowByBarcode_(invSheet, barcode);
  if (!existing) {
    throw new Error('找不到此條碼商品：' + barcode);
  }

  const item = existing.item;
  invSheet.deleteRow(existing.rowIndex);

  appendLog_(logSheet, {
    time: now,
    barcode: barcode,
    name: item.name,
    action: '刪除商品',
    delta: -item.quantity,
    beforeQty: item.quantity,
    afterQty: 0,
    operator: operator,
    note: cleanText_(payload.logNote) || '從庫存總表移除'
  });

  return { deletedBarcode: barcode };
}

/**
 * 讀取所有庫存
 */
function getAllInventory_() {
  const sheet = ensureSheet_(SHEET_INVENTORY, INVENTORY_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  // 用 getDisplayValues 確保條碼保留前導 0，數量則再轉 Number
  const values = sheet.getRange(2, 1, lastRow - 1, INVENTORY_HEADERS.length).getDisplayValues();
  const items = [];

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const barcode = normalizeBarcode_(row[0]);
    if (!barcode) continue;

    items.push({
      barcode: barcode,
      name: row[1] || '',
      category: row[2] || '',
      location: row[3] || '',
      quantity: Number(row[4]) || 0,
      note: row[5] || '',
      updatedAt: row[6] || ''
    });
  }

  return items;
}

/**
 * 讀取最新 N 筆異動紀錄（最新在前）
 */
function getRecentLogs_(limit) {
  const sheet = ensureSheet_(SHEET_LOGS, LOG_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const totalRows = lastRow - 1;
  const count = Math.min(totalRows, limit);
  const startRow = lastRow - count + 1;

  const values = sheet.getRange(startRow, 1, count, LOG_HEADERS.length).getDisplayValues();
  const logs = [];

  for (let i = values.length - 1; i >= 0; i--) {
    const row = values[i];
    logs.push({
      time: row[0] || '',
      barcode: normalizeBarcode_(row[1]),
      name: row[2] || '',
      action: row[3] || '',
      delta: Number(row[4]) || 0,
      beforeQty: Number(row[5]) || 0,
      afterQty: Number(row[6]) || 0,
      operator: row[7] || '',
      note: row[8] || ''
    });
  }

  return logs;
}

/**
 * 寫入一筆異動紀錄
 */
function appendLog_(logSheet, log) {
  const rowIndex = logSheet.getLastRow() + 1;
  logSheet.getRange(rowIndex, 2).setNumberFormat('@');
  logSheet.getRange(rowIndex, 1, 1, LOG_HEADERS.length).setValues([[
    log.time,
    log.barcode,
    log.name,
    log.action,
    log.delta,
    log.beforeQty,
    log.afterQty,
    log.operator,
    log.note || ''
  ]]);
}

/**
 * 依條碼尋找列號
 */
function findRowByBarcode_(sheet, barcode) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return null;

  const values = sheet.getRange(2, 1, lastRow - 1, INVENTORY_HEADERS.length).getDisplayValues();
  for (let i = 0; i < values.length; i++) {
    if (normalizeBarcode_(values[i][0]) === barcode) {
      return {
        rowIndex: i + 2,
        item: {
          barcode: normalizeBarcode_(values[i][0]),
          name: values[i][1] || '',
          category: values[i][2] || '',
          location: values[i][3] || '',
          quantity: Number(values[i][4]) || 0,
          note: values[i][5] || '',
          updatedAt: values[i][6] || ''
        }
      };
    }
  }
  return null;
}

/**
 * 確保工作表與表頭存在，並套用基本排版與條碼純文字格式
 */
function ensureSheet_(sheetName, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (sheet.getLastRow() === 0) {
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#1e293b');
    headerRange.setFontColor('#ffffff');
    sheet.setFrozenRows(1);

    // 條碼欄位整欄預設純文字格式
    const barcodeCol = sheetName === SHEET_INVENTORY ? 1 : 2;
    sheet.getRange(2, barcodeCol, 1000, 1).setNumberFormat('@');
  }

  return sheet;
}

/**
 * 伺服器端代理查詢外部條碼資料庫（避開瀏覽器 CORS 限制）
 * 主要查詢 UPCitemdb 免費試用版（每日限額 100 次，涵蓋美妝、日用品、3C 等全球商品）
 */
function lookupExternalBarcode_(barcode) {
  try {
    const url = 'https://api.upcitemdb.com/prod/trial/lookup?upc=' + encodeURIComponent(barcode);
    const resp = UrlFetchApp.fetch(url, {
      method: 'get',
      muteHttpExceptions: true,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'InventorySystem-GAS/1.0'
      }
    });

    if (resp.getResponseCode() === 200) {
      const json = JSON.parse(resp.getContentText());
      if (json && Array.isArray(json.items) && json.items.length > 0) {
        const item = json.items[0];
        const title = cleanText_(item.title);
        const brand = cleanText_(item.brand);
        const size = cleanText_(item.size);
        let name = title;
        if (brand && name && name.toLowerCase().indexOf(brand.toLowerCase()) === -1) {
          name = brand + ' ' + name;
        }
        if (size && name && name.toLowerCase().indexOf(size.toLowerCase()) === -1) {
          name = name + ' ' + size;
        }
        if (name) {
          return {
            found: true,
            name: name,
            brand: brand,
            category: cleanText_(item.category),
            source: 'UPCitemdb'
          };
        }
      }
    }
  } catch (err) {
    // 外部查詢失敗時回傳未找到，不影響正常盤點
    return { found: false, error: err.message || String(err) };
  }

  return { found: false };
}

/**
 * 手動初始化函式（可在 GAS 編輯器直接執行一次建立兩張工作表）
 */
function setupSheets() {
  ensureSheet_(SHEET_INVENTORY, INVENTORY_HEADERS);
  ensureSheet_(SHEET_LOGS, LOG_HEADERS);
}

function normalizeBarcode_(val) {
  return String(val == null ? '' : val).trim();
}

function cleanText_(val) {
  return String(val == null ? '' : val).trim();
}

function formatNow_() {
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || 'Asia/Taipei';
  return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
