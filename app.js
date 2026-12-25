(() => {
  'use strict';

  const STORAGE_KEYS = {
    GAS_URL: 'inv_gas_api_url',
    OPERATOR: 'inv_operator_name',
    PREFS: 'inv_user_prefs',
    DEMO_ITEMS: 'inv_demo_items_v1',
    DEMO_LOGS: 'inv_demo_logs_v1'
  };

  const DEFAULT_DEMO_ITEMS = [
    {
      barcode: '4710088412345',
      name: '示範商品｜純水 600ml',
      category: '飲料',
      location: 'A1 貨架',
      quantity: 24,
      note: '24瓶/箱，此為本機示範資料',
      updatedAt: formatNow()
    },
    {
      barcode: '4901777289123',
      name: '示範商品｜無糖綠茶 500ml',
      category: '飲料',
      location: 'A2 貨架',
      quantity: 12,
      note: '冷藏區備貨',
      updatedAt: formatNow()
    },
    {
      barcode: 'QR-OFFICE-A4-01',
      name: '示範商品｜A4 影印紙 70磅',
      category: '文具耗材',
      location: 'B1 儲藏室',
      quantity: 0,
      note: '需補貨',
      updatedAt: formatNow()
    }
  ];

  const state = {
    gasUrl: '',
    isDemo: true,
    operator: '',
    prefs: {
      beep: true,
      vibrate: true,
      autoPause: true
    },
    items: [],
    logs: [],
    activeTab: 'scan',
    currentBarcode: '',
    currentMode: 'in', // 'in' | 'out'
    scanner: null,
    isCameraRunning: false,
    torchOn: false,
    lastScanText: '',
    lastScanTime: 0,
    isSubmitting: false
  };

  const els = {};

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    cacheDom();
    loadConfigAndPrefs();
    bindEvents();
    renderPrefs();
    loadInitialData();
  }

  function cacheDom() {
    const ids = [
      'appTitle', 'connectionBadge', 'lastSyncText', 'btnSync',
      'demoBanner', 'btnBannerSetup', 'demoToolsCard',
      'btnToggleCamera', 'btnStartCameraBig', 'btnTorch',
      'scannerPlaceholder', 'fileScanInput', 'manualBarcodeForm',
      'barcodeInput', 'btnNoBarcodeAdd', 'scanResultContainer',
      'statTotalItems', 'statTotalQty', 'statZeroItems',
      'invSearchInput', 'invCategoryFilter', 'invLocationFilter',
      'invSortSelect', 'invResultCount', 'btnAddManualItem', 'btnExportCsv', 'inventoryList',
      'logSearchInput', 'logActionFilter', 'logResultCount', 'btnRefreshLogs', 'logsList',
      'settingsForm', 'gasUrlInput', 'operatorInput', 'btnUseDemoMode', 'btnResetDemo',
      'prefBeep', 'prefVibrate', 'prefAutoPause',
      'editModal', 'btnCloseEditModal', 'btnCancelEdit', 'btnDeleteItem',
      'editItemForm', 'editBarcode', 'editBarcodeDisplay', 'editName',
      'editCategory', 'editLocation', 'editNote',
      'categoryDatalist', 'locationDatalist', 'toast'
    ];
    ids.forEach((id) => {
      els[id] = document.getElementById(id);
    });
    els.tabBtns = Array.from(document.querySelectorAll('.tab-btn'));
    els.tabPanels = Array.from(document.querySelectorAll('.tab-panel'));
  }

  function loadConfigAndPrefs() {
    const cfg = window.APP_CONFIG || {};
    if (cfg.APP_TITLE) {
      document.title = cfg.APP_TITLE;
      els.appTitle.textContent = cfg.APP_TITLE;
    }

    const savedUrl = localStorage.getItem(STORAGE_KEYS.GAS_URL);
    // 若使用者明確設定過網址（含空字串代表手動切換示範模式），優先採用；否則讀取 config.js
    const resolvedUrl = savedUrl !== null ? savedUrl.trim() : String(cfg.GAS_API_URL || '').trim();
    state.gasUrl = resolvedUrl;
    state.isDemo = !resolvedUrl;

    state.operator = localStorage.getItem(STORAGE_KEYS.OPERATOR) || '';

    try {
      const savedPrefs = JSON.parse(localStorage.getItem(STORAGE_KEYS.PREFS) || '{}');
      state.prefs = { ...state.prefs, ...savedPrefs };
    } catch (_) {
      // ignore invalid JSON
    }

    els.gasUrlInput.value = state.gasUrl;
    els.operatorInput.value = state.operator;
    updateConnectionUI();
  }

  function renderPrefs() {
    els.prefBeep.checked = !!state.prefs.beep;
    els.prefVibrate.checked = !!state.prefs.vibrate;
    els.prefAutoPause.checked = !!state.prefs.autoPause;
  }

  function bindEvents() {
    // 分頁切換
    els.tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    els.btnBannerSetup.addEventListener('click', () => switchTab('settings'));
    els.btnSync.addEventListener('click', () => syncFromServer(true));

    // 相機控制
    els.btnToggleCamera.addEventListener('click', toggleCamera);
    els.btnStartCameraBig.addEventListener('click', startCamera);
    els.btnTorch.addEventListener('click', toggleTorch);
    els.fileScanInput.addEventListener('change', handleFileScan);

    // 手動條碼查詢
    els.manualBarcodeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = els.barcodeInput.value.trim();
      if (!code) {
        showToast('請先輸入或掃描條碼', 'error');
        return;
      }
      selectBarcode(code);
    });

    // 無條碼快速入庫（生鮮 / 散裝 / 剩菜）
    els.btnNoBarcodeAdd.addEventListener('click', startNoBarcodeEntry);

    // 庫存查詢篩選
    els.invSearchInput.addEventListener('input', renderInventory);
    els.invCategoryFilter.addEventListener('change', renderInventory);
    els.invLocationFilter.addEventListener('change', renderInventory);
    els.invSortSelect.addEventListener('change', renderInventory);
    els.btnExportCsv.addEventListener('click', exportInventoryCsv);
    els.btnAddManualItem.addEventListener('click', () => {
      switchTab('scan');
      startNoBarcodeEntry();
    });

    // 異動紀錄篩選
    els.logSearchInput.addEventListener('input', renderLogs);
    els.logActionFilter.addEventListener('change', renderLogs);
    els.btnRefreshLogs.addEventListener('click', () => syncFromServer(true));

    // 設定表單
    els.settingsForm.addEventListener('submit', handleSaveSettings);
    els.btnUseDemoMode.addEventListener('click', switchToDemoMode);
    els.btnResetDemo.addEventListener('click', resetDemoData);

    [els.prefBeep, els.prefVibrate, els.prefAutoPause].forEach((input) => {
      input.addEventListener('change', () => {
        state.prefs = {
          beep: els.prefBeep.checked,
          vibrate: els.prefVibrate.checked,
          autoPause: els.prefAutoPause.checked
        };
        localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(state.prefs));
      });
    });

    // 編輯 Modal
    els.btnCloseEditModal.addEventListener('click', closeEditModal);
    els.btnCancelEdit.addEventListener('click', closeEditModal);
    els.editModal.addEventListener('click', (e) => {
      if (e.target === els.editModal) closeEditModal();
    });
    els.editItemForm.addEventListener('submit', handleEditItemSubmit);
    els.btnDeleteItem.addEventListener('click', handleDeleteItem);
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    els.tabBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    els.tabPanels.forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });

    // 離開掃碼分頁時自動關閉相機省電
    if (tabName !== 'scan' && state.isCameraRunning) {
      stopCamera();
    }
  }

  function updateConnectionUI(statusOverride) {
    const badge = els.connectionBadge;
    badge.classList.remove('online', 'demo', 'error');

    if (statusOverride === 'error') {
      badge.classList.add('error');
      badge.textContent = '連線失敗';
    } else if (state.isDemo) {
      badge.classList.add('demo');
      badge.textContent = '本機示範模式';
    } else {
      badge.classList.add('online');
      badge.textContent = 'GAS 已連線';
    }

    els.demoBanner.classList.toggle('hidden', !state.isDemo);
    els.demoToolsCard.classList.toggle('hidden', !state.isDemo);
  }

  // ==================== 資料同步 (GAS / Demo) ====================
  async function loadInitialData() {
    if (state.isDemo) {
      loadDemoStorage();
      refreshAllViews();
      els.lastSyncText.textContent = '本機資料';
      return;
    }
    await syncFromServer(false);
  }

  async function syncFromServer(showNotice) {
    if (state.isDemo) {
      loadDemoStorage();
      refreshAllViews();
      if (showNotice) showToast('已重新載入本機示範資料');
      return;
    }

    els.btnSync.classList.add('spinning');
    try {
      const res = await gasGet('init');
      state.items = Array.isArray(res.data?.items) ? res.data.items : [];
      state.logs = Array.isArray(res.data?.logs) ? res.data.logs : [];
      updateConnectionUI();
      els.lastSyncText.textContent = '更新 ' + (res.data?.serverTime || formatNow()).slice(11, 19);
      refreshAllViews();
      if (state.currentBarcode) {
        renderScanResult(state.currentBarcode);
      }
      if (showNotice) showToast('已同步最新庫存資料', 'success');
    } catch (err) {
      console.error(err);
      updateConnectionUI('error');
      showToast('無法連線至 GAS：' + err.message, 'error');
    } finally {
      els.btnSync.classList.remove('spinning');
    }
  }

  async function gasGet(action, extraParams = {}) {
    const sep = state.gasUrl.includes('?') ? '&' : '?';
    const qs = new URLSearchParams({ action, ...extraParams, _t: String(Date.now()) }).toString();
    const url = `${state.gasUrl}${sep}${qs}`;
    const resp = await fetch(url, { method: 'GET', redirect: 'follow' });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = await resp.json();
    if (!json.ok) {
      throw new Error(json.error || 'GAS 回傳錯誤');
    }
    return json;
  }

  async function gasPost(payload) {
    // 使用 text/plain;charset=utf-8 避開瀏覽器 CORS OPTIONS 預檢請求
    const resp = await fetch(state.gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = await resp.json();
    if (!json.ok) {
      throw new Error(json.error || '操作失敗');
    }
    return json;
  }

  // ==================== 本機示範模式資料層 ====================
  function loadDemoStorage() {
    try {
      const rawItems = localStorage.getItem(STORAGE_KEYS.DEMO_ITEMS);
      const rawLogs = localStorage.getItem(STORAGE_KEYS.DEMO_LOGS);
      state.items = rawItems ? JSON.parse(rawItems) : JSON.parse(JSON.stringify(DEFAULT_DEMO_ITEMS));
      state.logs = rawLogs ? JSON.parse(rawLogs) : [];
    } catch (_) {
      state.items = JSON.parse(JSON.stringify(DEFAULT_DEMO_ITEMS));
      state.logs = [];
    }
    saveDemoStorage();
  }

  function saveDemoStorage() {
    localStorage.setItem(STORAGE_KEYS.DEMO_ITEMS, JSON.stringify(state.items));
    localStorage.setItem(STORAGE_KEYS.DEMO_LOGS, JSON.stringify(state.logs));
  }

  function demoExecute(payload) {
    const now = formatNow();
    const barcode = String(payload.barcode || '').trim();
    const operator = String(payload.operator || '').trim() || '未填寫';
    const idx = state.items.findIndex((x) => x.barcode === barcode);

    if (payload.action === 'stock_in' || payload.action === 'stock_out') {
      const qty = Number(payload.quantity);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('數量必須大於 0');
      const mode = payload.action === 'stock_in' ? 'in' : 'out';

      if (idx === -1) {
        if (mode === 'out') throw new Error('查無此條碼商品，無法出貨');
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('請輸入品名');
        const newItem = {
          barcode,
          name,
          category: String(payload.category || '').trim(),
          location: String(payload.location || '').trim(),
          quantity: qty,
          note: String(payload.itemNote || '').trim(),
          updatedAt: now
        };
        state.items.unshift(newItem);
        state.logs.unshift({
          time: now,
          barcode,
          name,
          action: '新建並進貨',
          delta: qty,
          beforeQty: 0,
          afterQty: qty,
          operator,
          note: payload.logNote || newItem.note
        });
        saveDemoStorage();
        return { data: { item: newItem, isNew: true } };
      }

      const item = state.items[idx];
      const beforeQty = Number(item.quantity) || 0;
      const delta = mode === 'in' ? qty : -qty;
      const afterQty = beforeQty + delta;
      if (afterQty < 0 && !payload.allowNegative) {
        throw new Error(`庫存不足（目前：${beforeQty}，欲出貨：${qty}）`);
      }

      const updated = {
        ...item,
        quantity: afterQty,
        updatedAt: now
      };
      state.items[idx] = updated;
      state.logs.unshift({
        time: now,
        barcode,
        name: updated.name,
        action: mode === 'in' ? '進貨' : '出貨',
        delta,
        beforeQty,
        afterQty,
        operator,
        note: String(payload.logNote || '').trim()
      });
      saveDemoStorage();
      return { data: { item: updated, isNew: false } };
    }

    if (payload.action === 'update_item') {
      if (idx === -1) throw new Error('找不到此商品');
      const item = state.items[idx];
      const updated = {
        ...item,
        name: String(payload.name || '').trim(),
        category: String(payload.category || '').trim(),
        location: String(payload.location || '').trim(),
        note: String(payload.note || '').trim(),
        updatedAt: now
      };
      state.items[idx] = updated;
      state.logs.unshift({
        time: now,
        barcode,
        name: updated.name,
        action: '修改資訊',
        delta: 0,
        beforeQty: updated.quantity,
        afterQty: updated.quantity,
        operator,
        note: '更新商品基本資訊'
      });
      saveDemoStorage();
      return { data: { item: updated } };
    }

    if (payload.action === 'delete_item') {
      if (idx === -1) throw new Error('找不到此商品');
      const [removed] = state.items.splice(idx, 1);
      state.logs.unshift({
        time: now,
        barcode,
        name: removed.name,
        action: '刪除商品',
        delta: -removed.quantity,
        beforeQty: removed.quantity,
        afterQty: 0,
        operator,
        note: '從庫存總表移除'
      });
      saveDemoStorage();
      return { data: { deletedBarcode: barcode } };
    }

    throw new Error('不支援的操作');
  }

  async function executeMutation(payload) {
    if (state.isDemo) {
      return demoExecute(payload);
    }
    const res = await gasPost(payload);
    // 操作成功後順便刷新本地資料保持與試算表一致
    await syncFromServer(false);
    return res;
  }

  // ==================== 相機條碼掃描 (html5-qrcode) ====================
  function getSupportedFormats() {
    if (typeof Html5QrcodeSupportedFormats === 'undefined') return undefined;
    const F = Html5QrcodeSupportedFormats;
    return [
      F.EAN_13,
      F.EAN_8,
      F.UPC_A,
      F.UPC_E,
      F.CODE_128,
      F.CODE_39,
      F.ITF,
      F.CODABAR,
      F.QR_CODE,
      F.DATA_MATRIX
    ].filter((v) => v !== undefined);
  }

  function ensureScannerInstance() {
    if (typeof Html5Qrcode === 'undefined') {
      throw new Error('掃碼函式庫尚未載入完成，請確認網路連線後重新整理頁面');
    }
    if (!state.scanner) {
      const formats = getSupportedFormats();
      state.scanner = new Html5Qrcode('reader', {
        formatsToSupport: formats,
        experimentalFeatures: {
          useBarCodeDetectorIfSupported: true
        },
        verbose: false
      });
    }
    return state.scanner;
  }

  async function toggleCamera() {
    if (state.isCameraRunning) {
      await stopCamera();
    } else {
      await startCamera();
    }
  }

  async function startCamera() {
    if (state.isCameraRunning) return;

    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      showToast('瀏覽器規定必須在 HTTPS 網址下才能開啟相機（請使用 GitHub Pages 開啟）', 'error');
      return;
    }

    try {
      const scanner = ensureScannerInstance();
      els.scannerPlaceholder.classList.add('hidden');
      els.btnToggleCamera.disabled = true;
      els.btnToggleCamera.textContent = '啟動中...';

      // 一維條碼使用寬矩形掃描框辨識速度最快，同時也相容 QR Code
      const qrboxFn = (viewfinderWidth, viewfinderHeight) => {
        const width = Math.min(Math.floor(viewfinderWidth * 0.82), 340);
        const height = Math.min(Math.floor(viewfinderHeight * 0.48), 180);
        return { width: Math.max(width, 200), height: Math.max(height, 120) };
      };

      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 12,
          qrbox: qrboxFn,
          aspectRatio: 1.5
        },
        onBarcodeScanned,
        () => {
          // 每一幀未掃到條碼時的靜默回呼
        }
      );

      state.isCameraRunning = true;
      state.torchOn = false;
      els.btnToggleCamera.textContent = '關閉相機';
      els.btnToggleCamera.classList.remove('btn-primary');
      els.btnToggleCamera.classList.add('btn-secondary');
      checkTorchSupport();
    } catch (err) {
      console.error(err);
      els.scannerPlaceholder.classList.remove('hidden');
      els.btnToggleCamera.textContent = '開啟相機';
      showToast('無法開啟相機：' + (err?.message || '請確認已允許瀏覽器使用相機權限'), 'error');
    } finally {
      els.btnToggleCamera.disabled = false;
    }
  }

  async function stopCamera() {
    if (!state.scanner || !state.isCameraRunning) return;
    try {
      await state.scanner.stop();
      await state.scanner.clear();
    } catch (_) {
      // ignore stop errors
    } finally {
      state.scanner = null;
      state.isCameraRunning = false;
      state.torchOn = false;
      els.btnTorch.classList.add('hidden');
      els.btnTorch.textContent = '🔦 手電筒';
      els.scannerPlaceholder.classList.remove('hidden');
      els.btnToggleCamera.textContent = '開啟相機';
      els.btnToggleCamera.classList.add('btn-primary');
      els.btnToggleCamera.classList.remove('btn-secondary');
    }
  }

  function checkTorchSupport() {
    try {
      const caps = state.scanner?.getRunningTrackCameraCapabilities?.();
      if (caps && caps.torchFeature && caps.torchFeature().isSupported()) {
        els.btnTorch.classList.remove('hidden');
      } else {
        els.btnTorch.classList.add('hidden');
      }
    } catch (_) {
      els.btnTorch.classList.add('hidden');
    }
  }

  async function toggleTorch() {
    try {
      const caps = state.scanner?.getRunningTrackCameraCapabilities?.();
      if (!caps || !caps.torchFeature) return;
      state.torchOn = !state.torchOn;
      await caps.torchFeature().apply(state.torchOn);
      els.btnTorch.textContent = state.torchOn ? '🔦 關閉燈光' : '🔦 手電筒';
    } catch (err) {
      showToast('此裝置不支援切換手電筒', 'error');
    }
  }

  async function handleFileScan(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      if (state.isCameraRunning) await stopCamera();
      const scanner = ensureScannerInstance();
      const decodedText = await scanner.scanFile(file, false);
      try { await scanner.clear(); } catch (_) {}
      state.scanner = null;
      onBarcodeScanned(decodedText);
    } catch (_) {
      state.scanner = null;
      showToast('照片中無法辨識條碼或 QR Code，請對焦清楚後重試', 'error');
    }
  }

  function onBarcodeScanned(decodedText) {
    const code = String(decodedText || '').trim();
    if (!code) return;

    const now = Date.now();
    // 1.5 秒防重複觸發
    if (code === state.lastScanText && now - state.lastScanTime < 1500) {
      return;
    }
    state.lastScanText = code;
    state.lastScanTime = now;

    playFeedback();
    els.barcodeInput.value = code;
    selectBarcode(code);

    if (state.prefs.autoPause && state.isCameraRunning) {
      stopCamera();
    }
  }

  function playFeedback() {
    if (state.prefs.vibrate && navigator.vibrate) {
      navigator.vibrate(90);
    }
    if (state.prefs.beep) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 1480;
        gain.gain.value = 0.12;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        setTimeout(() => {
          osc.stop();
          ctx.close();
        }, 90);
      } catch (_) {
        // 忽略瀏覽器音效自動播放限制
      }
    }
  }

  // ==================== 掃碼結果 & 出入庫表單 ====================
  function generateNoBarcodeId() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const prefix = `NC-${pad(d.getMonth() + 1)}${pad(d.getDate())}-`;
    const existingSet = new Set(state.items.map((x) => x.barcode));
    let seq = 1;
    while (existingSet.has(`${prefix}${pad(seq)}`)) {
      seq += 1;
    }
    return `${prefix}${pad(seq)}`;
  }

  function startNoBarcodeEntry() {
    if (state.isCameraRunning) {
      stopCamera();
    }
    const generatedCode = generateNoBarcodeId();
    state.currentBarcode = generatedCode;
    state.currentMode = 'in';
    els.barcodeInput.value = generatedCode;
    els.scanResultContainer.classList.remove('hidden');
    renderNewProductCard(generatedCode, { isNoBarcode: true });
    els.scanResultContainer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setTimeout(() => {
      document.getElementById('newName')?.focus();
    }, 80);
  }

  function selectBarcode(barcode) {
    state.currentBarcode = barcode;
    state.currentMode = 'in';
    els.barcodeInput.value = barcode;
    renderScanResult(barcode);
    els.scanResultContainer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function renderScanResult(barcode) {
    const item = state.items.find((x) => x.barcode === barcode);
    els.scanResultContainer.classList.remove('hidden');

    if (item) {
      renderExistingProductCard(item);
    } else {
      renderNewProductCard(barcode);
    }
  }

  function renderExistingProductCard(item) {
    const isIn = state.currentMode === 'in';
    const qtyZeroClass = item.quantity <= 0 ? 'zero' : '';

    els.scanResultContainer.innerHTML = `
      <div class="card">
        <div class="product-hero">
          <div style="min-width:0;flex:1;">
            <span class="barcode-pill">${escapeHtml(item.barcode)}</span>
            <h3 class="product-name">${escapeHtml(item.name)}</h3>
            <div class="tags-row">
              ${item.category ? `<span class="tag">${escapeHtml(item.category)}</span>` : ''}
              ${item.location ? `<span class="tag location">📍 ${escapeHtml(item.location)}</span>` : ''}
            </div>
            ${item.note ? `<p class="muted-text" style="margin:6px 0 0;">備註：${escapeHtml(item.note)}</p>` : ''}
          </div>
          <div class="stock-box">
            <span class="stock-box-label">目前庫存</span>
            <span class="stock-box-value ${qtyZeroClass}">${item.quantity}</span>
          </div>
        </div>

        <div class="mode-switch">
          <button type="button" id="btnModeIn" class="mode-btn ${isIn ? 'active-in' : ''}">＋ 進貨入庫</button>
          <button type="button" id="btnModeOut" class="mode-btn ${!isIn ? 'active-out' : ''}">－ 出貨領用</button>
        </div>

        <form id="stockActionForm" class="form-stack">
          <div class="field">
            <label for="actionQtyInput">${isIn ? '進貨數量' : '出貨數量'}</label>
            <div class="qty-stepper">
              <button type="button" id="btnQtyMinus">−</button>
              <input id="actionQtyInput" type="number" min="1" step="1" value="1" required />
              <button type="button" id="btnQtyPlus">＋</button>
            </div>
            <div class="quick-qty-row">
              <button type="button" class="chip-btn" data-add="1">+1</button>
              <button type="button" class="chip-btn" data-add="5">+5</button>
              <button type="button" class="chip-btn" data-add="10">+10</button>
              ${!isIn && item.quantity > 0 ? `<button type="button" class="chip-btn" id="btnQtyClearAll">全部出清 (${item.quantity})</button>` : `<button type="button" class="chip-btn" data-add="24">+24</button>`}
            </div>
          </div>

          <div id="stockPreviewBar" class="preview-bar"></div>

          <div class="field">
            <label for="actionLogNote">異動備註（選填）</label>
            <input id="actionLogNote" type="text" placeholder="例：廠商進貨、門市出貨、損耗..." />
          </div>

          <button id="btnSubmitStock" type="submit" class="btn btn-block ${isIn ? 'btn-green' : 'btn-red'}">
            ${isIn ? '確認進貨 ＋1' : '確認出貨 －1'}
          </button>

          <div class="form-actions" style="justify-content:space-between;">
            <button type="button" id="btnEditCurrent" class="btn btn-secondary btn-sm">編輯商品資訊</button>
            <button type="button" id="btnScanNext" class="btn btn-secondary btn-sm">📷 續掃下一件</button>
          </div>
        </form>
      </div>
    `;

    const qtyInput = document.getElementById('actionQtyInput');
    const previewBar = document.getElementById('stockPreviewBar');
    const submitBtn = document.getElementById('btnSubmitStock');

    const updatePreview = () => {
      const qty = Math.max(0, parseInt(qtyInput.value, 10) || 0);
      const after = state.currentMode === 'in' ? item.quantity + qty : item.quantity - qty;
      const isNegative = after < 0;

      previewBar.classList.toggle('danger', isNegative);
      previewBar.innerHTML = isNegative
        ? `<span>⚠️ 庫存不足！</span><strong>${item.quantity} → ${after}</strong>`
        : `<span>異動後預估庫存</span><strong>${item.quantity} → ${after}</strong>`;

      submitBtn.textContent = state.currentMode === 'in'
        ? `確認進貨 ＋${qty}`
        : `確認出貨 －${qty}`;
    };

    updatePreview();

    document.getElementById('btnModeIn').addEventListener('click', () => {
      state.currentMode = 'in';
      renderExistingProductCard(item);
    });
    document.getElementById('btnModeOut').addEventListener('click', () => {
      state.currentMode = 'out';
      renderExistingProductCard(item);
    });

    document.getElementById('btnQtyMinus').addEventListener('click', () => {
      qtyInput.value = Math.max(1, (parseInt(qtyInput.value, 10) || 1) - 1);
      updatePreview();
    });
    document.getElementById('btnQtyPlus').addEventListener('click', () => {
      qtyInput.value = (parseInt(qtyInput.value, 10) || 0) + 1;
      updatePreview();
    });
    qtyInput.addEventListener('input', updatePreview);

    els.scanResultContainer.querySelectorAll('.chip-btn[data-add]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const add = parseInt(chip.dataset.add, 10) || 0;
        qtyInput.value = (parseInt(qtyInput.value, 10) || 0) + add;
        updatePreview();
      });
    });

    document.getElementById('btnQtyClearAll')?.addEventListener('click', () => {
      qtyInput.value = item.quantity;
      updatePreview();
    });

    document.getElementById('btnEditCurrent').addEventListener('click', () => openEditModal(item));
    document.getElementById('btnScanNext').addEventListener('click', () => {
      els.barcodeInput.value = '';
      state.currentBarcode = '';
      els.scanResultContainer.classList.add('hidden');
      startCamera();
    });

    document.getElementById('stockActionForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.isSubmitting) return;

      const qty = parseInt(qtyInput.value, 10);
      if (!Number.isFinite(qty) || qty <= 0) {
        showToast('請輸入大於 0 的數量', 'error');
        return;
      }

      const mode = state.currentMode;
      if (mode === 'out' && qty > item.quantity) {
        const allow = confirm(`目前庫存僅剩 ${item.quantity}，確定仍要出貨 ${qty}（庫存將變為負數）嗎？`);
        if (!allow) return;
      }

      state.isSubmitting = true;
      submitBtn.disabled = true;
      submitBtn.textContent = '儲存中...';

      try {
        await executeMutation({
          action: mode === 'in' ? 'stock_in' : 'stock_out',
          barcode: item.barcode,
          quantity: qty,
          operator: state.operator,
          logNote: document.getElementById('actionLogNote').value.trim(),
          allowNegative: mode === 'out' && qty > item.quantity
        });
        refreshAllViews();
        renderScanResult(item.barcode);
        showToast(`${item.name} ${mode === 'in' ? '進貨 +' : '出貨 -'}${qty} 完成！`, 'success');
      } catch (err) {
        showToast(err.message || '寫入失敗', 'error');
        submitBtn.disabled = false;
        updatePreview();
      } finally {
        state.isSubmitting = false;
      }
    });
  }

  function renderNewProductCard(barcode, options = {}) {
    const isNoBarcode = !!options.isNoBarcode || /^NC-\d{4}-\d+$/i.test(barcode);
    const looksLikeRetailBarcode = !isNoBarcode && /^\d{8,14}$/.test(barcode);
    const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(barcode)}`;

    const quickCategories = ['生鮮蔬果', '肉類海鮮', '蛋奶乳品', '剩菜熟食', '冷凍食品', '飲料', '化妝保養'];
    const quickLocations = ['冰箱-冷藏', '冰箱-冷凍', '冰箱-蔬果室', '冰箱-門邊', '化妝台', '儲藏室'];

    els.scanResultContainer.innerHTML = `
      <div class="card">
        <div class="tags-row" style="margin-top:0;margin-bottom:6px;">
          ${isNoBarcode
            ? `<span class="tag nocode-badge">🥬 無條碼快速入庫</span>`
            : `<span class="tag new-badge">✨ 尚未建檔的新條碼</span>`}
          <span class="barcode-pill">${escapeHtml(barcode)}</span>
        </div>
        <h3 class="card-title" style="margin-top:4px;">${isNoBarcode ? '建立無條碼食材 / 物品並入庫' : '建立新商品並首次入庫'}</h3>
        <p class="card-subtitle">${isNoBarcode ? '系統已自動配好編號，填寫品名與位置即可入庫；之後可直接在「庫存查詢」扣減或出清。' : '填寫一次品名後，未來再掃描這個條碼系統就會自動辨識。'}</p>

        ${!isNoBarcode ? `
          <div class="lookup-row">
            <div class="form-actions">
              ${looksLikeRetailBarcode ? `<button type="button" id="btnLookupGlobal" class="btn btn-secondary btn-sm">🔍 重新查詢條碼資料庫</button>` : ''}
              <a href="${googleSearchUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">🔎 Google 查品名</a>
            </div>
            <span id="lookupStatus" class="muted-text"></span>
          </div>
        ` : ''}

        <form id="newProductForm" class="form-stack">
          <div class="field">
            <label for="newName">品名 *</label>
            <input id="newName" type="text" required placeholder="${isNoBarcode ? '例：高麗菜半顆、昨晚剩的咖哩、雞蛋' : '請輸入商品名稱'}" />
          </div>

          <div class="field-grid">
            <div class="field">
              <label for="newCategory">分類</label>
              <input id="newCategory" type="text" list="categoryDatalist" placeholder="例：生鮮蔬果、保養品" />
              <div class="quick-chips">
                ${quickCategories.map((c) => `<button type="button" class="quick-chip" data-fill-target="newCategory" data-fill-val="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('')}
              </div>
            </div>
            <div class="field">
              <label for="newLocation">存放位置</label>
              <input id="newLocation" type="text" list="locationDatalist" placeholder="例：冰箱-冷藏、化妝台" />
              <div class="quick-chips">
                ${quickLocations.map((l) => `<button type="button" class="quick-chip" data-fill-target="newLocation" data-fill-val="${escapeHtml(l)}">${escapeHtml(l)}</button>`).join('')}
              </div>
            </div>
          </div>

          <div class="field">
            <label for="newQty">初始進貨數量 *</label>
            <div class="qty-stepper">
              <button type="button" id="btnNewQtyMinus">−</button>
              <input id="newQty" type="number" min="1" step="1" value="1" required />
              <button type="button" id="btnNewQtyPlus">＋</button>
            </div>
          </div>

          <div class="field">
            <label for="newNote">備註（選填，可記效期或開封日）</label>
            <input id="newNote" type="text" placeholder="例：效期 12/28、已開封、半顆..." />
            <div class="quick-chips">
              <button type="button" class="quick-chip" data-expiry-days="3">+3天效期</button>
              <button type="button" class="quick-chip" data-expiry-days="7">+7天效期</button>
              <button type="button" class="quick-chip" data-expiry-days="14">+14天效期</button>
              <button type="button" class="quick-chip" data-expiry-days="30">+30天效期</button>
            </div>
          </div>

          <button id="btnSubmitNew" type="submit" class="btn btn-green btn-block">${isNoBarcode ? '確認無條碼入庫' : '建立商品並入庫'}</button>
        </form>
      </div>
    `;

    const nameInput = document.getElementById('newName');
    const qtyInput = document.getElementById('newQty');
    const submitBtn = document.getElementById('btnSubmitNew');

    els.scanResultContainer.querySelectorAll('.quick-chip[data-fill-target]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const target = document.getElementById(chip.dataset.fillTarget);
        if (target) target.value = chip.dataset.fillVal;
      });
    });

    els.scanResultContainer.querySelectorAll('.quick-chip[data-expiry-days]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const days = parseInt(chip.dataset.expiryDays, 10) || 0;
        const targetDate = new Date(Date.now() + days * 86400000);
        const pad = (n) => String(n).padStart(2, '0');
        const label = `效期 ${targetDate.getFullYear()}/${pad(targetDate.getMonth() + 1)}/${pad(targetDate.getDate())}`;
        const noteInput = document.getElementById('newNote');
        if (noteInput) {
          const cur = noteInput.value.trim();
          noteInput.value = cur ? `${label}｜${cur.replace(/^效期\s*\d{4}\/\d{2}\/\d{2}(｜)?/, '')}` : label;
        }
      });
    });

    document.getElementById('btnNewQtyMinus').addEventListener('click', () => {
      qtyInput.value = Math.max(1, (parseInt(qtyInput.value, 10) || 1) - 1);
    });
    document.getElementById('btnNewQtyPlus').addEventListener('click', () => {
      qtyInput.value = (parseInt(qtyInput.value, 10) || 0) + 1;
    });

    const lookupBtn = document.getElementById('btnLookupGlobal');
    if (lookupBtn) {
      lookupBtn.addEventListener('click', () => lookupGlobalBarcode(barcode, lookupBtn, true));
      // 掃到市售商品條碼時自動查詢多資料庫（非阻塞，不影響使用者手動輸入）
      lookupGlobalBarcode(barcode, lookupBtn, false);
    }

    document.getElementById('newProductForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.isSubmitting) return;

      const name = nameInput.value.trim();
      const qty = parseInt(qtyInput.value, 10);
      if (!name) {
        showToast('請輸入品名', 'error');
        return;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        showToast('初始數量必須大於 0', 'error');
        return;
      }

      state.isSubmitting = true;
      submitBtn.disabled = true;
      submitBtn.textContent = '建立中...';

      try {
        await executeMutation({
          action: 'stock_in',
          barcode,
          name,
          category: document.getElementById('newCategory').value.trim(),
          location: document.getElementById('newLocation').value.trim(),
          quantity: qty,
          itemNote: document.getElementById('newNote').value.trim(),
          logNote: '首次掃碼建檔入庫',
          operator: state.operator
        });
        refreshAllViews();
        renderScanResult(barcode);
        showToast(`已建檔「${name}」並入庫 ${qty} 件！`, 'success');
      } catch (err) {
        showToast(err.message || '建立失敗', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = '建立商品並入庫';
      } finally {
        state.isSubmitting = false;
      }
    });
  }

  /**
   * 平行查詢多個外部免費條碼資料庫：
   * 1. Open Beauty Facts（美妝保養）
   * 2. Open Food Facts（食品飲料）
   * 3. Open Products Facts（一般日用品）
   * 4. GAS 代理 UPCitemdb（全球綜合商品，需新版 Code.gs）
   */
  async function lookupGlobalBarcode(barcode, btn, forceOverwrite = false) {
    const statusEl = document.getElementById('lookupStatus');
    if (!statusEl) return;

    if (btn) btn.disabled = true;
    statusEl.textContent = '自動查詢多資料庫中（美妝 / 食品 / 日用 / 全球條碼庫）...';

    const openFactsSources = [
      { host: 'world.openbeautyfacts.org', label: 'Open Beauty Facts', defaultCat: '保養美妝' },
      { host: 'world.openfoodfacts.org', label: 'Open Food Facts', defaultCat: '食品飲料' },
      { host: 'world.openproductsfacts.org', label: 'Open Products Facts', defaultCat: '一般商品' }
    ];

    const tasks = openFactsSources.map(async (src) => {
      const url = `https://${src.host}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_zh,product_name_zh_tw,brands,quantity`;
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const data = await resp.json();
      if (data.status !== 1 || !data.product) return null;

      const p = data.product;
      const rawName = p.product_name_zh_tw || p.product_name_zh || p.product_name || '';
      const brand = (p.brands || '').split(',')[0].trim();
      const qty = (p.quantity || '').trim();
      const parts = [];
      if (brand && !rawName.toLowerCase().includes(brand.toLowerCase())) parts.push(brand);
      if (rawName) parts.push(rawName.trim());
      if (qty && !rawName.toLowerCase().includes(qty.toLowerCase())) parts.push(qty);
      const name = parts.join(' ').trim();
      if (!name) return null;

      return { name, category: src.defaultCat, source: src.label };
    });

    if (!state.isDemo && state.gasUrl) {
      tasks.push(
        gasGet('lookup', { barcode })
          .then((res) => {
            if (res.data && res.data.found && res.data.name) {
              return {
                name: String(res.data.name).trim(),
                category: String(res.data.category || '').split('>').pop().trim(),
                source: res.data.source || 'UPCitemdb'
              };
            }
            return null;
          })
          .catch(() => null)
      );
    }

    try {
      const settled = await Promise.allSettled(tasks);
      // 若使用者已切換掃描另一個條碼，直接忽略舊查詢結果
      if (state.currentBarcode !== barcode) return;

      const hits = settled
        .filter((r) => r.status === 'fulfilled' && r.value && r.value.name)
        .map((r) => r.value);

      if (hits.length > 0) {
        // 優先選擇含中文字元的結果，否則取第一筆命中結果
        const best = hits.find((h) => /[\u4e00-\u9fff]/.test(h.name)) || hits[0];
        const nameInput = document.getElementById('newName');
        const catInput = document.getElementById('newCategory');

        if (nameInput && (forceOverwrite || !nameInput.value.trim())) {
          nameInput.value = best.name;
          if (catInput && !catInput.value.trim() && best.category) {
            catInput.value = best.category;
          }
          statusEl.textContent = `✅ 已自動帶入品名（來源：${best.source}），可自由修改`;
        } else if (nameInput) {
          statusEl.innerHTML = `查到參考品名「<strong>${escapeHtml(best.name)}</strong>」（${escapeHtml(best.source)}） <button type="button" id="btnApplyFoundName" class="link-btn">套用</button>`;
          document.getElementById('btnApplyFoundName')?.addEventListener('click', () => {
            nameInput.value = best.name;
            statusEl.textContent = `✅ 已套用（來源：${best.source}）`;
          });
        }
      } else {
        statusEl.textContent = '公開資料庫查無此條碼，可點「🔎 Google 查品名」或直接輸入';
      }
    } catch (_) {
      if (state.currentBarcode === barcode) {
        statusEl.textContent = '外部資料庫暫時無法連線，可點「🔎 Google 查品名」或直接輸入';
      }
    } finally {
      if (btn && state.currentBarcode === barcode) btn.disabled = false;
    }
  }

  // ==================== 庫存查詢列表 ====================
  function refreshAllViews() {
    updateFilterOptions();
    renderInventory();
    renderLogs();
  }

  function updateFilterOptions() {
    const categories = [...new Set(state.items.map((x) => x.category).filter(Boolean))].sort();
    const locations = [...new Set(state.items.map((x) => x.location).filter(Boolean))].sort();

    fillSelectPreserveValue(els.invCategoryFilter, '全部分類', categories);
    fillSelectPreserveValue(els.invLocationFilter, '全部位置', locations);

    els.categoryDatalist.innerHTML = categories.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
    els.locationDatalist.innerHTML = locations.map((l) => `<option value="${escapeHtml(l)}"></option>`).join('');
  }

  function fillSelectPreserveValue(selectEl, allLabel, options) {
    const prev = selectEl.value;
    selectEl.innerHTML = `<option value="">${allLabel}</option>` +
      options.map((opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`).join('');
    if (options.includes(prev)) {
      selectEl.value = prev;
    }
  }

  function renderInventory() {
    const totalItems = state.items.length;
    const totalQty = state.items.reduce((sum, x) => sum + (Number(x.quantity) || 0), 0);
    const zeroItems = state.items.filter((x) => (Number(x.quantity) || 0) <= 0).length;

    els.statTotalItems.textContent = totalItems;
    els.statTotalQty.textContent = totalQty;
    els.statZeroItems.textContent = zeroItems;

    const q = els.invSearchInput.value.trim().toLowerCase();
    const cat = els.invCategoryFilter.value;
    const loc = els.invLocationFilter.value;
    const sort = els.invSortSelect.value;

    let list = state.items.filter((item) => {
      if (cat && item.category !== cat) return false;
      if (loc && item.location !== loc) return false;
      if (q) {
        const hay = `${item.barcode} ${item.name} ${item.category} ${item.location} ${item.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sort === 'qty_asc') return a.quantity - b.quantity;
      if (sort === 'qty_desc') return b.quantity - a.quantity;
      if (sort === 'name_asc') return a.name.localeCompare(b.name, 'zh-Hant');
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });

    els.invResultCount.textContent = `顯示 ${list.length} / ${totalItems} 筆商品`;

    if (list.length === 0) {
      els.inventoryList.innerHTML = `
        <div class="empty-state">
          <p style="margin:0 0 6px;font-weight:700;">找不到符合條件的商品</p>
          <p style="margin:0;font-size:13px;">可至「掃碼出入庫」掃描商品條碼建立新庫存。</p>
        </div>
      `;
      return;
    }

    els.inventoryList.innerHTML = list.map((item) => `
      <article class="item-card">
        <div class="item-card-top">
          <div style="min-width:0;flex:1;">
            <h3 class="item-card-title">${escapeHtml(item.name)}</h3>
            <span class="barcode-pill">${escapeHtml(item.barcode)}</span>
            <div class="tags-row">
              ${item.category ? `<span class="tag">${escapeHtml(item.category)}</span>` : ''}
              ${item.location ? `<span class="tag location">📍 ${escapeHtml(item.location)}</span>` : ''}
            </div>
          </div>
          <div class="item-qty-badge ${item.quantity <= 0 ? 'zero' : ''}">${item.quantity}</div>
        </div>
        ${item.note ? `<div class="item-note">${escapeHtml(item.note)}</div>` : ''}
        <div class="item-card-bottom">
          <span class="muted-text">更新：${escapeHtml(item.updatedAt || '-')}</span>
          <div class="item-card-actions">
            <button type="button" class="btn btn-secondary btn-sm btn-edit-item" data-barcode="${escapeHtml(item.barcode)}">編輯</button>
            <button type="button" class="btn btn-primary btn-sm btn-quick-stock" data-barcode="${escapeHtml(item.barcode)}">進 / 出貨</button>
          </div>
        </div>
      </article>
    `).join('');

    els.inventoryList.querySelectorAll('.btn-quick-stock').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab('scan');
        selectBarcode(btn.dataset.barcode);
      });
    });

    els.inventoryList.querySelectorAll('.btn-edit-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = state.items.find((x) => x.barcode === btn.dataset.barcode);
        if (found) openEditModal(found);
      });
    });
  }

  function exportInventoryCsv() {
    if (state.items.length === 0) {
      showToast('目前沒有可匯出的庫存資料', 'error');
      return;
    }
    const headers = ['條碼', '品名', '分類', '存放位置', '目前庫存', '備註', '最後更新時間'];
    const rows = state.items.map((x) => [
      `\t${x.barcode}`,
      x.name,
      x.category,
      x.location,
      x.quantity,
      x.note,
      x.updatedAt
    ]);
    const csvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `庫存總表_${formatNow().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出 CSV 檔案', 'success');
  }

  // ==================== 異動紀錄列表 ====================
  function renderLogs() {
    const q = els.logSearchInput.value.trim().toLowerCase();
    const actionFilter = els.logActionFilter.value;

    const list = state.logs.filter((log) => {
      if (actionFilter && log.action !== actionFilter) return false;
      if (q) {
        const hay = `${log.barcode} ${log.name} ${log.operator} ${log.note} ${log.action}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    els.logResultCount.textContent = `顯示 ${list.length} 筆異動紀錄`;

    if (list.length === 0) {
      els.logsList.innerHTML = `
        <div class="empty-state">
          <p style="margin:0;">尚無符合條件的異動紀錄</p>
        </div>
      `;
      return;
    }

    els.logsList.innerHTML = list.map((log) => {
      const delta = Number(log.delta) || 0;
      const badgeCls = log.action.includes('進貨') ? 'in' : (log.action.includes('出貨') || log.action.includes('刪除') ? 'out' : 'neutral');
      const deltaCls = delta > 0 ? 'plus' : (delta < 0 ? 'minus' : 'zero');
      const deltaText = delta > 0 ? `+${delta}` : `${delta}`;

      return `
        <article class="log-card">
          <div class="log-left">
            <div class="log-title-row">
              <span class="action-badge ${badgeCls}">${escapeHtml(log.action)}</span>
              <strong>${escapeHtml(log.name || '(未命名)')}</strong>
            </div>
            <div class="log-meta">
              <span class="barcode-pill">${escapeHtml(log.barcode)}</span>
              <span>操作人：${escapeHtml(log.operator || '未填寫')}</span>
              <span>${escapeHtml(log.time)}</span>
            </div>
            ${log.note ? `<div class="muted-text" style="margin-top:4px;">備註：${escapeHtml(log.note)}</div>` : ''}
          </div>
          <div class="log-right">
            <div class="log-delta ${deltaCls}">${deltaText}</div>
            <div class="log-after">${log.beforeQty} → ${log.afterQty}</div>
          </div>
        </article>
      `;
    }).join('');
  }

  // ==================== 編輯 / 刪除商品 Modal ====================
  function openEditModal(item) {
    els.editBarcode.value = item.barcode;
    els.editBarcodeDisplay.textContent = item.barcode;
    els.editName.value = item.name;
    els.editCategory.value = item.category || '';
    els.editLocation.value = item.location || '';
    els.editNote.value = item.note || '';
    els.editModal.classList.remove('hidden');
  }

  function closeEditModal() {
    els.editModal.classList.add('hidden');
  }

  async function handleEditItemSubmit(e) {
    e.preventDefault();
    const barcode = els.editBarcode.value;
    const name = els.editName.value.trim();
    if (!name) {
      showToast('品名不可空白', 'error');
      return;
    }

    try {
      await executeMutation({
        action: 'update_item',
        barcode,
        name,
        category: els.editCategory.value.trim(),
        location: els.editLocation.value.trim(),
        note: els.editNote.value.trim(),
        operator: state.operator
      });
      closeEditModal();
      refreshAllViews();
      if (state.currentBarcode === barcode) {
        renderScanResult(barcode);
      }
      showToast('已更新商品資訊', 'success');
    } catch (err) {
      showToast(err.message || '更新失敗', 'error');
    }
  }

  async function handleDeleteItem() {
    const barcode = els.editBarcode.value;
    const name = els.editName.value;
    if (!confirm(`確定要從庫存總表刪除「${name}」（${barcode}）嗎？\n（異動紀錄仍會保留留底）`)) {
      return;
    }

    try {
      await executeMutation({
        action: 'delete_item',
        barcode,
        operator: state.operator
      });
      closeEditModal();
      if (state.currentBarcode === barcode) {
        state.currentBarcode = '';
        els.scanResultContainer.classList.add('hidden');
      }
      refreshAllViews();
      showToast('已刪除商品', 'success');
    } catch (err) {
      showToast(err.message || '刪除失敗', 'error');
    }
  }

  // ==================== 設定操作 ====================
  async function handleSaveSettings(e) {
    e.preventDefault();
    const url = els.gasUrlInput.value.trim();
    const operator = els.operatorInput.value.trim();

    state.operator = operator;
    localStorage.setItem(STORAGE_KEYS.OPERATOR, operator);

    if (!url) {
      switchToDemoMode();
      return;
    }

    if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/.test(url)) {
      const ok = confirm('此網址看起來不像標準的 GAS Web App 部署網址（通常以 https://script.google.com/macros/s/.../exec 結尾），仍要測試連線嗎？');
      if (!ok) return;
    }

    const prevUrl = state.gasUrl;
    state.gasUrl = url;
    state.isDemo = false;

    try {
      showToast('測試連線中...');
      await gasGet('ping');
      localStorage.setItem(STORAGE_KEYS.GAS_URL, url);
      updateConnectionUI();
      await syncFromServer(false);
      showToast('GAS 連線成功並已儲存！', 'success');
    } catch (err) {
      state.gasUrl = prevUrl;
      state.isDemo = !prevUrl;
      updateConnectionUI('error');
      showToast('連線測試失敗，請確認 GAS 已部署且存取權限設為「所有人」：' + err.message, 'error');
    }
  }

  function switchToDemoMode() {
    state.gasUrl = '';
    state.isDemo = true;
    els.gasUrlInput.value = '';
    localStorage.setItem(STORAGE_KEYS.GAS_URL, '');
    updateConnectionUI();
    loadDemoStorage();
    refreshAllViews();
    showToast('已切換至本機示範模式');
  }

  function resetDemoData() {
    if (!confirm('確定要重置所有示範商品與示範異動紀錄嗎？')) return;
    state.items = JSON.parse(JSON.stringify(DEFAULT_DEMO_ITEMS));
    state.logs = [];
    saveDemoStorage();
    refreshAllViews();
    showToast('示範資料已重置', 'success');
  }

  // ==================== 工具函式 ====================
  let toastTimer = null;
  function showToast(message, type = '') {
    els.toast.textContent = message;
    els.toast.className = 'toast' + (type ? ` ${type}` : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 3200);
  }

  function formatNow() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
})();
