// Android Xiaomi Home launcher & router status text updater for Notlar / Gorevler
(function () {
  const STORAGE_KEY = 'xiaomi_router_status_text_v1';
  const XIAOMI_HOME_PACKAGE = 'com.xiaomi.smarthome';
  const XIAOMI_HOME_INTENT =
    'intent://#Intent;scheme=xiaomiio;package=com.xiaomi.smarthome;end';

  function isAndroidDevice() {
    const ua = navigator.userAgent || '';
    const isAndroidUA = /Android/i.test(ua);
    const isMobile = /Mobile|Android/i.test(ua) || (navigator.userAgentData && navigator.userAgentData.mobile);
    return Boolean(isAndroidUA && isMobile);
  }

  function formatStatusText(statusLabel, deviceName = 'Cakir') {
    const now = new Date();
    const saat = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    const tarih = now.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return `${deviceName} Router: ${statusLabel} (${tarih} ${saat})`;
  }

  function getSavedStatusText() {
    try {
      return localStorage.getItem(STORAGE_KEY) || 'Cakir Router: Durum henüz işlenmedi';
    } catch (_) {
      return 'Cakir Router: Durum henüz işlenmedi';
    }
  }

  function saveStatusText(text) {
    try {
      localStorage.setItem(STORAGE_KEY, text);
    } catch (_) {}
  }

  function renderStatusDisplay() {
    const textEl = document.getElementById('xiaomiRouterStatusText');
    const selectEl = document.getElementById('xiaomiRouterStatusSelect');
    const saved = getSavedStatusText();

    if (textEl) {
      textEl.textContent = saved;
    }
    if (selectEl) {
      if (saved.includes('Çevrim içi')) {
        selectEl.value = 'Çevrim içi';
      } else if (saved.includes('Çevrim dışı')) {
        selectEl.value = 'Çevrim dışı';
      }
    }
  }

  function updateRouterStatus(statusLabel) {
    const formatted = formatStatusText(statusLabel, 'Cakir');
    saveStatusText(formatted);
    renderStatusDisplay();

    // Sync with existing task/note state if present
    if (typeof window.onXiaomiRouterStatusUpdated === 'function') {
      window.onXiaomiRouterStatusUpdated(formatted, statusLabel);
    }
  }

  function openXiaomiHomeApp() {
    if (!isAndroidDevice()) return;

    // Try Android Intent URI first, then fallback to market/scheme
    const intentUrl = XIAOMI_HOME_INTENT;
    window.location.href = intentUrl;

    setTimeout(() => {
      if (!document.hidden && isAndroidDevice()) {
        window.location.href = `market://details?id=${XIAOMI_HOME_PACKAGE}`;
      }
    }, 1200);
  }

  function mountAndroidRouterControl() {
    if (!isAndroidDevice()) return;

    const gorevlerSection =
      document.querySelector('#gorevler, #tasks, [data-section="gorevler"], [data-tab="gorevler"]') ||
      Array.from(document.querySelectorAll('section, div, article')).find((el) =>
        /görevler/i.test(el.dataset.title || el.getAttribute('aria-label') || '')
      ) ||
      document.body;

    if (!gorevlerSection || document.getElementById('xiaomiRouterAndroidBox')) return;

    const box = document.createElement('div');
    box.id = 'xiaomiRouterAndroidBox';
    box.style.cssText = [
      'margin: 10px 0',
      'padding: 10px 12px',
      'border: 1px solid #cbd5e1',
      'border-radius: 10px',
      'background: #f8fafc',
      'display: flex',
      'flex-direction: column',
      'gap: 8px'
    ].join(';');

    const topRow = document.createElement('div');
    topRow.style.cssText = 'display: flex; align-items: center; gap: 8px; flex-wrap: wrap;';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.id = 'openXiaomiHomeBtn';
    openBtn.textContent = 'Xiaomi Home Aç (Cakir)';
    openBtn.style.cssText = [
      'padding: 8px 12px',
      'border: none',
      'border-radius: 8px',
      'background: #0284c7',
      'color: #ffffff',
      'font-weight: 600',
      'cursor: pointer'
    ].join(';');
    openBtn.addEventListener('click', openXiaomiHomeApp);

    const statusSelect = document.createElement('select');
    statusSelect.id = 'xiaomiRouterStatusSelect';
    statusSelect.setAttribute('aria-label', 'Router Durumu Seç');
    statusSelect.style.cssText = [
      'padding: 7px 10px',
      'border: 1px solid #94a3b8',
      'border-radius: 8px',
      'background: #ffffff',
      'color: #0f172a'
    ].join(';');

    const optDefault = document.createElement('option');
    optDefault.value = '';
    optDefault.textContent = 'Durum seç...';

    const optOnline = document.createElement('option');
    optOnline.value = 'Çevrim içi';
    optOnline.textContent = 'Çevrim içi';

    const optOffline = document.createElement('option');
    optOffline.value = 'Çevrim dışı';
    optOffline.textContent = 'Çevrim dışı';

    statusSelect.appendChild(optDefault);
    statusSelect.appendChild(optOnline);
    statusSelect.appendChild(optOffline);

    statusSelect.addEventListener('change', (e) => {
      if (e.target.value) {
        updateRouterStatus(e.target.value);
      }
    });

    const statusText = document.createElement('p');
    statusText.id = 'xiaomiRouterStatusText';
    statusText.style.cssText = [
      'margin: 0',
      'font-size: 13px',
      'font-weight: 600',
      'color: #1e293b'
    ].join(';');

    topRow.appendChild(openBtn);
    topRow.appendChild(statusSelect);
    box.appendChild(topRow);
    box.appendChild(statusText);

    gorevlerSection.prepend(box);
    renderStatusDisplay();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAndroidRouterControl);
  } else {
    mountAndroidRouterControl();
  }
})();
