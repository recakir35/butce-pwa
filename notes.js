const STORAGE_NOTES_KEY = "butce_notes_v1";
const STORAGE_NOTE_GROUPS_KEY = "butce_note_groups_v1";
const STORAGE_INFO_NOTES_KEY = "butce_info_notes_v1";
const STORAGE_NOTIFIED_MAP_KEY = "butce_notified_reminders_v1";

let notesData = [];
let noteGroupsData = ["Genel", "Ödeme", "Hatırlatma", "Takip"];
let infoNotesData = [];
let notifiedMap = {};
let editingNoteId = null;

let hooks = {
  getActivePeriod: () => "",
  getRegisteredPeriods: () => [],
  onNotesChange: () => {}
};

const noteForm = document.getElementById("noteForm");
const noteTextInput = document.getElementById("noteTextInput");
const noteGroupInput = document.getElementById("noteGroupInput");
const noteGroupList = document.getElementById("noteGroupList");
const notePeriodSelect = document.getElementById("notePeriodSelect");
const noteDueDateInput = document.getElementById("noteDueDateInput");
const noteReminderAtInput = document.getElementById("noteReminderAtInput");
const noteRepeatSelect = document.getElementById("noteRepeatSelect");
const noteLinkedInfoSelect = document.getElementById("noteLinkedInfoSelect");
const notesTableBody = document.getElementById("notesTableBody");
const notesActivePeriodLabel = document.getElementById("notesActivePeriodLabel");

const periodNotesTableBody = document.getElementById("periodNotesTableBody");
const periodNotesTitleBadge = document.getElementById("periodNotesTitleBadge");

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function loadNotesFromStorage() {
  try {
    notesData = JSON.parse(localStorage.getItem(STORAGE_NOTES_KEY) || "[]");
    if (!Array.isArray(notesData)) notesData = [];
  } catch {
    notesData = [];
  }

  try {
    const savedGroups = JSON.parse(localStorage.getItem(STORAGE_NOTE_GROUPS_KEY) || "[]");
    if (Array.isArray(savedGroups) && savedGroups.length) {
      noteGroupsData = Array.from(new Set([...noteGroupsData, ...savedGroups.filter(Boolean)]));
    }
  } catch {}

  try {
    infoNotesData = JSON.parse(localStorage.getItem(STORAGE_INFO_NOTES_KEY) || "[]");
    if (!Array.isArray(infoNotesData)) infoNotesData = [];
  } catch {
    infoNotesData = [];
  }

  try {
    notifiedMap = JSON.parse(localStorage.getItem(STORAGE_NOTIFIED_MAP_KEY) || "{}");
    if (!notifiedMap || typeof notifiedMap !== "object") notifiedMap = {};
  } catch {
    notifiedMap = {};
  }
}

function saveNotesToStorage() {
  try {
    localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notesData));
    localStorage.setItem(STORAGE_NOTE_GROUPS_KEY, JSON.stringify(noteGroupsData));
    localStorage.setItem(STORAGE_INFO_NOTES_KEY, JSON.stringify(infoNotesData));
    localStorage.setItem(STORAGE_NOTIFIED_MAP_KEY, JSON.stringify(notifiedMap));
  } catch {}
  if (typeof hooks.onNotesChange === "function") {
    hooks.onNotesChange();
  }
}

export function getNotesData() {
  return notesData;
}

export function getNoteGroupsData() {
  return noteGroupsData;
}

export function getInfoNotesData() {
  return infoNotesData;
}

export function setNotesData(nextNotes, nextGroups = null, nextInfoNotes = null) {
  notesData = Array.isArray(nextNotes) ? nextNotes : [];
  if (Array.isArray(nextGroups) && nextGroups.length) {
    noteGroupsData = Array.from(new Set(["Genel", ...nextGroups.filter(Boolean)]));
  }
  if (Array.isArray(nextInfoNotes)) {
    infoNotesData = nextInfoNotes;
  }
  localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notesData));
  localStorage.setItem(STORAGE_NOTE_GROUPS_KEY, JSON.stringify(noteGroupsData));
  localStorage.setItem(STORAGE_INFO_NOTES_KEY, JSON.stringify(infoNotesData));
  renderNotesPanel();
}

export function openNormalNotModal(noteId = null) {
  editingNoteId = noteId || null;
  renderGroupOptions();
  renderLinkedInfoOptions();
  renderNotePeriodOptions();

  const modal = document.getElementById("normalNotModal");
  const baslik = document.getElementById("normalNotModalBaslik");
  const btnSave = document.getElementById("btnSaveNormalNot");

  if (editingNoteId) {
    const n = notesData.find((x) => x.id === editingNoteId);
    if (!n) return;
    if (baslik) baslik.textContent = "Normal Notu Düzelt";
    if (btnSave) btnSave.textContent = "Güncelle";
    if (noteTextInput) noteTextInput.value = n.text || "";
    if (noteGroupInput) noteGroupInput.value = n.group || "Genel";
    if (notePeriodSelect) notePeriodSelect.value = n.period || "";
    if (noteDueDateInput) noteDueDateInput.value = n.dueDate || "";
    if (noteReminderAtInput) noteReminderAtInput.value = n.reminderAt || "";
    if (noteRepeatSelect) noteRepeatSelect.value = n.repeat || "none";
    if (noteLinkedInfoSelect) noteLinkedInfoSelect.value = n.linkedInfoId || "";
  } else {
    if (baslik) baslik.textContent = "Yeni Normal Not";
    if (btnSave) btnSave.textContent = "Kaydet";
    noteForm?.reset();
    if (noteGroupInput) noteGroupInput.value = "Genel";
    if (notePeriodSelect) notePeriodSelect.value = hooks.getActivePeriod() || "";
    if (noteRepeatSelect) noteRepeatSelect.value = "none";
  }

  if (modal) {
    modal.style.display = "flex";
    setTimeout(() => noteTextInput?.focus(), 0);
  }
}

export function closeNormalNotModal() {
  editingNoteId = null;
  noteForm?.reset();
  const modal = document.getElementById("normalNotModal");
  if (modal) modal.style.display = "none";
}

export function addOrUpdateInfoNote(item, editIdx = null) {
  const kat = String(item.kategori || "Genel").trim() || "Genel";
  if (!noteGroupsData.includes(kat)) {
    noteGroupsData.push(kat);
  }
  const kayit = {
    id: editIdx !== null && infoNotesData[editIdx]?.id ? infoNotesData[editIdx].id : `bn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    konu: String(item.konu || "").trim(),
    not: String(item.not || "").trim(),
    kategori: kat,
    tarih: String(item.tarih || "").trim()
  };
  if (editIdx !== null && infoNotesData[editIdx]) {
    infoNotesData[editIdx] = kayit;
  } else {
    infoNotesData.push(kayit);
  }
  saveNotesToStorage();
  renderNotesPanel();
}

export function deleteInfoNote(idx) {
  const removed = infoNotesData[idx];
  infoNotesData.splice(idx, 1);
  if (removed?.id) {
    notesData = notesData.map((n) => (n.linkedInfoId === removed.id ? { ...n, linkedInfoId: "" } : n));
  }
  saveNotesToStorage();
  renderNotesPanel();
}

function renderGroupOptions() {
  if (noteGroupList) {
    noteGroupList.innerHTML = noteGroupsData.map((g) => `<option value="${escapeHtml(g)}"></option>`).join("");
  }
}

function renderLinkedInfoOptions() {
  if (!noteLinkedInfoSelect) return;
  const cur = noteLinkedInfoSelect.value;
  noteLinkedInfoSelect.innerHTML =
    `<option value="">Bilgi Notu Entegre Et (Opsiyonel)</option>` +
    infoNotesData
      .map((bn) => {
        const baslik = bn.konu ? `${bn.konu}: ` : "";
        return `<option value="${escapeHtml(bn.id)}">[${escapeHtml(bn.kategori)}] ${escapeHtml(baslik + bn.not.slice(0, 40))}</option>`;
      })
      .join("");
  noteLinkedInfoSelect.value = cur;
}

function renderNotePeriodOptions() {
  if (!notePeriodSelect) return;
  const prevVal = notePeriodSelect.value;
  const activePeriod = hooks.getActivePeriod();
  const periods = hooks.getRegisteredPeriods();
  const options = [`<option value="">Genel (Dönemsiz)</option>`];
  for (const p of periods) {
    options.push(`<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`);
  }
  notePeriodSelect.innerHTML = options.join("");
  if (prevVal && periods.includes(prevVal)) {
    notePeriodSelect.value = prevVal;
  } else if (activePeriod) {
    notePeriodSelect.value = activePeriod;
  }
}

function formatReminderLabel(remAt) {
  if (!remAt) return "";
  const d = new Date(remAt);
  if (Number.isNaN(d.getTime())) return remAt;
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function repeatLabel(rep) {
  if (rep === "daily") return "Günlük";
  if (rep === "weekly") return "Haftalık";
  if (rep === "monthly") return "Aylık";
  if (rep === "yearly") return "Yıllık";
  return "-";
}

function getNextOccurrence(dateStr, repeat) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "";
  if (repeat === "daily") d.setDate(d.getDate() + 1);
  else if (repeat === "weekly") d.setDate(d.getDate() + 7);
  else if (repeat === "monthly") d.setMonth(d.getMonth() + 1);
  else if (repeat === "yearly") d.setFullYear(d.getFullYear() + 1);
  else return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export async function requestNotificationPermissionManual() {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "default") {
    try {
      return await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }
  return Notification.permission;
}

function playReminderBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
  } catch {}
}

function showInAppReminderPopup(note, reminderTimeStr) {
  let container = document.getElementById("inAppReminderContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "inAppReminderContainer";
    container.style.cssText =
      "position:fixed; top:16px; right:16px; z-index:100000; display:flex; flex-direction:column; gap:10px; max-width:380px; width:calc(100vw - 32px);";
    document.body.appendChild(container);
  }

  const card = document.createElement("div");
  card.style.cssText =
    "background:#1e3a8a; color:#fff; border:2px solid #93c5fd; border-radius:10px; padding:14px 16px; box-shadow:0 12px 30px rgba(15,23,42,0.35); display:flex; flex-direction:column; gap:8px;";
  card.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
      <strong style="font-size:14px;">🔔 Not Hatırlatması</strong>
      <span style="font-size:12px; opacity:0.9;">${escapeHtml(formatReminderLabel(reminderTimeStr))}</span>
    </div>
    <div style="font-size:14px; line-height:1.4;">${escapeHtml(note.text)}</div>
    <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:4px;">
      <button type="button" class="btn-rem-done" style="background:#16a34a; color:#fff; border:none; border-radius:6px; padding:5px 10px; cursor:pointer; font-weight:600;">Yapıldı İşaretle</button>
      <button type="button" class="btn-rem-close" style="background:#e2e8f0; color:#0f172a; border:none; border-radius:6px; padding:5px 10px; cursor:pointer; font-weight:600;">Kapat</button>
    </div>
  `;

  card.querySelector(".btn-rem-close")?.addEventListener("click", () => card.remove());
  card.querySelector(".btn-rem-done")?.addEventListener("click", () => {
    const target = notesData.find((n) => n.id === note.id);
    if (target) {
      target.done = true;
      saveNotesToStorage();
      renderNotesPanel();
    }
    card.remove();
  });

  container.appendChild(card);
}

async function triggerSystemNotification(title, body, tag) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, { body, tag, requireInteraction: true });
        return;
      }
    }
  } catch {}

  try {
    new Notification(title, { body, tag });
  } catch {}
}

export function checkDueReminders() {
  const now = Date.now();
  let changed = false;

  for (const note of notesData) {
    if (note.done || !note.reminderAt) continue;
    const targetTime = new Date(note.reminderAt).getTime();
    if (Number.isNaN(targetTime) || targetTime > now) continue;

    const triggeredReminderAt = note.reminderAt;
    const notifyKey = `${note.id}__${triggeredReminderAt}`;
    if (notifiedMap[notifyKey]) continue;

    notifiedMap[notifyKey] = true;
    changed = true;

    playReminderBeep();
    showInAppReminderPopup(note, triggeredReminderAt);
    triggerSystemNotification("Bütçe & Not Hatırlatması", note.text, notifyKey);

    if (note.repeat && note.repeat !== "none") {
      const nextRem = getNextOccurrence(triggeredReminderAt, note.repeat);
      if (nextRem) {
        note.reminderAt = nextRem;
      }
    }
  }

  if (changed) {
    saveNotesToStorage();
    renderNotesPanel();
  }
}

function openNormalNotDetayModal(noteId) {
  const note = notesData.find((n) => n.id === noteId);
  if (!note) return;

  const linkedInfo = note.linkedInfoId ? infoNotesData.find((b) => b.id === note.linkedInfoId) : null;

  const modal = document.getElementById("normalNotDetayModal");
  const icerik = document.getElementById("normalNotDetayIcerik");
  if (!modal || !icerik) return;

  const linkedInfoHtml = linkedInfo
    ? `
      <div style="padding:10px 12px; background:#eff6ff; border:1px solid #bfdbfe; border-radius:8px;">
        <div style="font-size:12px; color:#1d4ed8; font-weight:700; margin-bottom:4px;">Entegre Bilgi Notu</div>
        ${linkedInfo.konu ? `<div><strong>Konu:</strong> ${escapeHtml(linkedInfo.konu)}</div>` : ""}
        <div><strong>Not:</strong> ${escapeHtml(linkedInfo.not)}</div>
        <div><strong>Kategori:</strong> ${escapeHtml(linkedInfo.kategori)} ${linkedInfo.tarih ? `| <strong>Tarih:</strong> ${escapeHtml(linkedInfo.tarih)}` : ""}</div>
      </div>
    `
    : "";

  icerik.innerHTML = `
    <div style="padding:10px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
      <div style="font-size:12px; color:#64748b; font-weight:600;">Not Metni</div>
      <div style="font-size:15px; font-weight:700; margin-top:2px;">${escapeHtml(note.text)}</div>
    </div>
    <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px;">
      <div style="padding:8px 10px; border:1px solid #e2e8f0; border-radius:8px;">
        <div style="font-size:12px; color:#64748b;">Grup</div>
        <strong>${escapeHtml(note.group || "Genel")}</strong>
      </div>
      <div style="padding:8px 10px; border:1px solid #e2e8f0; border-radius:8px;">
        <div style="font-size:12px; color:#64748b;">Dönem</div>
        <strong>${escapeHtml(note.period || "Genel (Dönemsiz)")}</strong>
      </div>
      <div style="padding:8px 10px; border:1px solid #e2e8f0; border-radius:8px;">
        <div style="font-size:12px; color:#64748b;">Son Tarih</div>
        <strong>${escapeHtml(note.dueDate || "-")}</strong>
      </div>
      <div style="padding:8px 10px; border:1px solid #e2e8f0; border-radius:8px;">
        <div style="font-size:12px; color:#64748b;">Durum</div>
        <strong>${note.done ? "Yapıldı" : "Bekliyor"}</strong>
      </div>
      <div style="padding:8px 10px; border:1px solid #e2e8f0; border-radius:8px;">
        <div style="font-size:12px; color:#64748b;">Hatırlatma</div>
        <strong>${escapeHtml(note.reminderAt ? formatReminderLabel(note.reminderAt) : "-")}</strong>
      </div>
      <div style="padding:8px 10px; border:1px solid #e2e8f0; border-radius:8px;">
        <div style="font-size:12px; color:#64748b;">Tekrar</div>
        <strong>${escapeHtml(repeatLabel(note.repeat))}</strong>
      </div>
    </div>
    ${linkedInfoHtml}
  `;

  modal.style.display = "flex";
}

function renderBilgiNotlariList() {
  const listeBody = document.getElementById("bilgiNotlariListe");
  if (!listeBody) return;
  if (!infoNotesData.length) {
    listeBody.innerHTML = `<tr><td colspan="5" class="item-meta">Henüz bilgi notu eklenmedi.</td></tr>`;
    return;
  }
  listeBody.innerHTML = infoNotesData
    .map(
      (bn, idx) => `
      <tr>
        <td><strong>${escapeHtml(bn.konu || "-")}</strong></td>
        <td>${escapeHtml(bn.not)}</td>
        <td><span class="badge">${escapeHtml(bn.kategori)}</span></td>
        <td>${escapeHtml(bn.tarih || "-")}</td>
        <td style="text-align:center; white-space:nowrap;">
          <button type="button" class="edit-btn" data-edit-bn-idx="${idx}">Düzelt</button>
          <button type="button" class="del-btn" data-delete-bn-idx="${idx}">Sil</button>
        </td>
      </tr>
    `
    )
    .join("");
}

export function renderNotesPanel() {
  const activePeriod = hooks.getActivePeriod() || "";
  renderGroupOptions();
  renderLinkedInfoOptions();
  renderNotePeriodOptions();
  renderBilgiNotlariList();

  if (notesActivePeriodLabel) {
    notesActivePeriodLabel.textContent = activePeriod ? `Aktif Dönem: ${activePeriod}` : "Tüm Notlar";
  }

  const visibleNotes = notesData.filter((n) => {
    const notePeriod = String(n.period || "").trim();
    // Kendi dönemi seçiliyse (eski veya yeni fark etmeksizin) görünür
    if (activePeriod && notePeriod === activePeriod) {
      return true;
    }
    // Başka bir döneme geçildiğinde görevi tamamlanan notları gizle
    if (n.done && activePeriod && notePeriod && notePeriod !== activePeriod) {
      return false;
    }
    return true;
  });

  if (notesTableBody) {
    if (!visibleNotes.length) {
      notesTableBody.innerHTML = `<tr><td colspan="9" class="item-meta">Görüntülenecek not bulunmuyor. "+ Normal Not" butonuna tıklayarak yeni not ekleyebilirsiniz.</td></tr>`;
    } else {
      notesTableBody.innerHTML = visibleNotes
        .map((n) => {
          const linkedInfo = n.linkedInfoId ? infoNotesData.find((b) => b.id === n.linkedInfoId) : null;
          const noteTextHtml = linkedInfo
            ? `<span class="note-click-detail" data-note-detail-id="${escapeHtml(n.id)}" style="${n.done ? "text-decoration:line-through; opacity:0.65;" : ""} cursor:pointer; color:#1d4ed8; font-weight:600; text-decoration:underline; text-decoration-style:dotted;">${escapeHtml(n.text)}</span>`
            : `<span style="${n.done ? "text-decoration:line-through; opacity:0.65;" : ""}">${escapeHtml(n.text)}</span>`;

          return `
            <tr data-note-id="${escapeHtml(n.id)}">
              <td style="text-align:center;">
                <input type="checkbox" class="note-check" ${n.done ? "checked" : ""} />
              </td>
              <td>${noteTextHtml}</td>
              <td><span class="badge">${escapeHtml(n.group || "Genel")}</span></td>
              <td>${escapeHtml(n.period || "Genel")}</td>
              <td>${escapeHtml(n.dueDate || "-")}</td>
              <td>${escapeHtml(n.reminderAt ? formatReminderLabel(n.reminderAt) : "-")}</td>
              <td>${escapeHtml(repeatLabel(n.repeat))}</td>
              <td>${linkedInfo ? `<span class="badge">${escapeHtml(linkedInfo.konu || linkedInfo.kategori)}</span>` : "-"}</td>
              <td style="text-align:center; white-space:nowrap;">
                <button type="button" class="edit-btn note-edit" data-edit-note-id="${escapeHtml(n.id)}">Düzelt</button>
                <button type="button" class="del-btn note-delete" data-delete-note-id="${escapeHtml(n.id)}">Sil</button>
              </td>
            </tr>
          `;
        })
        .join("");
    }
  }

  renderPeriodNotesWidget(activePeriod);
}

function renderPeriodNotesWidget(activePeriod) {
  if (!periodNotesTableBody) return;
  if (periodNotesTitleBadge) {
    periodNotesTitleBadge.textContent = activePeriod || "";
  }

  const filtered = activePeriod
    ? notesData.filter((n) => String(n.period || "").trim() === activePeriod)
    : [];

  if (!filtered.length) {
    periodNotesTableBody.innerHTML = `<tr><td colspan="3" class="item-meta">Bu dönem için not bulunmuyor.</td></tr>`;
    return;
  }

  periodNotesTableBody.innerHTML = filtered
    .map((n) => {
      const noteTextHtml = `<span class="note-click-detail" data-note-detail-id="${escapeHtml(n.id)}" title="Ayrıntıyı görüntülemek için tıklayın" style="${n.done ? "text-decoration:line-through; opacity:0.65;" : ""} cursor:pointer; color:#1d4ed8; font-weight:600; text-decoration:underline; text-decoration-style:dotted;">${escapeHtml(n.text)}</span>`;

      return `
        <tr data-note-id="${escapeHtml(n.id)}">
          <td>${noteTextHtml}</td>
          <td>${escapeHtml(n.dueDate || "-")}</td>
          <td>
            <label class="paid-box">
              <input type="checkbox" class="period-note-check" ${n.done ? "checked" : ""} />
              <span>${n.done ? "Yapıldı" : "Bekliyor"}</span>
            </label>
          </td>
        </tr>
      `;
    })
    .join("");
}

export function initNotesModule(customHooks = {}) {
  hooks = { ...hooks, ...customHooks };
  loadNotesFromStorage();
  renderNotesPanel();

  if (noteForm) {
    noteForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = noteTextInput?.value.trim() || "";
      if (!text) return;

      const reminderVal = noteReminderAtInput?.value || "";
      if (reminderVal) {
        await requestNotificationPermissionManual();
      }

      const group = noteGroupInput?.value.trim() || "Genel";
      if (!noteGroupsData.includes(group)) {
        noteGroupsData.push(group);
      }

      if (editingNoteId) {
        const idx = notesData.findIndex((n) => n.id === editingNoteId);
        if (idx !== -1) {
          notesData[idx] = {
            ...notesData[idx],
            text,
            group,
            period: notePeriodSelect?.value || "",
            dueDate: noteDueDateInput?.value || "",
            reminderAt: reminderVal,
            repeat: noteRepeatSelect?.value || "none",
            linkedInfoId: noteLinkedInfoSelect?.value || ""
          };
        }
      } else {
        notesData.unshift({
          id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          text,
          group,
          period: notePeriodSelect?.value || "",
          dueDate: noteDueDateInput?.value || "",
          reminderAt: reminderVal,
          repeat: noteRepeatSelect?.value || "none",
          linkedInfoId: noteLinkedInfoSelect?.value || "",
          done: false
        });
      }

      closeNormalNotModal();
      saveNotesToStorage();
      renderNotesPanel();
      checkDueReminders();
    });
  }

  if (notesTableBody) {
    notesTableBody.addEventListener("change", (e) => {
      if (!e.target.classList.contains("note-check")) return;
      const tr = e.target.closest("[data-note-id]");
      const id = tr?.dataset.noteId;
      const target = notesData.find((n) => n.id === id);
      if (!target) return;
      target.done = e.target.checked;
      saveNotesToStorage();
      renderNotesPanel();
    });

    notesTableBody.addEventListener("click", (e) => {
      const detailTrigger = e.target.closest("[data-note-detail-id]");
      if (detailTrigger) {
        const noteId = detailTrigger.dataset.noteDetailId;
        openNormalNotDetayModal(noteId);
        return;
      }

      const editId = e.target.dataset.editNoteId;
      if (editId) {
        openNormalNotModal(editId);
        return;
      }

      const delId = e.target.dataset.deleteNoteId;
      if (!delId) return;
      notesData = notesData.filter((n) => n.id !== delId);
      saveNotesToStorage();
      renderNotesPanel();
    });
  }

  if (periodNotesTableBody) {
    periodNotesTableBody.addEventListener("change", (e) => {
      if (!e.target.classList.contains("period-note-check")) return;
      const tr = e.target.closest("[data-note-id]");
      const id = tr?.dataset.noteId;
      const target = notesData.find((n) => n.id === id);
      if (!target) return;
      target.done = e.target.checked;
      saveNotesToStorage();
      renderNotesPanel();
    });

    periodNotesTableBody.addEventListener("click", (e) => {
      const detailTrigger = e.target.closest("[data-note-detail-id]");
      if (detailTrigger) {
        openNormalNotDetayModal(detailTrigger.dataset.noteDetailId);
      }
    });
  }

  checkDueReminders();

  setInterval(() => {
    checkDueReminders();
  }, 5000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      checkDueReminders();
    }
  });
  window.addEventListener("focus", () => {
    checkDueReminders();
  });
  window.addEventListener("pageshow", () => {
    checkDueReminders();
  });
}
