import {
  escapeHtml,
  formatMoney,
  formatDateTr,
  getCurrentMonthValue,
  shiftMonth,
  monthDiff,
  getCardDisplayName,
  computeCardPeriodItems,
  computeCardTotalForPeriod,
  computeLinkedCardAmount,
  getLinkedCardsForKalem,
  initReportsModule
} from "./reports.js";

import {
  initNotesStorage,
  getNotesData,
  getInfoNotesData,
  getNoteGroupsData,
  replaceNotesData,
  replaceInfoNotesData,
  replaceNoteGroupsData,
  checkDueReminders,
  syncNotePeriodOptions,
  renderNotesPanel,
  renderPeriodNotesWidget,
  bindNotesUIEvents
} from "./notes.js";

import {
  initMaasEklentisi,
  getMaasVeYatirimState,
  setMaasVeYatirimState
} from "./maas-eklentisi.js";

const STORAGE_KEYS = {
  kalemler: "butce_kalemler_v3",
  periodEntries: "butce_period_entries_v3",
  periods: "butce_periods_v3",
  selectedPeriod: "butce_selected_period_v3",
  creditCards: "butce_credit_cards_v3",
  selectedCardId: "butce_selected_card_v3",
  driveFileId: "butce_drive_file_id_v3",
  driveClientId: "butce_drive_client_id_v3"
};

const DEFAULT_GOOGLE_CLIENT_ID = "720442525120-26646r7302d39r5kgh2u2c0i226d1r4r.apps.googleusercontent.com";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_BACKUP_FILENAME = "butce_takip_yedek.json";

let kalemler = [];
let periodEntriesMap = {};
let periods = [];
let selectedPeriod = getCurrentMonthValue();
let creditCards = [];
let selectedCardId = "";

let editingKalemId = null;
let draftSubItems = [];
let editingCcExpenseId = null;

let driveAccessToken = "";
let tokenClient = null;
let driveSyncTimer = null;

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error("Kayıt hatası:", err);
  }
}

function saveAllLocal() {
  saveJson(STORAGE_KEYS.kalemler, kalemler);
  saveJson(STORAGE_KEYS.periodEntries, periodEntriesMap);
  saveJson(STORAGE_KEYS.periods, periods);
  saveJson(STORAGE_KEYS.selectedPeriod, selectedPeriod);
  saveJson(STORAGE_KEYS.creditCards, creditCards);
  saveJson(STORAGE_KEYS.selectedCardId, selectedCardId);
}

function isThisMonthItemPaidInOwnPeriod(item) {
  if (!item || item.mode !== "this_month") return false;
  const startYM = item.startPeriod || "";
  if (!startYM) return false;
  const pObj = periodEntriesMap[startYM] || {};
  const flowsToCheck = item.flow === "both" ? ["expense", "income"] : [item.flow];

  for (const fl of flowsToCheck) {
    const entry = (pObj[fl] || {})[item.id] || {};
    if (Array.isArray(item.subItems) && item.subItems.length > 0) {
      const subEntries = entry.subEntries || {};
      const allSubsPaid = item.subItems.every((s) => Boolean((subEntries[s.id] || {}).paid));
      if (!allSubsPaid) return false;
    } else {
      if (!entry.paid) return false;
    }
  }
  return true;
}

function isKalemActiveInPeriod(item, targetPeriod) {
  if (item.mode === "fixed") {
    return { active: true, metaText: "Her Ay Sabit" };
  }
  const startYM = item.startPeriod || getCurrentMonthValue();
  const selYM = targetPeriod || getCurrentMonthValue();
  const diff = monthDiff(startYM, selYM);

  if (item.mode === "this_month") {
    if (diff < 0) return { active: false, metaText: "" };
    if (diff === 0) {
      return { active: true, metaText: `Sadece Seçili Ay (${startYM})` };
    }
    // Seçili aya ait kalem ödeme tamamlandıysa yeni dönemde görünmesin
    if (isThisMonthItemPaidInOwnPeriod(item)) {
      return { active: false, metaText: "" };
    }
    return { active: true, metaText: `Sadece Seçili Ay (Devir: ${startYM})` };
  }

  if (item.mode === "scheduled") {
    if (diff === 0) {
      return { active: true, metaText: `Belirli Dönem (${startYM})` };
    }
    return { active: false, metaText: "" };
  }

  if (item.mode === "yearly") {
    if (diff < 0) return { active: false, metaText: "" };
    if (startYM.split("-")[1] === selYM.split("-")[1]) {
      return { active: true, metaText: `Yıllık (${startYM})` };
    }
    return { active: false, metaText: "" };
  }

  if (item.mode === "installment") {
    const total = Math.max(1, Number(item.installments) || 1);
    if (diff >= 0 && diff < total) {
      return { active: true, metaText: `Taksit: ${diff + 1}/${total}` };
    }
    return { active: false, metaText: "" };
  }

  return { active: true, metaText: "" };
}

function ensurePeriodInitialized(period) {
  if (!period) return;
  if (!periods.includes(period)) {
    periods.push(period);
    periods.sort();
  }
  if (!periodEntriesMap[period]) {
    periodEntriesMap[period] = { expense: {}, income: {} };
  }
  if (!periodEntriesMap[period].expense) periodEntriesMap[period].expense = {};
  if (!periodEntriesMap[period].income) periodEntriesMap[period].income = {};

  for (const item of kalemler) {
    const check = isKalemActiveInPeriod(item, period);
    if (!check.active) continue;

    const targetFlows = item.flow === "both" ? ["expense", "income"] : [item.flow];
    for (const fl of targetFlows) {
      const store = periodEntriesMap[period][fl];
      if (!store[item.id]) {
        const subEntries = {};
        if (Array.isArray(item.subItems)) {
          for (const sub of item.subItems) {
            subEntries[sub.id] = {
              amount: sub.defaultAmount !== "" && sub.defaultAmount !== undefined ? Number(sub.defaultAmount) : "",
              dueDate: "",
              note: "",
              paid: false
            };
          }
        }
        store[item.id] = {
          amount: item.defaultAmount !== "" && item.defaultAmount !== undefined ? Number(item.defaultAmount) : "",
          dueDate: "",
          note: "",
          paid: false,
          subEntries
        };
      } else if (Array.isArray(item.subItems) && item.subItems.length > 0) {
        if (!store[item.id].subEntries) store[item.id].subEntries = {};
        for (const sub of item.subItems) {
          if (!store[item.id].subEntries[sub.id]) {
            store[item.id].subEntries[sub.id] = {
              amount: sub.defaultAmount !== "" && sub.defaultAmount !== undefined ? Number(sub.defaultAmount) : "",
              dueDate: "",
              note: "",
              paid: false
            };
          }
        }
      }
    }
  }
}

function scheduleDriveAutoSync() {
  if (!driveAccessToken) return;
  clearTimeout(driveSyncTimer);
  driveSyncTimer = setTimeout(() => {
    syncToGoogleDrive(true);
  }, 2200);
}

function onDataChanged({ skipDrive = false } = {}) {
  saveAllLocal();
  renderAll();
  if (!skipDrive) {
    scheduleDriveAutoSync();
  }
}

function renderPeriodSelector() {
  const periodMonth = document.getElementById("periodMonth");
  if (!periodMonth) return;
  periods.sort();
  periodMonth.innerHTML = "";
  for (const p of periods) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    periodMonth.appendChild(opt);
  }
  if (!periods.includes(selectedPeriod) && periods.length > 0) {
    selectedPeriod = periods[periods.length - 1];
  }
  periodMonth.value = selectedPeriod;

  const notePeriodSelect = document.getElementById("notePeriodSelect");
  syncNotePeriodOptions(notePeriodSelect, periods, selectedPeriod);
}

function renderDraftSubItems() {
  const container = document.getElementById("draftSubList");
  if (!container) return;
  container.innerHTML = "";

  if (!draftSubItems.length) {
    container.innerHTML = `<div class="muted" style="font-size:12px;">Alt kalem eklenmedi.</div>`;
    return;
  }

  draftSubItems.forEach((sub, index) => {
    const row = document.createElement("div");
    row.className = "draft-sub-row";
    row.style.cssText = "display:flex; gap:8px; align-items:center; margin-top:6px;";
    row.innerHTML = `
      <input type="text" data-sub-idx="${index}" data-sub-field="name" value="${escapeHtml(sub.name || "")}" placeholder="Alt kalem adı" style="flex:2;" />
      <input type="number" step="any" min="0" data-sub-idx="${index}" data-sub-field="defaultAmount" value="${sub.defaultAmount !== "" && sub.defaultAmount !== undefined ? sub.defaultAmount : ""}" placeholder="Sabit Tutar" style="flex:1;" />
      <button type="button" class="del-btn" data-remove-sub-idx="${index}">Sil</button>
    `;
    container.appendChild(row);
  });
}

function startEditingKalem(id) {
  const item = kalemler.find((k) => String(k.id) === String(id));
  if (!item) return;

  editingKalemId = item.id;
  const titleEl = document.getElementById("kalemDrawerTitle");
  const flowEl = document.getElementById("kalemFlow");
  const nameEl = document.getElementById("kalemName");
  const amtEl = document.getElementById("kalemAmount");
  const modeEl = document.getElementById("kalemMode");
  const instEl = document.getElementById("kalemInstallments");
  const targetPEl = document.getElementById("kalemTargetPeriod");
  const saveBtn = document.getElementById("btnSaveKalem");
  const cancelBtn = document.getElementById("btnCancelKalemEdit");

  if (titleEl) titleEl.textContent = `Hesap Kalemini Düzelt: ${item.name}`;
  if (flowEl) flowEl.value = item.flow || "both";
  if (nameEl) nameEl.value = item.name || "";
  if (amtEl) amtEl.value = item.defaultAmount !== "" && item.defaultAmount !== undefined ? item.defaultAmount : "";
  if (modeEl) modeEl.value = item.mode || "fixed";
  if (instEl) {
    instEl.value = item.installments || "";
    instEl.style.display = item.mode === "installment" ? "" : "none";
  }
  if (targetPEl) {
    targetPEl.value = item.startPeriod || selectedPeriod;
  }

  draftSubItems = Array.isArray(item.subItems)
    ? item.subItems.map((s) => ({
        id: s.id,
        name: s.name || "",
        defaultAmount: s.defaultAmount !== "" && s.defaultAmount !== undefined ? s.defaultAmount : ""
      }))
    : [];
  renderDraftSubItems();

  if (saveBtn) saveBtn.textContent = "Değişiklikleri Kaydet";
  if (cancelBtn) cancelBtn.style.display = "";

  const panel = document.getElementById("panel-hesap");
  if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  if (nameEl) {
    nameEl.focus();
    nameEl.select();
  }
}

function resetKalemForm() {
  editingKalemId = null;
  draftSubItems = [];
  const titleEl = document.getElementById("kalemDrawerTitle");
  const form = document.getElementById("kalemForm");
  const instEl = document.getElementById("kalemInstallments");
  const targetPEl = document.getElementById("kalemTargetPeriod");
  const saveBtn = document.getElementById("btnSaveKalem");
  const cancelBtn = document.getElementById("btnCancelKalemEdit");

  if (titleEl) titleEl.textContent = "Hesap Kalemi Ekle / Yönet";
  if (form) form.reset();
  if (instEl) instEl.style.display = "none";
  if (targetPEl) targetPEl.value = selectedPeriod;
  if (saveBtn) saveBtn.textContent = "Kalemi Ekle";
  if (cancelBtn) cancelBtn.style.display = "none";
  renderDraftSubItems();
}

function renderMasterList() {
  const container = document.getElementById("kalemMasterList");
  if (!container) return;

  // Seçili aya ait kalemler ödeme tamamlandıysa yeni dönemde görünmesin, hangi döneme ait ise o dönemde görünsün.
  const visibleKalemler = kalemler.filter((k) => {
    if (k.mode !== "this_month") return true;
    const startYM = k.startPeriod || selectedPeriod;
    const diff = monthDiff(startYM, selectedPeriod);
    if (diff === 0) return true; // Kendi döneminde her zaman görünür
    if (diff < 0) return true; // Gelecek aya planlanan kalem yönetimde görünür
    return !isThisMonthItemPaidInOwnPeriod(k); // Yeni dönemde ise ancak ödeme tamamlanmadıysa görünür
  });

  if (!visibleKalemler.length) {
    container.innerHTML = `<div class="muted" style="padding:10px;">Bu dönem için tanımlı hesap kalemi bulunmuyor.</div>`;
    return;
  }

  const modeLabels = {
    fixed: "Sabit (Her Ay)",
    installment: "Taksitli",
    yearly: "Yıllık",
    scheduled: "Belirli Dönem",
    this_month: "Sadece Seçili Ay"
  };

  const flowLabels = {
    both: "Hem Gider Hem Gelir",
    expense: "Gider",
    income: "Gelir"
  };

  let rowsHtml = "";
  for (const k of visibleKalemler) {
    const subBadge =
      Array.isArray(k.subItems) && k.subItems.length > 0
        ? ` <span class="badge">${k.subItems.length} alt kalem</span>`
        : "";
    const modeDetail =
      k.mode === "installment"
        ? `${modeLabels[k.mode]} (${k.installments || 1} ay - Başl: ${k.startPeriod || "-"})`
        : `${modeLabels[k.mode] || k.mode}${k.startPeriod ? ` (${k.startPeriod})` : ""}`;

    rowsHtml += `
      <tr>
        <td><strong>${escapeHtml(k.name)}</strong>${subBadge}</td>
        <td>${flowLabels[k.flow] || k.flow}</td>
        <td>${k.defaultAmount !== "" && k.defaultAmount !== undefined ? formatMoney(k.defaultAmount) : "—"}</td>
        <td>${escapeHtml(modeDetail)}</td>
        <td style="white-space:nowrap;">
          <button type="button" class="small-btn" data-edit-kalem-id="${escapeHtml(k.id)}">Düzelt</button>
          <button type="button" class="del-btn" data-del-kalem-id="${escapeHtml(k.id)}">Sil</button>
        </td>
      </tr>
    `;
  }

  container.innerHTML = `
    <div class="sheet-frame" style="min-height:auto; margin-top:10px;">
      <table class="excel-table">
        <thead>
          <tr>
            <th>Hesap Kalemi</th>
            <th>Tür</th>
            <th>Varsayılan Tutar</th>
            <th>Periyot / Dönem</th>
            <th>İşlem</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

function renderFlowTable(flow) {
  const tbodyId = flow === "expense" ? "expenseTableBody" : "incomeTableBody";
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;

  ensurePeriodInitialized(selectedPeriod);
  const flowEntries = periodEntriesMap[selectedPeriod][flow] || {};
  const activeItems = kalemler.filter(
    (k) => (k.flow === flow || k.flow === "both") && isKalemActiveInPeriod(k, selectedPeriod).active
  );

  tbody.innerHTML = "";
  let grandTotal = 0;
  let paidTotal = 0;

  if (!activeItems.length) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    tr.innerHTML = `<td colspan="${flow === "expense" ? 5 : 3}">Bu dönem için kayıtlı kalem yok.</td>`;
    tbody.appendChild(tr);
    return;
  }

  for (const item of activeItems) {
    const check = isKalemActiveInPeriod(item, selectedPeriod);
    const entry = flowEntries[item.id] || {};
    const linkedCards = flow === "expense" ? getLinkedCardsForKalem(item.id, creditCards) : [];
    const hasLinkedCard = linkedCards.length > 0;
    const linkedAmount = hasLinkedCard ? computeLinkedCardAmount(item.id, selectedPeriod, creditCards) : 0;
    const hasSubItems = Array.isArray(item.subItems) && item.subItems.length > 0;

    const isMaasKalem = /maaş|maas/i.test(item.name || "");
    const isKrediKartiKalem = hasLinkedCard || /kredi kart/i.test(item.name || "");

    if (hasSubItems) {
      const subEntries = entry.subEntries || {};
      let parentTotal = 0;
      let allSubsPaid = true;

      for (const sub of item.subItems) {
        const sEnt = subEntries[sub.id] || {};
        const sAmt =
          sEnt.amount !== undefined && sEnt.amount !== ""
            ? Number(sEnt.amount) || 0
            : Number(sub.defaultAmount) || 0;
        parentTotal += sAmt;
        if (sEnt.paid) {
          paidTotal += sAmt;
        } else {
          allSubsPaid = false;
        }
      }
      if (hasLinkedCard && linkedAmount > 0) {
        parentTotal += linkedAmount;
        if (entry.paid) paidTotal += linkedAmount;
      }
      grandTotal += parentTotal;

      const parentTr = document.createElement("tr");
      parentTr.className = "parent-row";
      if (allSubsPaid && parentTotal > 0 && flow === "expense") {
        parentTr.classList.add("row-paid");
      }

      if (flow === "expense") {
        parentTr.innerHTML = `
          <td>
            <strong>${escapeHtml(item.name)}</strong>
            ${check.metaText ? `<span class="badge">${escapeHtml(check.metaText)}</span>` : ""}
          </td>
          <td class="num-cell"><strong>${formatMoney(parentTotal)}</strong></td>
          <td><input type="date" data-flow="expense" data-kalem-id="${item.id}" data-field="dueDate" value="${escapeHtml(entry.dueDate || "")}" /></td>
          <td><input type="text" data-flow="expense" data-kalem-id="${item.id}" data-field="note" value="${escapeHtml(entry.note || "")}" placeholder="Açıklama..." /></td>
          <td class="check-cell">
            <input type="checkbox" data-flow="expense" data-kalem-id="${item.id}" data-field="paidAll" ${allSubsPaid && parentTotal > 0 ? "checked" : ""} />
          </td>
        `;
      } else {
        parentTr.innerHTML = `
          <td>
            <strong>${escapeHtml(item.name)}</strong>
            ${check.metaText ? `<span class="badge">${escapeHtml(check.metaText)}</span>` : ""}
          </td>
          <td class="num-cell"><strong>${formatMoney(parentTotal)}</strong></td>
          <td><input type="text" data-flow="income" data-kalem-id="${item.id}" data-field="note" value="${escapeHtml(entry.note || "")}" placeholder="Açıklama..." /></td>
        `;
      }
      tbody.appendChild(parentTr);

      for (const sub of item.subItems) {
        const sEnt = subEntries[sub.id] || {};
        const sAmtVal =
          sEnt.amount !== undefined && sEnt.amount !== ""
            ? sEnt.amount
            : sub.defaultAmount !== undefined
              ? sub.defaultAmount
              : "";
        const subTr = document.createElement("tr");
        subTr.className = "sub-row";
        if (sEnt.paid && flow === "expense") subTr.classList.add("row-paid");

        if (flow === "expense") {
          subTr.innerHTML = `
            <td style="padding-left:24px;">↳ ${escapeHtml(sub.name)}</td>
            <td><input type="number" step="any" data-flow="expense" data-kalem-id="${item.id}" data-sub-id="${sub.id}" data-field="amount" value="${escapeHtml(sAmtVal)}" placeholder="0,00" /></td>
            <td><input type="date" data-flow="expense" data-kalem-id="${item.id}" data-sub-id="${sub.id}" data-field="dueDate" value="${escapeHtml(sEnt.dueDate || "")}" /></td>
            <td><input type="text" data-flow="expense" data-kalem-id="${item.id}" data-sub-id="${sub.id}" data-field="note" value="${escapeHtml(sEnt.note || "")}" placeholder="Alt açıklama..." /></td>
            <td class="check-cell"><input type="checkbox" data-flow="expense" data-kalem-id="${item.id}" data-sub-id="${sub.id}" data-field="paid" ${sEnt.paid ? "checked" : ""} /></td>
          `;
        } else {
          subTr.innerHTML = `
            <td style="padding-left:24px;">↳ ${escapeHtml(sub.name)}</td>
            <td><input type="number" step="any" data-flow="income" data-kalem-id="${item.id}" data-sub-id="${sub.id}" data-field="amount" value="${escapeHtml(sAmtVal)}" placeholder="0,00" /></td>
            <td><input type="text" data-flow="income" data-kalem-id="${item.id}" data-sub-id="${sub.id}" data-field="note" value="${escapeHtml(sEnt.note || "")}" placeholder="Alt açıklama..." /></td>
          `;
        }
        tbody.appendChild(subTr);
      }
    } else {
      const effectiveVal = hasLinkedCard
        ? linkedAmount
        : entry.amount !== undefined && entry.amount !== ""
          ? entry.amount
          : item.defaultAmount !== undefined
            ? item.defaultAmount
            : "";
      const numVal = Number(effectiveVal) || 0;
      grandTotal += numVal;
      if (entry.paid) paidTotal += numVal;

      const tr = document.createElement("tr");
      if (entry.paid && flow === "expense") tr.classList.add("row-paid");

      const nameButtonOrText =
        flow === "expense" && isKrediKartiKalem
          ? `<button type="button" class="link-cell-btn" data-open-kk-odeme="${item.id}" style="background:none;border:none;color:#1d4ed8;font-weight:700;cursor:pointer;padding:0;text-align:left;text-decoration:underline;">${escapeHtml(item.name)}</button>`
          : flow === "income" && isMaasKalem
            ? `<button type="button" class="link-cell-btn" data-open-maas-kur="${item.id}" style="background:none;border:none;color:#1d4ed8;font-weight:700;cursor:pointer;padding:0;text-align:left;text-decoration:underline;">${escapeHtml(item.name)}</button>`
            : `<strong>${escapeHtml(item.name)}</strong>`;

      if (flow === "expense") {
        tr.innerHTML = `
          <td>
            ${nameButtonOrText}
            ${check.metaText ? `<span class="badge">${escapeHtml(check.metaText)}</span>` : ""}
          </td>
          <td>
            <input type="number" step="any" data-flow="expense" data-kalem-id="${item.id}" data-field="amount" value="${escapeHtml(effectiveVal)}" ${hasLinkedCard ? "readonly title='Bağlı kredi kartlarından otomatik hesaplanır'" : ""} placeholder="0,00" />
          </td>
          <td>
            <input type="date" data-flow="expense" data-kalem-id="${item.id}" data-field="dueDate" value="${escapeHtml(entry.dueDate || "")}" />
          </td>
          <td>
            <input type="text" data-flow="expense" data-kalem-id="${item.id}" data-field="note" value="${escapeHtml(entry.note || "")}" placeholder="Açıklama..." />
          </td>
          <td class="check-cell">
            <input type="checkbox" data-flow="expense" data-kalem-id="${item.id}" data-field="paid" ${entry.paid ? "checked" : ""} />
          </td>
        `;
      } else {
        tr.innerHTML = `
          <td>
            ${nameButtonOrText}
            ${check.metaText ? `<span class="badge">${escapeHtml(check.metaText)}</span>` : ""}
            <button type="button" class="small-btn" data-open-gelir-ek="${item.id}" title="Mevcut tutara ekle" style="margin-left:6px; padding:2px 6px;">+</button>
          </td>
          <td>
            <input type="number" step="any" data-flow="income" data-kalem-id="${item.id}" data-field="amount" value="${escapeHtml(effectiveVal)}" placeholder="0,00" />
          </td>
          <td>
            <input type="text" data-flow="income" data-kalem-id="${item.id}" data-field="note" value="${escapeHtml(entry.note || "")}" placeholder="Açıklama..." />
          </td>
        `;
      }
      tbody.appendChild(tr);
    }
  }

  const totalTr = document.createElement("tr");
  totalTr.className = "total-row";
  totalTr.style.cssText = "font-weight:700; background:#f1f5f9;";
  if (flow === "expense") {
    const remTotal = Math.max(0, grandTotal - paidTotal);
    totalTr.innerHTML = `
      <td>TOPLAM GİDER</td>
      <td class="num-cell">${formatMoney(grandTotal)}</td>
      <td colspan="2">Ödenen: ${formatMoney(paidTotal)} | Kalan: ${formatMoney(remTotal)}</td>
      <td></td>
    `;
  } else {
    totalTr.innerHTML = `
      <td>TOPLAM GELİR</td>
      <td class="num-cell">${formatMoney(grandTotal)}</td>
      <td></td>
    `;
  }
  tbody.appendChild(totalTr);
}

function renderCreditCardsPanel() {
  const ccSelect = document.getElementById("ccSelect");
  const ccTargetKalemSelect = document.getElementById("ccTargetKalemSelect");
  const tbody = document.getElementById("ccExpenseTableBody");
  const totalLabel = document.getElementById("ccPeriodTotalLabel");
  const linkedLabel = document.getElementById("ccLinkedStatusLabel");
  const futureList = document.getElementById("ccFutureInstallmentsList");
  const startPeriodInput = document.getElementById("ccExpStartPeriod");

  if (startPeriodInput && !startPeriodInput.value) {
    startPeriodInput.value = selectedPeriod;
  }

  if (ccSelect) {
    ccSelect.innerHTML = "";
    if (!creditCards.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Kayıtlı kart yok";
      ccSelect.appendChild(opt);
    } else {
      for (const card of creditCards) {
        const opt = document.createElement("option");
        opt.value = card.id;
        opt.textContent = getCardDisplayName(card);
        ccSelect.appendChild(opt);
      }
      if (!creditCards.some((c) => c.id === selectedCardId)) {
        selectedCardId = creditCards[0].id;
      }
      ccSelect.value = selectedCardId;
    }
  }

  const activeCard = creditCards.find((c) => c.id === selectedCardId) || null;

  if (ccTargetKalemSelect) {
    ccTargetKalemSelect.innerHTML = `<option value="">Bağlı Hesap Kalemi Yok</option>`;
    for (const k of kalemler) {
      if (k.flow === "expense" || k.flow === "both") {
        const opt = document.createElement("option");
        opt.value = k.id;
        opt.textContent = k.name;
        ccTargetKalemSelect.appendChild(opt);
      }
    }
    ccTargetKalemSelect.value = activeCard && activeCard.targetKalemId ? activeCard.targetKalemId : "";
  }

  if (linkedLabel) {
    if (activeCard && activeCard.targetKalemId) {
      const linkedK = kalemler.find((k) => k.id === activeCard.targetKalemId);
      linkedLabel.textContent = linkedK ? `Hesap Kalemi: ${linkedK.name}` : "Hesap Kalemi: Bağlı değil";
    } else {
      linkedLabel.textContent = "Hesap Kalemi: Bağlı değil";
    }
  }

  if (!tbody) return;
  tbody.innerHTML = "";

  if (!activeCard) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="7">Önce yukarıdan bir kredi kartı ekleyin.</td></tr>`;
    if (totalLabel) totalLabel.textContent = "Seçili Ay Kart Toplamı: 0,00 TL";
    if (futureList) futureList.innerHTML = "";
    return;
  }

  const periodItems = computeCardPeriodItems(activeCard, selectedPeriod);
  let periodSum = 0;

  if (!periodItems.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="7">Bu döneme yansıyan kart harcaması yok.</td></tr>`;
  } else {
    for (const item of periodItems) {
      periodSum += item.monthlyAmount;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${escapeHtml(selectedPeriod)}</td>
        <td>${item.date ? formatDateTr(item.date) : "—"}</td>
        <td><strong>${escapeHtml(item.desc)}</strong></td>
        <td class="num-cell">${formatMoney(item.baseAmount)}</td>
        <td>${item.currentInstallment} / ${item.installments}</td>
        <td class="num-cell"><strong>${formatMoney(item.monthlyAmount)}</strong></td>
        <td style="white-space:nowrap;">
          <button type="button" class="small-btn" data-edit-cc-exp="${item.id}">Düzelt</button>
          <button type="button" class="del-btn" data-del-cc-exp="${item.id}">Sil</button>
        </td>
      `;
      tbody.appendChild(tr);
    }
  }

  if (totalLabel) {
    totalLabel.textContent = `Seçili Ay Kart Toplamı (${selectedPeriod}): ${formatMoney(periodSum)}`;
  }

  if (futureList) {
    const chips = [];
    for (let i = 1; i <= 6; i++) {
      const fPeriod = shiftMonth(selectedPeriod, i);
      const fTotal = computeCardTotalForPeriod(activeCard, fPeriod);
      if (fTotal > 0) {
        chips.push(`<span class="badge" style="margin-right:6px;">${fPeriod}: ${formatMoney(fTotal)}</span>`);
      }
    }
    futureList.innerHTML = chips.length ? chips.join("") : `<span class="muted">Gelecek 6 ay için taksit bulunmuyor.</span>`;
  }
}

function renderAll() {
  renderPeriodSelector();
  renderMasterList();
  renderFlowTable("expense");
  renderFlowTable("income");
  renderCreditCardsPanel();
  renderNotesPanel(selectedPeriod, () => onDataChanged());
  renderPeriodNotesWidget(selectedPeriod, () => onDataChanged());
}

function buildBackupPayload() {
  const maasState = typeof getMaasVeYatirimState === "function" ? getMaasVeYatirimState() : {};
  return {
    version: 3,
    exportedAt: new Date().toISOString(),
    kalemler,
    periodEntriesMap,
    periods,
    selectedPeriod,
    creditCards,
    selectedCardId,
    notes: getNotesData(),
    infoNotes: getInfoNotesData(),
    noteGroups: getNoteGroupsData(),
    ...maasState
  };
}

function applyBackupPayload(data) {
  if (!data || typeof data !== "object") return;
  if (Array.isArray(data.kalemler)) kalemler = data.kalemler;
  if (data.periodEntriesMap && typeof data.periodEntriesMap === "object") {
    periodEntriesMap = data.periodEntriesMap;
  }
  if (Array.isArray(data.periods) && data.periods.length > 0) {
    periods = data.periods;
  }
  if (data.selectedPeriod) selectedPeriod = data.selectedPeriod;
  if (Array.isArray(data.creditCards)) creditCards = data.creditCards;
  if (data.selectedCardId) selectedCardId = data.selectedCardId;
  if (Array.isArray(data.notes)) replaceNotesData(data.notes);
  if (Array.isArray(data.infoNotes)) replaceInfoNotesData(data.infoNotes);
  if (Array.isArray(data.noteGroups)) replaceNoteGroupsData(data.noteGroups);
  if (typeof setMaasVeYatirimState === "function") {
    setMaasVeYatirimState(data);
  }
  ensurePeriodInitialized(selectedPeriod);
  onDataChanged({ skipDrive: true });
}

function setDriveStatus(text) {
  const el = document.getElementById("driveStatus");
  if (el) el.textContent = text;
}

async function findDriveBackupFileId() {
  const savedId = localStorage.getItem(STORAGE_KEYS.driveFileId);
  if (savedId) return savedId;
  const q = encodeURIComponent(`name='${DRIVE_BACKUP_FILENAME}' and trashed=false`);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
    headers: { Authorization: `Bearer ${driveAccessToken}` }
  });
  if (!res.ok) return "";
  const json = await res.json();
  if (json.files && json.files.length > 0) {
    localStorage.setItem(STORAGE_KEYS.driveFileId, json.files[0].id);
    return json.files[0].id;
  }
  return "";
}

async function loadFromGoogleDrive() {
  if (!driveAccessToken) return;
  try {
    setDriveStatus("Drive: Okunuyor...");
    const fileId = await findDriveBackupFileId();
    if (!fileId) {
      await syncToGoogleDrive(true);
      return;
    }
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${driveAccessToken}` }
    });
    if (!res.ok) {
      setDriveStatus("Drive: Bağlı (Yeni yedek hazır)");
      return;
    }
    const data = await res.json();
    applyBackupPayload(data);
    setDriveStatus("Drive: Yüklendi");
  } catch (err) {
    console.error("Drive okuma hatası:", err);
    setDriveStatus("Drive: Okuma hatası");
  }
}

async function syncToGoogleDrive(silent = false) {
  if (!driveAccessToken) {
    if (!silent) alert("Önce 'Drive Bağlan' butonuna tıklayın.");
    return;
  }
  try {
    setDriveStatus("Drive: Yazılıyor...");
    const payloadStr = JSON.stringify(buildBackupPayload());
    const fileId = await findDriveBackupFileId();

    const metadata = {
      name: DRIVE_BACKUP_FILENAME,
      mimeType: "application/json"
    };

    const boundary = "-------314159265358979323846";
    const body =
      `--${boundary}
` +
      `Content-Type: application/json; charset=UTF-8

` +
      `${JSON.stringify(metadata)}
` +
      `--${boundary}
` +
      `Content-Type: application/json

` +
      `${payloadStr}
` +
      `--${boundary}--`;

    const url = fileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;
    const method = fileId ? "PATCH" : "POST";

    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${driveAccessToken}`,
        "Content-Type": `multipart/related; boundary="${boundary}"`
      },
      body
    });

    if (res.ok) {
      const json = await res.json();
      if (json.id) localStorage.setItem(STORAGE_KEYS.driveFileId, json.id);
      const timeStr = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      setDriveStatus(`Drive: Senkron (${timeStr})`);
    } else {
      setDriveStatus("Drive: Yazma hatası");
    }
  } catch (err) {
    console.error("Drive yazma hatası:", err);
    setDriveStatus("Drive: Hata");
  }
}

function connectGoogleDrive() {
  const clientId = localStorage.getItem(STORAGE_KEYS.driveClientId) || DEFAULT_GOOGLE_CLIENT_ID;
  if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
    alert("Google kimlik servisi henüz yüklenmedi, birkaç saniye sonra tekrar deneyin.");
    return;
  }
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: DRIVE_SCOPE,
    callback: async (resp) => {
      if (resp && resp.access_token) {
        driveAccessToken = resp.access_token;
        setDriveStatus("Drive: Bağlı");
        await loadFromGoogleDrive();
      }
    }
  });
  tokenClient.requestAccessToken({ prompt: "" });
}

function showBrowserNotification({ title, body, tag }) {
  if (!("Notification" in window)) return;
  if (Notification.permission === "granted") {
    try {
      new Notification(title || "Hatırlatma", { body: body || "", tag: tag || undefined });
    } catch (e) {
      console.warn("Bildirim hatası:", e);
    }
  }
}

function setupMainEventListeners() {
  // Üst sekmeler (Çekmece aç/kapat)
  document.querySelectorAll(".top-btn[data-panel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.panel;
      const targetPanel = document.getElementById(targetId);
      if (!targetPanel) return;
      const wasOpen = targetPanel.classList.contains("open");
      document.querySelectorAll(".drawer-card").forEach((d) => d.classList.remove("open"));
      document.querySelectorAll(".top-btn[data-panel]").forEach((b) => b.classList.remove("active"));
      if (!wasOpen) {
        targetPanel.classList.add("open");
        btn.classList.add("active");
      }
    });
  });

  document.querySelectorAll(".drawer-card [data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest(".drawer-card");
      if (card) card.classList.remove("open");
      document.querySelectorAll(".top-btn[data-panel]").forEach((b) => b.classList.remove("active"));
    });
  });

  // Dönem seçimi ve yönetimi
  const periodMonth = document.getElementById("periodMonth");
  if (periodMonth) {
    periodMonth.addEventListener("change", () => {
      selectedPeriod = periodMonth.value;
      ensurePeriodInitialized(selectedPeriod);
      onDataChanged();
    });
  }

  const btnNewMonth = document.getElementById("btnNewMonth");
  if (btnNewMonth) {
    btnNewMonth.addEventListener("click", () => {
      const latest = periods.length ? periods[periods.length - 1] : selectedPeriod;
      const nextPeriod = shiftMonth(latest, 1);
      selectedPeriod = nextPeriod;
      ensurePeriodInitialized(selectedPeriod);
      onDataChanged();
    });
  }

  const btnDeleteMonth = document.getElementById("btnDeleteMonth");
  if (btnDeleteMonth) {
    btnDeleteMonth.addEventListener("click", () => {
      if (periods.length <= 1) {
        alert("En az bir dönem kalmalıdır.");
        return;
      }
      if (!confirm(`${selectedPeriod} dönemini silmek istediğinize emin misiniz?`)) return;
      delete periodEntriesMap[selectedPeriod];
      periods = periods.filter((p) => p !== selectedPeriod);
      selectedPeriod = periods[periods.length - 1] || getCurrentMonthValue();
      ensurePeriodInitialized(selectedPeriod);
      onDataChanged();
    });
  }

  // Drive butonları
  const btnDriveConnect = document.getElementById("btnDriveConnect");
  if (btnDriveConnect) btnDriveConnect.addEventListener("click", connectGoogleDrive);
  const btnDriveSync = document.getElementById("btnDriveSync");
  if (btnDriveSync) btnDriveSync.addEventListener("click", () => syncToGoogleDrive(false));

  // Bildirim izni
  const btnEnableNotify = document.getElementById("btnEnableNotify");
  if (btnEnableNotify) {
    btnEnableNotify.addEventListener("click", async () => {
      if (!("Notification" in window)) {
        alert("Tarayıcınız bildirimleri desteklemiyor.");
        return;
      }
      const perm = await Notification.requestPermission();
      alert(perm === "granted" ? "Bildirim izni verildi." : "Bildirim izni verilmedi.");
    });
  }

  // Hesap Kalemi Formu & Alt Kalemler
  const kalemMode = document.getElementById("kalemMode");
  const kalemInstallments = document.getElementById("kalemInstallments");
  const kalemTargetPeriod = document.getElementById("kalemTargetPeriod");
  if (kalemTargetPeriod && !kalemTargetPeriod.value) {
    kalemTargetPeriod.value = selectedPeriod;
  }

  if (kalemMode && kalemInstallments) {
    kalemMode.addEventListener("change", () => {
      kalemInstallments.style.display = kalemMode.value === "installment" ? "" : "none";
    });
  }

  const btnAddDraftSub = document.getElementById("btnAddDraftSub");
  if (btnAddDraftSub) {
    btnAddDraftSub.addEventListener("click", () => {
      draftSubItems.push({
        id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: "",
        defaultAmount: ""
      });
      renderDraftSubItems();
    });
  }

  const draftSubList = document.getElementById("draftSubList");
  if (draftSubList) {
    draftSubList.addEventListener("input", (e) => {
      const idx = e.target.dataset.subIdx;
      const field = e.target.dataset.subField;
      if (idx !== undefined && field && draftSubItems[Number(idx)]) {
        draftSubItems[Number(idx)][field] = e.target.value;
      }
    });
    draftSubList.addEventListener("click", (e) => {
      const remIdx = e.target.dataset.removeSubIdx;
      if (remIdx !== undefined) {
        draftSubItems.splice(Number(remIdx), 1);
        renderDraftSubItems();
      }
    });
  }

  const kalemForm = document.getElementById("kalemForm");
  if (kalemForm) {
    kalemForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const flow = document.getElementById("kalemFlow").value;
      const name = document.getElementById("kalemName").value.trim();
      const rawAmount = document.getElementById("kalemAmount").value;
      const defaultAmount = rawAmount !== "" ? Number(rawAmount) : "";
      const mode = document.getElementById("kalemMode").value;
      const installments = mode === "installment" ? Math.max(1, Number(document.getElementById("kalemInstallments").value) || 1) : 1;
      const startPeriod = document.getElementById("kalemTargetPeriod").value || selectedPeriod;

      if (!name) return;

      const cleanedSubItems = draftSubItems
        .filter((s) => (s.name || "").trim() !== "")
        .map((s) => ({
          id: s.id || `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: s.name.trim(),
          defaultAmount: s.defaultAmount !== "" && s.defaultAmount !== undefined ? Number(s.defaultAmount) : ""
        }));

      if (editingKalemId !== null) {
        const idx = kalemler.findIndex((k) => String(k.id) === String(editingKalemId));
        if (idx !== -1) {
          kalemler[idx] = {
            ...kalemler[idx],
            flow,
            name,
            defaultAmount,
            mode,
            installments,
            startPeriod,
            subItems: cleanedSubItems
          };

          // Aktif dönemdeki varsayılan tutarı da güncelle (eğer kalem aktifse)
          const targetFlows = flow === "both" ? ["expense", "income"] : [flow];
          for (const fl of targetFlows) {
            const pStore = (periodEntriesMap[selectedPeriod] || {})[fl] || {};
            if (pStore[kalemler[idx].id] && defaultAmount !== "") {
              pStore[kalemler[idx].id].amount = defaultAmount;
            }
          }
        }
        resetKalemForm();
      } else {
        const newKalem = {
          id: `kalem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          flow,
          name,
          defaultAmount,
          mode,
          installments,
          startPeriod,
          subItems: cleanedSubItems
        };
        kalemler.push(newKalem);
      }

      ensurePeriodInitialized(selectedPeriod);
      onDataChanged();
    });
  }

  const btnCancelKalemEdit = document.getElementById("btnCancelKalemEdit");
  if (btnCancelKalemEdit) {
    btnCancelKalemEdit.addEventListener("click", resetKalemForm);
  }

  const kalemMasterList = document.getElementById("kalemMasterList");
  if (kalemMasterList) {
    kalemMasterList.addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-edit-kalem-id]");
      if (editBtn) {
        startEditingKalem(editBtn.dataset.editKalemId);
        return;
      }
      const delBtn = e.target.closest("[data-del-kalem-id]");
      if (delBtn) {
        const delId = delBtn.dataset.delKalemId;
        if (!confirm("Bu hesap kalemini silmek istediğinize emin misiniz?")) return;
        kalemler = kalemler.filter((k) => String(k.id) !== String(delId));
        for (const p of Object.keys(periodEntriesMap)) {
          if (periodEntriesMap[p].expense) delete periodEntriesMap[p].expense[delId];
          if (periodEntriesMap[p].income) delete periodEntriesMap[p].income[delId];
        }
        if (String(editingKalemId) === String(delId)) resetKalemForm();
        onDataChanged();
      }
    });
  }

  // Ana Tablo Gider/Gelir Değişiklikleri
  const budgetWorkspace = document.getElementById("budgetWorkspace");
  if (budgetWorkspace) {
    budgetWorkspace.addEventListener("change", (e) => {
      const el = e.target;
      const flow = el.dataset.flow;
      const kalemId = el.dataset.kalemId;
      const subId = el.dataset.subId;
      const field = el.dataset.field;
      if (!flow || !kalemId || !field) return;

      ensurePeriodInitialized(selectedPeriod);
      const store = periodEntriesMap[selectedPeriod][flow];
      if (!store[kalemId]) {
        store[kalemId] = { amount: "", dueDate: "", note: "", paid: false, subEntries: {} };
      }

      if (field === "paidAll") {
        const checked = el.checked;
        store[kalemId].paid = checked;
        if (store[kalemId].subEntries) {
          for (const sKey of Object.keys(store[kalemId].subEntries)) {
            store[kalemId].subEntries[sKey].paid = checked;
          }
        }
        onDataChanged();
        return;
      }

      if (subId) {
        if (!store[kalemId].subEntries) store[kalemId].subEntries = {};
        if (!store[kalemId].subEntries[subId]) {
          store[kalemId].subEntries[subId] = { amount: "", dueDate: "", note: "", paid: false };
        }
        store[kalemId].subEntries[subId][field] = el.type === "checkbox" ? el.checked : el.value;
        onDataChanged();
        return;
      }

      store[kalemId][field] = el.type === "checkbox" ? el.checked : el.value;
      onDataChanged();
    });
  }

  // Kredi Kartları İşlemleri
  const btnAddCard = document.getElementById("btnAddCard");
  if (btnAddCard) {
    btnAddCard.addEventListener("click", () => {
      const input = document.getElementById("newCardBankInput");
      const bankName = (input ? input.value : "").trim();
      if (!bankName) return;
      const newCard = {
        id: `cc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        bankName,
        name: bankName,
        targetKalemId: "",
        expenses: []
      };
      creditCards.push(newCard);
      selectedCardId = newCard.id;
      if (input) input.value = "";
      onDataChanged();
    });
  }

  const ccSelect = document.getElementById("ccSelect");
  if (ccSelect) {
    ccSelect.addEventListener("change", () => {
      selectedCardId = ccSelect.value;
      onDataChanged({ skipDrive: true });
    });
  }

  const ccTargetKalemSelect = document.getElementById("ccTargetKalemSelect");
  if (ccTargetKalemSelect) {
    ccTargetKalemSelect.addEventListener("change", () => {
      const card = creditCards.find((c) => c.id === selectedCardId);
      if (!card) return;
      card.targetKalemId = ccTargetKalemSelect.value;
      onDataChanged();
    });
  }

  const btnDeleteCard = document.getElementById("btnDeleteCard");
  if (btnDeleteCard) {
    btnDeleteCard.addEventListener("click", () => {
      if (!selectedCardId) return;
      if (!confirm("Seçili kredi kartını silmek istediğinize emin misiniz?")) return;
      creditCards = creditCards.filter((c) => c.id !== selectedCardId);
      selectedCardId = creditCards[0] ? creditCards[0].id : "";
      onDataChanged();
    });
  }

  const ccExpenseForm = document.getElementById("ccExpenseForm");
  if (ccExpenseForm) {
    ccExpenseForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const card = creditCards.find((c) => c.id === selectedCardId);
      if (!card) {
        alert("Önce bir kredi kartı seçin veya ekleyin.");
        return;
      }
      const desc = document.getElementById("ccExpDesc").value.trim();
      const amount = Number(document.getElementById("ccExpAmount").value) || 0;
      const installments = Math.max(1, Number(document.getElementById("ccExpInstallments").value) || 1);
      const date = document.getElementById("ccExpDate").value;
      const startPeriod = document.getElementById("ccExpStartPeriod").value || selectedPeriod;

      if (!desc || amount <= 0) return;
      if (!Array.isArray(card.expenses)) card.expenses = [];

      if (editingCcExpenseId) {
        const exp = card.expenses.find((x) => x.id === editingCcExpenseId);
        if (exp) {
          exp.desc = desc;
          exp.amount = amount;
          exp.installments = installments;
          exp.date = date;
          exp.startPeriod = startPeriod;
        }
        editingCcExpenseId = null;
        document.getElementById("btnSaveCcExpense").textContent = "Listeye Ekle";
        document.getElementById("btnCancelCcEdit").style.display = "none";
      } else {
        card.expenses.push({
          id: `ccexp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          desc,
          amount,
          installments,
          date,
          startPeriod
        });
      }

      ccExpenseForm.reset();
      document.getElementById("ccExpInstallments").value = "1";
      document.getElementById("ccExpStartPeriod").value = selectedPeriod;
      onDataChanged();
    });
  }

  const btnCancelCcEdit = document.getElementById("btnCancelCcEdit");
  if (btnCancelCcEdit) {
    btnCancelCcEdit.addEventListener("click", () => {
      editingCcExpenseId = null;
      const form = document.getElementById("ccExpenseForm");
      if (form) form.reset();
      document.getElementById("ccExpInstallments").value = "1";
      document.getElementById("ccExpStartPeriod").value = selectedPeriod;
      document.getElementById("btnSaveCcExpense").textContent = "Listeye Ekle";
      btnCancelCcEdit.style.display = "none";
    });
  }

  const ccExpenseTableBody = document.getElementById("ccExpenseTableBody");
  if (ccExpenseTableBody) {
    ccExpenseTableBody.addEventListener("click", (e) => {
      const card = creditCards.find((c) => c.id === selectedCardId);
      if (!card) return;
      const editId = e.target.dataset.editCcExp;
      if (editId) {
        const exp = (card.expenses || []).find((x) => x.id === editId);
        if (!exp) return;
        editingCcExpenseId = exp.id;
        document.getElementById("ccExpDesc").value = exp.desc;
        document.getElementById("ccExpAmount").value = exp.amount;
        document.getElementById("ccExpInstallments").value = exp.installments;
        document.getElementById("ccExpDate").value = exp.date || "";
        document.getElementById("ccExpStartPeriod").value = exp.startPeriod || selectedPeriod;
        document.getElementById("btnSaveCcExpense").textContent = "Güncelle";
        document.getElementById("btnCancelCcEdit").style.display = "";
        return;
      }
      const delId = e.target.dataset.delCcExp;
      if (delId) {
        card.expenses = (card.expenses || []).filter((x) => x.id !== delId);
        onDataChanged();
      }
    });
  }
}

function bootstrap() {
  kalemler = loadJson(STORAGE_KEYS.kalemler, []);
  periodEntriesMap = loadJson(STORAGE_KEYS.periodEntries, {});
  periods = loadJson(STORAGE_KEYS.periods, [getCurrentMonthValue()]);
  selectedPeriod = loadJson(STORAGE_KEYS.selectedPeriod, getCurrentMonthValue());
  creditCards = loadJson(STORAGE_KEYS.creditCards, []);
  selectedCardId = loadJson(STORAGE_KEYS.selectedCardId, creditCards[0] ? creditCards[0].id : "");

  initNotesStorage();
  ensurePeriodInitialized(selectedPeriod);

  bindNotesUIEvents({
    getActivePeriod: () => selectedPeriod,
    onChanged: () => onDataChanged()
  });

  if (typeof initMaasEklentisi === "function") {
    initMaasEklentisi({
      getActivePeriod: () => selectedPeriod,
      getKalemler: () => kalemler,
      getPeriodEntriesMap: () => periodEntriesMap,
      onDataMutated: () => onDataChanged()
    });
  }

  initReportsModule({
    getState: () => {
      const maasState = typeof getMaasVeYatirimState === "function" ? getMaasVeYatirimState() : {};
      return {
        kalemler,
        periodEntriesMap,
        periods,
        selectedPeriod,
        creditCards,
        notes: getNotesData(),
        infoNotes: getInfoNotesData(),
        maasData: maasState.maasData || [],
        yatirimGecmis: maasState.yatirimGecmis || [],
        borclar: maasState.borclar || []
      };
    }
  });

  setupMainEventListeners();
  renderAll();

  checkDueReminders({
    onNotify: showBrowserNotification,
    onChanged: () => onDataChanged()
  });
  setInterval(() => {
    checkDueReminders({
      onNotify: showBrowserNotification,
      onChanged: () => onDataChanged()
    });
  }, 30000);
}

bootstrap();
