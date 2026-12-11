import { escapeHtml, formatDateTr, getCurrentMonthValue, shiftMonth } from "./reports.js";

const STORAGE_NOTES_KEY = "butce_notlar_v1";
const STORAGE_INFO_NOTES_KEY = "butce_bilgi_notlari_v1";
const STORAGE_NOTE_GROUPS_KEY = "butce_not_gruplari_v1";
const MAX_NOTE_LOGS_PER_NOTE = 25;

let notesData = [];
let infoNotesData = [];
let noteGroupsData = ["Genel", "Banka / Kart", "Faturalar", "Vergi & Resmi", "Kişisel"];

let editingNoteId = null;
let editingInfoNoteId = null;

function loadStorageJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function saveStorageJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error("LocalStorage kayıt hatası:", err);
  }
}

export function initNotesStorage() {
  const loadedNotes = loadStorageJson(STORAGE_NOTES_KEY, []);
  notesData = Array.isArray(loadedNotes)
    ? loadedNotes.map((n) => ({
        ...n,
        group: String(n.group || "Genel").trim() || "Genel",
        linkedInfoId: n.linkedInfoId || "",
        logs: Array.isArray(n.logs) ? n.logs.slice(-MAX_NOTE_LOGS_PER_NOTE) : []
      }))
    : [];

  const loadedInfo = loadStorageJson(STORAGE_INFO_NOTES_KEY, []);
  infoNotesData = Array.isArray(loadedInfo) ? loadedInfo : [];

  const loadedGroups = loadStorageJson(STORAGE_NOTE_GROUPS_KEY, null);
  if (Array.isArray(loadedGroups) && loadedGroups.length) {
    noteGroupsData = loadedGroups;
  }

  for (const n of notesData) {
    if (n.group && !noteGroupsData.includes(n.group)) {
      noteGroupsData.push(n.group);
    }
  }
}

export function getNotesData() {
  return notesData;
}

export function getInfoNotesData() {
  return infoNotesData;
}

export function getNoteGroupsData() {
  return noteGroupsData;
}

export function replaceNotesData(newNotes) {
  notesData = Array.isArray(newNotes)
    ? newNotes.map((n) => ({
        ...n,
        group: String(n.group || "Genel").trim() || "Genel",
        linkedInfoId: n.linkedInfoId || "",
        logs: Array.isArray(n.logs) ? n.logs.slice(-MAX_NOTE_LOGS_PER_NOTE) : []
      }))
    : [];
  saveStorageJson(STORAGE_NOTES_KEY, notesData);
}

export function replaceInfoNotesData(newInfoNotes) {
  infoNotesData = Array.isArray(newInfoNotes) ? newInfoNotes : [];
  saveStorageJson(STORAGE_INFO_NOTES_KEY, infoNotesData);
}

export function replaceNoteGroupsData(newGroups) {
  if (Array.isArray(newGroups) && newGroups.length) {
    noteGroupsData = newGroups;
    saveStorageJson(STORAGE_NOTE_GROUPS_KEY, noteGroupsData);
  }
}

export function ensureNoteGroup(groupName) {
  const clean = String(groupName || "").trim();
  if (!clean) return "Genel";
  if (!noteGroupsData.includes(clean)) {
    noteGroupsData.push(clean);
    saveStorageJson(STORAGE_NOTE_GROUPS_KEY, noteGroupsData);
  }
  return clean;
}

export function formatReminderTr(isoLocal) {
  if (!isoLocal) return "—";
  const parts = String(isoLocal).split("T");
  if (parts.length !== 2) return escapeHtml(isoLocal);
  return `${formatDateTr(parts[0])} ${parts[1].slice(0, 5)}`;
}

export function getRepeatLabel(rep) {
  switch (rep) {
    case "daily":
      return "Günlük";
    case "weekly":
      return "Haftalık";
    case "monthly":
      return "Aylık";
    case "yearly":
      return "Yıllık";
    default:
      return "Tek Sefer";
  }
}

function addDaysToIsoDate(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function addMonthsToIsoDate(isoDate, months) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const targetMonthIndex = y * 12 + (m - 1) + months;
  const ny = Math.floor(targetMonthIndex / 12);
  const nm = (targetMonthIndex % 12) + 1;
  const maxDay = new Date(ny, nm, 0).getDate();
  const nd = Math.min(d, maxDay);
  return `${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

export function computeNextReminderAt(currentIso, repeat) {
  if (!currentIso || !repeat || repeat === "none") return "";
  const [datePart, timePart = "09:00"] = String(currentIso).split("T");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return "";
  let nextDate = datePart;
  if (repeat === "daily") nextDate = addDaysToIsoDate(datePart, 1);
  else if (repeat === "weekly") nextDate = addDaysToIsoDate(datePart, 7);
  else if (repeat === "monthly") nextDate = addMonthsToIsoDate(datePart, 1);
  else if (repeat === "yearly") nextDate = addMonthsToIsoDate(datePart, 12);
  return `${nextDate}T${timePart.slice(0, 5)}`;
}

function getTodayIsoLocal() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function appendNoteLog(note, action, detail) {
  if (!Array.isArray(note.logs)) note.logs = [];
  note.logs.push({
    at: new Date().toISOString(),
    action: String(action || "Güncelleme"),
    detail: String(detail || "")
  });
  if (note.logs.length > MAX_NOTE_LOGS_PER_NOTE) {
    note.logs = note.logs.slice(-MAX_NOTE_LOGS_PER_NOTE);
  }
}

export function addOrUpdateNote(payload, onChanged) {
  const text = String(payload.text || "").trim();
  if (!text) return null;

  const group = ensureNoteGroup(payload.group || "Genel");
  const period = String(payload.period || "").trim();
  const dueDate = String(payload.dueDate || "").trim();
  const reminderAt = String(payload.reminderAt || "").trim();
  const repeat = String(payload.repeat || "none").trim();
  const linkedInfoId = String(payload.linkedInfoId || "").trim();

  if (payload.id) {
    const existing = notesData.find((n) => n.id === payload.id);
    if (existing) {
      const reminderChanged = existing.reminderAt !== reminderAt;
      existing.text = text;
      existing.group = group;
      existing.period = period;
      existing.dueDate = dueDate;
      existing.reminderAt = reminderAt;
      existing.repeat = repeat;
      existing.linkedInfoId = linkedInfoId;
      if (reminderChanged) {
        existing.notifiedFor = "";
      }
      appendNoteLog(existing, "Düzenlendi", `Grup: ${group}, Dönem: ${period || "Genel"}`);
      saveStorageJson(STORAGE_NOTES_KEY, notesData);
      if (onChanged) onChanged();
      return existing;
    }
  }

  const note = {
    id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    text,
    group,
    period,
    dueDate,
    reminderAt,
    repeat,
    linkedInfoId,
    done: false,
    notifiedFor: "",
    createdAt: new Date().toISOString(),
    logs: [
      {
        at: new Date().toISOString(),
        action: "Oluşturuldu",
        detail: `Grup: ${group}, Dönem: ${period || "Genel"}`
      }
    ]
  };

  notesData.unshift(note);
  saveStorageJson(STORAGE_NOTES_KEY, notesData);
  if (onChanged) onChanged();
  return note;
}

export function toggleNoteDone(id, onChanged) {
  const note = notesData.find((n) => n.id === id);
  if (!note) return;
  note.done = !note.done;
  appendNoteLog(note, note.done ? "Tamamlandı" : "Yeniden Açıldı", note.done ? "Yapıldı işaretlendi" : "Bekliyor durumuna alındı");
  saveStorageJson(STORAGE_NOTES_KEY, notesData);
  if (onChanged) onChanged();
}

export function deleteNote(id, onChanged) {
  notesData = notesData.filter((n) => n.id !== id);
  saveStorageJson(STORAGE_NOTES_KEY, notesData);
  if (onChanged) onChanged();
}

export function addOrUpdateInfoNote(payload, onChanged) {
  const topic = String(payload.topic || "").trim();
  const text = String(payload.text || "").trim();
  const category = String(payload.category || "").trim() || "Genel";
  const date = String(payload.date || "").trim() || getTodayIsoLocal();
  if (!topic || !text) return null;

  if (payload.id) {
    const existing = infoNotesData.find((x) => x.id === payload.id);
    if (existing) {
      existing.topic = topic;
      existing.text = text;
      existing.category = category;
      existing.date = date;
      existing.updatedAt = new Date().toISOString();
      saveStorageJson(STORAGE_INFO_NOTES_KEY, infoNotesData);
      if (onChanged) onChanged();
      return existing;
    }
  }

  const item = {
    id: `info_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    topic,
    text,
    category,
    date,
    createdAt: new Date().toISOString()
  };
  infoNotesData.unshift(item);
  saveStorageJson(STORAGE_INFO_NOTES_KEY, infoNotesData);
  if (onChanged) onChanged();
  return item;
}

export function deleteInfoNote(id, onChanged) {
  infoNotesData = infoNotesData.filter((x) => x.id !== id);
  for (const n of notesData) {
    if (n.linkedInfoId === id) {
      n.linkedInfoId = "";
    }
  }
  saveStorageJson(STORAGE_INFO_NOTES_KEY, infoNotesData);
  saveStorageJson(STORAGE_NOTES_KEY, notesData);
  if (onChanged) onChanged();
}

export function checkDueReminders({ onNotify, onChanged }) {
  const now = new Date();
  const nowIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  let changed = false;

  for (const note of notesData) {
    if (note.done || !note.reminderAt) continue;
    const dueStamp = String(note.reminderAt).slice(0, 16);
    if (dueStamp <= nowIso && note.notifiedFor !== dueStamp) {
      if (onNotify) {
        onNotify({
          title: "Bütçe & Not Hatırlatması",
          body: note.text,
          tag: `note_${note.id}_${dueStamp}`
        });
      }

      appendNoteLog(note, "Hatırlatma Tetiklendi", `${formatReminderTr(dueStamp)} zamanlı bildirim gönderildi`);

      if (note.repeat && note.repeat !== "none") {
        let nextAt = computeNextReminderAt(dueStamp, note.repeat);
        let guard = 0;
        while (nextAt && nextAt <= nowIso && guard < 36) {
          nextAt = computeNextReminderAt(nextAt, note.repeat);
          guard++;
        }
        note.reminderAt = nextAt || "";
        note.notifiedFor = "";
      } else {
        note.notifiedFor = dueStamp;
      }
      changed = true;
    }
  }

  if (changed) {
    saveStorageJson(STORAGE_NOTES_KEY, notesData);
    if (onChanged) onChanged();
  }
}

export function syncNotePeriodOptions(selectEl, periods, activePeriod) {
  if (!selectEl) return;
  const current = selectEl.value;
  selectEl.innerHTML = `<option value="">Genel (Dönemsiz)</option>`;
  const list = Array.isArray(periods) && periods.length ? periods : [getCurrentMonthValue()];
  for (const p of list) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    selectEl.appendChild(opt);
  }
  if (current && Array.from(selectEl.options).some((o) => o.value === current)) {
    selectEl.value = current;
  } else if (activePeriod && Array.from(selectEl.options).some((o) => o.value === activePeriod)) {
    selectEl.value = activePeriod;
  }
}

function syncNoteGroupDatalist() {
  const dl = document.getElementById("noteGroupList");
  if (!dl) return;
  dl.innerHTML = "";
  for (const g of noteGroupsData) {
    const opt = document.createElement("option");
    opt.value = g;
    dl.appendChild(opt);
  }
}

function syncLinkedInfoSelect(selectedId = "") {
  const sel = document.getElementById("noteLinkedInfoSelect");
  if (!sel) return;
  sel.innerHTML = `<option value="">Bilgi Notu Entegre Et (Opsiyonel)</option>`;
  for (const info of infoNotesData) {
    const opt = document.createElement("option");
    opt.value = info.id;
    opt.textContent = `[${info.category}] ${info.topic} (${formatDateTr(info.date)})`;
    sel.appendChild(opt);
  }
  sel.value = selectedId || "";
}

function openNormalNotModal(noteToEdit = null, activePeriod = "") {
  const modal = document.getElementById("normalNotModal");
  const titleEl = document.getElementById("normalNotModalBaslik");
  const textInput = document.getElementById("noteTextInput");
  const groupInput = document.getElementById("noteGroupInput");
  const periodSelect = document.getElementById("notePeriodSelect");
  const dueDateInput = document.getElementById("noteDueDateInput");
  const reminderAtInput = document.getElementById("noteReminderAtInput");
  const repeatSelect = document.getElementById("noteRepeatSelect");

  if (!modal) return;
  syncNoteGroupDatalist();

  if (noteToEdit) {
    editingNoteId = noteToEdit.id;
    if (titleEl) titleEl.textContent = "Normal Notu Düzelt";
    if (textInput) textInput.value = noteToEdit.text || "";
    if (groupInput) groupInput.value = noteToEdit.group || "Genel";
    if (periodSelect) periodSelect.value = noteToEdit.period || "";
    if (dueDateInput) dueDateInput.value = noteToEdit.dueDate || "";
    if (reminderAtInput) reminderAtInput.value = noteToEdit.reminderAt || "";
    if (repeatSelect) repeatSelect.value = noteToEdit.repeat || "none";
    syncLinkedInfoSelect(noteToEdit.linkedInfoId || "");
  } else {
    editingNoteId = null;
    if (titleEl) titleEl.textContent = "Yeni Normal Not";
    if (textInput) textInput.value = "";
    if (groupInput) groupInput.value = "Genel";
    if (periodSelect) {
      periodSelect.value = activePeriod || "";
    }
    if (dueDateInput) dueDateInput.value = "";
    if (reminderAtInput) reminderAtInput.value = "";
    if (repeatSelect) repeatSelect.value = "none";
    syncLinkedInfoSelect("");
  }

  modal.style.display = "flex";
}

function closeNormalNotModal() {
  const modal = document.getElementById("normalNotModal");
  if (modal) modal.style.display = "none";
  editingNoteId = null;
}

function openBilgiNotModal(infoToEdit = null) {
  const modal = document.getElementById("bilgiNotModal");
  const titleEl = document.getElementById("bilgiNotModalBaslik");
  const konuInput = document.getElementById("bnKonuInput");
  const katInput = document.getElementById("bnKategoriInput");
  const tarihInput = document.getElementById("bnTarihInput");
  const notInput = document.getElementById("bnNotInput");
  if (!modal) return;

  if (infoToEdit) {
    editingInfoNoteId = infoToEdit.id;
    if (titleEl) titleEl.textContent = "Bilgi Notunu Düzelt";
    if (konuInput) konuInput.value = infoToEdit.topic || "";
    if (katInput) katInput.value = infoToEdit.category || "";
    if (tarihInput) tarihInput.value = infoToEdit.date || getTodayIsoLocal();
    if (notInput) notInput.value = infoToEdit.text || "";
  } else {
    editingInfoNoteId = null;
    if (titleEl) titleEl.textContent = "Yeni Bilgi Notu";
    if (konuInput) konuInput.value = "";
    if (katInput) katInput.value = "";
    if (tarihInput) tarihInput.value = getTodayIsoLocal();
    if (notInput) notInput.value = "";
  }

  modal.style.display = "flex";
}

function closeBilgiNotModal() {
  const modal = document.getElementById("bilgiNotModal");
  if (modal) modal.style.display = "none";
  editingInfoNoteId = null;
}

function openNormalNotDetayModal(noteId) {
  const modal = document.getElementById("normalNotDetayModal");
  const icerik = document.getElementById("normalNotDetayIcerik");
  if (!modal || !icerik) return;

  const note = notesData.find((n) => n.id === noteId);
  if (!note) return;

  const linkedInfo = note.linkedInfoId ? infoNotesData.find((i) => i.id === note.linkedInfoId) : null;
  const logsHtml = Array.isArray(note.logs) && note.logs.length
    ? `<ul style="margin:6px 0 0 18px; padding:0;">${note.logs
        .slice()
        .reverse()
        .map((l) => `<li><strong>${escapeHtml(l.action)}</strong> (${escapeHtml(l.at ? l.at.replace("T", " ").slice(0, 16) : "")}): ${escapeHtml(l.detail || "")}</li>`)
        .join("")}</ul>`
    : `<div class="muted">Kayıtlı işlem geçmişi yok.</div>`;

  icerik.innerHTML = `
    <div><strong>Not:</strong> ${escapeHtml(note.text)}</div>
    <div><strong>Durum:</strong> ${note.done ? "Tamamlandı (Yapıldı)" : "Bekliyor"}</div>
    <div><strong>Grup:</strong> ${escapeHtml(note.group || "Genel")} | <strong>Dönem:</strong> ${escapeHtml(note.period || "Genel")}</div>
    <div><strong>Son Tarih:</strong> ${note.dueDate ? formatDateTr(note.dueDate) : "—"} | <strong>Hatırlatma:</strong> ${formatReminderTr(note.reminderAt)} (${getRepeatLabel(note.repeat)})</div>
    ${
      linkedInfo
        ? `<div style="padding:8px 10px; background:#eff6ff; border:1px solid #bfdbfe; border-radius:6px;">
             <strong>Entegre Bilgi Notu [${escapeHtml(linkedInfo.category)} - ${escapeHtml(linkedInfo.topic)}]:</strong><br/>
             <span>${escapeHtml(linkedInfo.text)}</span>
           </div>`
        : ""
    }
    <div style="border-top:1px solid #e2e8f0; padding-top:8px;">
      <strong>Not İşlem Geçmişi:</strong>
      ${logsHtml}
    </div>
  `;

  modal.style.display = "flex";
}

function closeNormalNotDetayModal() {
  const modal = document.getElementById("normalNotDetayModal");
  if (modal) modal.style.display = "none";
}

export function renderNotesPanel(activePeriod, onChanged) {
  const tbody = document.getElementById("notesTableBody");
  const periodBadge = document.getElementById("notesActivePeriodLabel");
  if (periodBadge) {
    periodBadge.textContent = activePeriod ? `Aktif Dönem: ${activePeriod}` : "Tüm Dönemler";
  }

  syncNoteGroupDatalist();
  syncLinkedInfoSelect();

  if (tbody) {
    tbody.innerHTML = "";

    // Görevi tamamlanan notlar başka/yeni dönem listesinde görünmesin;
    // kendi dönemindeki notlar ve tamamlanmamış notlar listelenir.
    const visibleNotes = notesData.filter((note) => {
      const p = String(note.period || "").trim();
      if (!activePeriod) return !note.done;
      if (p === activePeriod) return true;
      if (note.done) return false;
      if (!p) return true;
      return p < activePeriod;
    });

    if (!visibleNotes.length) {
      const tr = document.createElement("tr");
      tr.className = "empty-row";
      tr.innerHTML = `<td colspan="9">Bu dönem için aktif not bulunmuyor.</td>`;
      tbody.appendChild(tr);
    } else {
      for (const note of visibleNotes) {
        const linkedInfo = note.linkedInfoId ? infoNotesData.find((i) => i.id === note.linkedInfoId) : null;
        const tr = document.createElement("tr");
        if (note.done) tr.classList.add("row-paid");

        tr.innerHTML = `
          <td class="check-cell">
            <input type="checkbox" data-note-toggle="${note.id}" ${note.done ? "checked" : ""} />
          </td>
          <td class="note-text-cell">${escapeHtml(note.text)}</td>
          <td>${escapeHtml(note.group || "Genel")}</td>
          <td>${escapeHtml(note.period || "Genel")}</td>
          <td>${note.dueDate ? formatDateTr(note.dueDate) : "—"}</td>
          <td>${formatReminderTr(note.reminderAt)}</td>
          <td>${getRepeatLabel(note.repeat)}</td>
          <td>${linkedInfo ? `<span class="badge">${escapeHtml(linkedInfo.topic)}</span>` : "—"}</td>
          <td style="white-space:nowrap;">
            <button type="button" class="small-btn" data-note-detail="${note.id}">Ayrıntı</button>
            <button type="button" class="small-btn" data-note-edit="${note.id}">Düzelt</button>
            <button type="button" class="del-btn" data-note-del="${note.id}">Sil</button>
          </td>
        `;
        tbody.appendChild(tr);
      }
    }
  }

  renderBilgiNotlariList(onChanged);
}

function renderBilgiNotlariList(onChanged) {
  const tbody = document.getElementById("bilgiNotlariListe");
  if (!tbody) return;
  tbody.innerHTML = "";

  if (!infoNotesData.length) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    tr.innerHTML = `<td colspan="5">Henüz bilgi notu eklenmemiş.</td>`;
    tbody.appendChild(tr);
    return;
  }

  for (const item of infoNotesData) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${escapeHtml(item.topic)}</strong></td>
      <td>${escapeHtml(item.text)}</td>
      <td>${escapeHtml(item.category || "Genel")}</td>
      <td>${item.date ? formatDateTr(item.date) : "—"}</td>
      <td style="white-space:nowrap;">
        <button type="button" class="small-btn" data-info-edit="${item.id}">Düzelt</button>
        <button type="button" class="del-btn" data-info-del="${item.id}">Sil</button>
      </td>
    `;
    tbody.appendChild(tr);
  }
}

export function renderPeriodNotesWidget(activePeriod, onChanged) {
  const tbody = document.getElementById("periodNotesTableBody");
  const badge = document.getElementById("periodNotesTitleBadge");
  if (badge) badge.textContent = activePeriod || "";
  if (!tbody) return;

  tbody.innerHTML = "";

  // Görevi tamamlanan notlar yeni dönem listesinde görünmesin;
  // kendi döneminde görünür, yeni döneme geçildiğinde tamamlananlar gizlenir.
  const filtered = activePeriod
    ? notesData.filter((n) => {
        const p = String(n.period || "").trim();
        if (p === activePeriod) return true;
        if (n.done) return false;
        if (!p) return true;
        return p < activePeriod;
      })
    : notesData.filter((n) => !n.done);

  if (!filtered.length) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    tr.innerHTML = `<td colspan="3">Bu döneme ait aktif not yok.</td>`;
    tbody.appendChild(tr);
    return;
  }

  for (const note of filtered) {
    const tr = document.createElement("tr");
    if (note.done) tr.classList.add("row-paid");
    const periodTag = note.period && note.period !== activePeriod ? ` <span class="badge">Devir: ${escapeHtml(note.period)}</span>` : "";
    tr.innerHTML = `
      <td class="note-text-cell">${escapeHtml(note.text)}${periodTag}</td>
      <td>${note.dueDate ? formatDateTr(note.dueDate) : "—"}</td>
      <td class="check-cell">
        <input type="checkbox" data-period-note-toggle="${note.id}" ${note.done ? "checked" : ""} />
      </td>
    `;
    tbody.appendChild(tr);
  }
}

export function bindNotesUIEvents({ getActivePeriod, onChanged }) {
  const btnNormalNotAc = document.getElementById("btnNormalNotAc");
  const btnCloseNormalNotModal = document.getElementById("btnCloseNormalNotModal");
  const btnCancelNormalNotModal = document.getElementById("btnCancelNormalNotModal");
  const noteForm = document.getElementById("noteForm");

  const btnBilgiNotlariAc = document.getElementById("btnBilgiNotlariAc");
  const btnBilgiNotlariKapat = document.getElementById("btnBilgiNotlariKapat");
  const bilgiNotlariBolum = document.getElementById("bilgiNotlariBolum");
  const btnYeniBilgiNotuAc = document.getElementById("btnYeniBilgiNotuAc");
  const btnCloseBilgiNotModal = document.getElementById("btnCloseBilgiNotModal");
  const btnCancelBilgiNotModal = document.getElementById("btnCancelBilgiNotModal");
  const bilgiNotForm = document.getElementById("bilgiNotForm");

  const btnCloseNormalNotDetayModal = document.getElementById("btnCloseNormalNotDetayModal");
  const btnCancelNormalNotDetayModal = document.getElementById("btnCancelNormalNotDetayModal");

  const notesTableBody = document.getElementById("notesTableBody");
  const periodNotesTableBody = document.getElementById("periodNotesTableBody");
  const bilgiNotlariListe = document.getElementById("bilgiNotlariListe");

  if (btnNormalNotAc) {
    btnNormalNotAc.addEventListener("click", () => {
      openNormalNotModal(null, getActivePeriod ? getActivePeriod() : "");
    });
  }

  if (btnCloseNormalNotModal) btnCloseNormalNotModal.addEventListener("click", closeNormalNotModal);
  if (btnCancelNormalNotModal) btnCancelNormalNotModal.addEventListener("click", closeNormalNotModal);

  if (noteForm) {
    noteForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const textInput = document.getElementById("noteTextInput");
      const groupInput = document.getElementById("noteGroupInput");
      const periodSelect = document.getElementById("notePeriodSelect");
      const dueDateInput = document.getElementById("noteDueDateInput");
      const reminderAtInput = document.getElementById("noteReminderAtInput");
      const repeatSelect = document.getElementById("noteRepeatSelect");
      const linkedInfoSelect = document.getElementById("noteLinkedInfoSelect");

      addOrUpdateNote(
        {
          id: editingNoteId,
          text: textInput ? textInput.value : "",
          group: groupInput ? groupInput.value : "Genel",
          period: periodSelect ? periodSelect.value : "",
          dueDate: dueDateInput ? dueDateInput.value : "",
          reminderAt: reminderAtInput ? reminderAtInput.value : "",
          repeat: repeatSelect ? repeatSelect.value : "none",
          linkedInfoId: linkedInfoSelect ? linkedInfoSelect.value : ""
        },
        onChanged
      );
      closeNormalNotModal();
    });
  }

  if (btnBilgiNotlariAc && bilgiNotlariBolum) {
    btnBilgiNotlariAc.addEventListener("click", () => {
      const isHidden = bilgiNotlariBolum.style.display === "none" || !bilgiNotlariBolum.style.display;
      bilgiNotlariBolum.style.display = isHidden ? "block" : "none";
      if (isHidden) renderBilgiNotlariList(onChanged);
    });
  }

  if (btnBilgiNotlariKapat && bilgiNotlariBolum) {
    btnBilgiNotlariKapat.addEventListener("click", () => {
      bilgiNotlariBolum.style.display = "none";
    });
  }

  if (btnYeniBilgiNotuAc) {
    btnYeniBilgiNotuAc.addEventListener("click", () => openBilgiNotModal(null));
  }

  if (btnCloseBilgiNotModal) btnCloseBilgiNotModal.addEventListener("click", closeBilgiNotModal);
  if (btnCancelBilgiNotModal) btnCancelBilgiNotModal.addEventListener("click", closeBilgiNotModal);

  if (bilgiNotForm) {
    bilgiNotForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const konuInput = document.getElementById("bnKonuInput");
      const katInput = document.getElementById("bnKategoriInput");
      const tarihInput = document.getElementById("bnTarihInput");
      const notInput = document.getElementById("bnNotInput");

      addOrUpdateInfoNote(
        {
          id: editingInfoNoteId,
          topic: konuInput ? konuInput.value : "",
          category: katInput ? katInput.value : "Genel",
          date: tarihInput ? tarihInput.value : getTodayIsoLocal(),
          text: notInput ? notInput.value : ""
        },
        onChanged
      );
      closeBilgiNotModal();
    });
  }

  if (btnCloseNormalNotDetayModal) btnCloseNormalNotDetayModal.addEventListener("click", closeNormalNotDetayModal);
  if (btnCancelNormalNotDetayModal) btnCancelNormalNotDetayModal.addEventListener("click", closeNormalNotDetayModal);

  if (notesTableBody) {
    notesTableBody.addEventListener("change", (e) => {
      const id = e.target.dataset.noteToggle;
      if (id) {
        toggleNoteDone(id, onChanged);
      }
    });

    notesTableBody.addEventListener("click", (e) => {
      const detailId = e.target.dataset.noteDetail;
      if (detailId) {
        openNormalNotDetayModal(detailId);
        return;
      }
      const editId = e.target.dataset.noteEdit;
      if (editId) {
        const note = notesData.find((n) => n.id === editId);
        if (note) openNormalNotModal(note, getActivePeriod ? getActivePeriod() : "");
        return;
      }
      const delId = e.target.dataset.noteDel;
      if (delId) {
        deleteNote(delId, onChanged);
      }
    });
  }

  if (periodNotesTableBody) {
    periodNotesTableBody.addEventListener("change", (e) => {
      const id = e.target.dataset.periodNoteToggle;
      if (id) {
        toggleNoteDone(id, onChanged);
      }
    });
  }

  if (bilgiNotlariListe) {
    bilgiNotlariListe.addEventListener("click", (e) => {
      const editId = e.target.dataset.infoEdit;
      if (editId) {
        const info = infoNotesData.find((x) => x.id === editId);
        if (info) openBilgiNotModal(info);
        return;
      }
      const delId = e.target.dataset.infoDel;
      if (delId) {
        deleteInfoNote(delId, onChanged);
      }
    });
  }
}
