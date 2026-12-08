const STORAGE_NOTES_KEY = "butce_notes_v1";
const STORAGE_NOTE_GROUPS_KEY = "butce_note_groups_v1";
const STORAGE_INFO_NOTES_KEY = "butce_info_notes_v1";
const STORAGE_NOTIFIED_MAP_KEY = "butce_notified_reminders_v1";
const STORAGE_TASKS_KEY = "butce_tasks_v1";

export const HOME_NET_HEARTBEAT_URL =
  "https://script.google.com/macros/s/AKfycbxpkKWm5Lmi0gieRJdbZvlrmibFcMGTTKBC6e4QYZ2o3Bpn4jUDDLWjOnyajmFaQ54G/exec";
export const HOME_NET_MAX_AGE_MINUTES = 10;
export const MAX_TASK_LOGS_PER_TASK = 200;
export const MAX_HOURLY_SNAPSHOT_DAYS = 14;

let notesData = [];
let noteGroupsData = ["Genel", "Ödeme", "Hatırlatma", "Takip"];
let infoNotesData = [];
let notifiedMap = {};
let tasksData = [];
let editingNoteId = null;
let heartbeatSyncInFlight = false;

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

function getTodayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getNowDateTimeStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatLocalDateTimeFromMs(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "-";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getActiveHeartbeatUrl() {
  const inputVal = document.getElementById("gorevModemUrlInput")?.value.trim();
  if (inputVal && /^https?:\/\//i.test(inputVal)) return inputVal;
  const activeTask = tasksData.find((t) => t.active && t.modemUrl && /^https?:\/\//i.test(t.modemUrl));
  if (activeTask) return activeTask.modemUrl.trim();
  return HOME_NET_HEARTBEAT_URL;
}

function getSlotKey(dateObj, task) {
  const pad = (n) => String(n).padStart(2, "0");
  const dateStr = `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
  const [startH, startM] = String(task.time || "00:00").split(":").map((x) => Number(x) || 0);
  const startTotalMin = startH * 60 + startM;
  const curTotalMin = dateObj.getHours() * 60 + dateObj.getMinutes();

  if (curTotalMin < startTotalMin) return null;

  if (task.repeatType === "daily") {
    return `${dateStr}_daily_${pad(startH)}:${pad(startM)}`;
  }

  if (task.repeatType === "hours") {
    const stepMin = Math.max(1, Number(task.interval) || 1) * 60;
    const slotIndex = Math.floor((curTotalMin - startTotalMin) / stepMin);
    return `${dateStr}_hours_${slotIndex}`;
  }

  const stepMin = Math.max(1, Number(task.interval) || 1);
  const slotIndex = Math.floor((curTotalMin - startTotalMin) / stepMin);
  return `${dateStr}_minutes_${slotIndex}`;
}

function compactTasksForStorage(list) {
  if (!Array.isArray(list)) return [];
  return list.map((t) => {
    const logs = Array.isArray(t.logs) ? t.logs.slice(0, MAX_TASK_LOGS_PER_TASK) : [];
    return {
      ...t,
      logs
    };
  });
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

  try {
    tasksData = JSON.parse(localStorage.getItem(STORAGE_TASKS_KEY) || "[]");
    if (!Array.isArray(tasksData)) tasksData = [];
    tasksData = compactTasksForStorage(tasksData);
  } catch {
    tasksData = [];
  }
}

function saveNotesToStorage() {
  tasksData = compactTasksForStorage(tasksData);
  try {
    localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notesData));
    localStorage.setItem(STORAGE_NOTE_GROUPS_KEY, JSON.stringify(noteGroupsData));
    localStorage.setItem(STORAGE_INFO_NOTES_KEY, JSON.stringify(infoNotesData));
    localStorage.setItem(STORAGE_NOTIFIED_MAP_KEY, JSON.stringify(notifiedMap));
    localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(tasksData));
  } catch {
    // Kota aşımı durumunda eski logları kırpıp yeniden dene
    tasksData = tasksData.map((t) => ({
      ...t,
      logs: Array.isArray(t.logs) ? t.logs.slice(0, 30) : []
    }));
    try {
      localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(tasksData));
    } catch {}
  }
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

export function getTasksData() {
  return tasksData;
}

export function setNotesData(nextNotes, nextGroups = null, nextInfoNotes = null, nextTasks = null) {
  notesData = Array.isArray(nextNotes) ? nextNotes : [];
  if (Array.isArray(nextGroups) && nextGroups.length) {
    noteGroupsData = Array.from(new Set(["Genel", ...nextGroups.filter(Boolean)]));
  }
  if (Array.isArray(nextInfoNotes)) {
    infoNotesData = nextInfoNotes;
  }
  if (Array.isArray(nextTasks)) {
    tasksData = compactTasksForStorage(nextTasks);
  }
  localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notesData));
  localStorage.setItem(STORAGE_NOTE_GROUPS_KEY, JSON.stringify(noteGroupsData));
  localStorage.setItem(STORAGE_INFO_NOTES_KEY, JSON.stringify(infoNotesData));
  localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(tasksData));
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

export function addModemTask(taskInput) {
  const task = {
    id: `tsk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: String(taskInput.title || "Ev Modemi Aktiflik Kontrolü").trim(),
    modemUrl: String(taskInput.modemUrl || HOME_NET_HEARTBEAT_URL).trim(),
    startDate: String(taskInput.startDate || getTodayStr()).trim(),
    endDate: String(taskInput.endDate || getTodayStr()).trim(),
    repeatType: String(taskInput.repeatType || "daily").trim(),
    interval: Math.max(1, Number(taskInput.interval) || 30),
    time: String(taskInput.time || "09:00").trim(),
    active: true,
    lastSlotKey: "",
    lastStatus: "Bekleniyor",
    lastCheckedAt: "",
    logs: []
  };
  tasksData.unshift(task);
  saveNotesToStorage();
  renderGorevlerList();
  checkScheduledTasks();
}

export function deleteModemTask(taskId) {
  tasksData = tasksData.filter((t) => t.id !== taskId);
  saveNotesToStorage();
  renderGorevlerList();
}

export function toggleModemTaskActive(taskId) {
  const t = tasksData.find((x) => x.id === taskId);
  if (!t) return;
  t.active = !t.active;
  saveNotesToStorage();
  renderGorevlerList();
}

function isPrivateIpAddress(hostname) {
  const h = String(hostname || "").trim().toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1") return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  const m172 = h.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function syncTransitionsIntoTasks(transitions) {
  if (!Array.isArray(transitions) || !transitions.length) return false;
  if (!Array.isArray(tasksData) || !tasksData.length) return false;

  let anyChanged = false;

  for (const task of tasksData) {
    if (!Array.isArray(task.logs)) task.logs = [];
    const existingKeys = new Set(
      task.logs.map((lg) => lg.transitionId || `${lg.checkedAt || ""}__${lg.status || ""}__${lg.transition || ""}`)
    );

    const additions = [];
    for (const tr of transitions) {
      const label = tr.transition || `${tr.fromState || "?"} → ${tr.toState || tr.status || "?"}`;
      if (label !== "Aktif → Pasif" && label !== "Pasif → Aktif") continue;
      const checkedAt = tr.checkedAt || formatLocalDateTimeFromMs(new Date(tr.lastSeen || Date.now()).getTime());
      const uniqueKey = tr.id || `${checkedAt}__${tr.status || ""}__${label}`;
      if (existingKeys.has(uniqueKey)) continue;

      existingKeys.add(uniqueKey);
      additions.push({
        transitionId: uniqueKey,
        checkedAt,
        status: tr.status === "Aktif" ? "Aktif" : "Pasif",
        transition: label,
        reason: tr.reason || `Durum geçişi (${label})`,
        source: "Geçiş Kaydı"
      });
    }

    if (additions.length) {
      additions.sort((a, b) => String(b.checkedAt).localeCompare(String(a.checkedAt)));
      task.logs = [...additions, ...task.logs].slice(0, MAX_TASK_LOGS_PER_TASK);
      const latest = task.logs[0];
      if (latest) {
        task.lastStatus = latest.status;
        task.lastCheckedAt = latest.checkedAt;
        task.lastReason = latest.reason || "";
      }
      anyChanged = true;
    }
  }

  if (anyChanged) {
    saveNotesToStorage();
    renderGorevlerList();
  }
  return anyChanged;
}

function evaluateHeartbeatJson(json, elapsedMs = 0) {
  if (!json || typeof json !== "object") return null;

  if (json.lastSeen) {
    const lastSeenMs = new Date(json.lastSeen).getTime();
    if (!Number.isNaN(lastSeenMs) && lastSeenMs > 0) {
      const diffMinutes = (Date.now() - lastSeenMs) / 60000;
      const roundedMin = Math.round(diffMinutes * 10) / 10;
      const isOnline = diffMinutes <= HOME_NET_MAX_AGE_MINUTES;
      const timeText = new Date(lastSeenMs).toLocaleTimeString("tr-TR", {
        hour: "2-digit",
        minute: "2-digit"
      });
      return {
        online: isOnline,
        lastSeen: json.lastSeen,
        minutesAgo: roundedMin,
        transitions: Array.isArray(json.transitions) ? json.transitions : [],
        reason: isOnline
          ? `Ev ağı Aktif (Son sinyal: ${timeText} · ${roundedMin} dk önce)`
          : `Ev ağı Pasif (Son sinyal: ${timeText} · ${roundedMin} dk önce)`
      };
    }
  }

  if (typeof json.active === "boolean") {
    return {
      online: json.active,
      reason: json.active ? `Ev durumu Aktif (${elapsedMs} ms)` : "Ev modem/durum kaydı Pasif"
    };
  }

  if (typeof json.online === "boolean") {
    return {
      online: json.online,
      reason: json.online ? `Ev durumu Aktif (${elapsedMs} ms)` : "Ev modem/durum kaydı Pasif"
    };
  }

  return null;
}

async function checkModemReachable(modemUrl) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { online: false, reason: "Bağlandığınız cihazda internet erişimi yok" };
  }

  let targetUrl = String(modemUrl || "").trim() || getActiveHeartbeatUrl();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    return { online: false, reason: "Geçersiz adres formatı" };
  }

  const isLocalPrivateIp = isPrivateIpAddress(parsedUrl.hostname);

  if (isLocalPrivateIp) {
    try {
      const localController = new AbortController();
      const localTimer = setTimeout(() => localController.abort(), 1600);
      const localRes = await fetch(`/modem-status?host=${encodeURIComponent(parsedUrl.hostname)}`, {
        cache: "no-store",
        signal: localController.signal
      });
      clearTimeout(localTimer);

      if (localRes.ok) {
        const data = await localRes.json();
        if (typeof data.online === "boolean") {
          return {
            online: data.online,
            reason: data.online ? "Ev modem/adres yanıtı Aktif" : "Ev modem/adres yanıtı Pasif"
          };
        }
      }
    } catch {
      // Uzak/doğrudan kontrole geç
    }
  }

  // Okuma isteğinde ?ping=1 varsa çıkararak yalnızca durum okumasını garanti et
  parsedUrl.searchParams.delete("ping");
  parsedUrl.searchParams.set("_ts", String(Date.now()));
  const probeUrl = parsedUrl.toString();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const t0 = performance.now();

  try {
    const res = await fetch(probeUrl, {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal
    });
    const elapsedMs = Math.round(performance.now() - t0);
    clearTimeout(timer);

    const rawText = await res.text();
    try {
      const json = JSON.parse(rawText);
      const hbResult = evaluateHeartbeatJson(json, elapsedMs);
      if (hbResult) return hbResult;
    } catch {
      // JSON değilse HTTP durumuna bak
    }

    if (res.ok) {
      return {
        online: true,
        reason: `Ev adresi erişilebilir / Aktif (${elapsedMs} ms)`
      };
    }

    return {
      online: false,
      reason: `Ev adresi yanıt vermedi (HTTP ${res.status})`
    };
  } catch {
    clearTimeout(timer);
    return {
      online: false,
      reason: isLocalPrivateIp
        ? "Yerel IP (192.168.x.x) dış ağdan erişilemez; uzak durum/heartbeat URL kullanın"
        : "Ev modem/durum adresine ulaşılamadı (Pasif)"
    };
  }
}

export async function sendManualHeartbeatPing(customUrl = "") {
  let targetUrl = String(customUrl || "").trim() || getActiveHeartbeatUrl();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }
  const parsedUrl = new URL(targetUrl);
  parsedUrl.searchParams.set("ping", "1");
  parsedUrl.searchParams.set("_ts", String(Date.now()));

  const res = await fetch(parsedUrl.toString(), {
    method: "GET",
    cache: "no-store",
    redirect: "follow"
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = await res.json();
  await refreshHomeNetHeartbeatBadge(true);
  return json;
}

export async function refreshHomeNetHeartbeatBadge(force = false) {
  const badge = document.getElementById("evAgHeartbeatDurumRozet");
  if (!badge) return null;
  if (heartbeatSyncInFlight && !force) return null;

  heartbeatSyncInFlight = true;
  try {
    badge.textContent = "Ev Ağı: Kontrol ediliyor...";
    badge.style.background = "#e2e8f0";
    badge.style.color = "#334155";

    const result = await checkModemReachable(getActiveHeartbeatUrl());
    if (result && Array.isArray(result.transitions) && result.transitions.length) {
      syncTransitionsIntoTasks(result.transitions);
    }
    const isOnline = Boolean(result && result.online);
    const minText = typeof result?.minutesAgo === "number" ? ` (${result.minutesAgo} dk önce)` : "";

    badge.textContent = isOnline
      ? `Ev Ağı: Aktif${minText}`
      : `Ev Ağı: Değil${minText}`;
    badge.title = result?.reason || "";
    badge.style.background = isOnline ? "#dcfce7" : "#fee2e2";
    badge.style.color = isOnline ? "#15803d" : "#b91c1c";

    const modalEl = document.getElementById("saatlikDurumModal");
    if (modalEl && modalEl.style.display === "flex") {
      const rows = buildHourlyStatusRows(result);
      renderSaatlikDurumRows(rows, result);
    }

    return result;
  } finally {
    heartbeatSyncInFlight = false;
  }
}

export async function runModemCheckForTask(taskId, manual = false) {
  const task = tasksData.find((t) => t.id === taskId);
  if (!task) return;

  const checkResult = await checkModemReachable(task.modemUrl);
  const isOnline = Boolean(checkResult && checkResult.online);
  const reason = (checkResult && checkResult.reason) || "";
  const stamp = getNowDateTimeStr();
  const statusText = isOnline ? "Aktif" : "Pasif";

  task.lastStatus = statusText;
  task.lastCheckedAt = stamp;
  task.lastReason = reason;
  if (!Array.isArray(task.logs)) task.logs = [];
  task.logs.unshift({
    checkedAt: stamp,
    status: statusText,
    reason,
    source: manual ? "Manuel" : "Zamanlı"
  });
  if (task.logs.length > MAX_TASK_LOGS_PER_TASK) {
    task.logs = task.logs.slice(0, MAX_TASK_LOGS_PER_TASK);
  }

  saveNotesToStorage();
  renderGorevlerList();
}

export async function checkScheduledTasks() {
  const now = new Date();
  const todayStr = getTodayStr();

  for (const task of tasksData) {
    if (!task.active) continue;
    if (task.startDate && todayStr < task.startDate) continue;
    if (task.endDate && todayStr > task.endDate) continue;

    const slotKey = getSlotKey(now, task);
    if (!slotKey) continue;
    if (task.lastSlotKey === slotKey) continue;

    task.lastSlotKey = slotKey;
    await runModemCheckForTask(task.id, false);
  }
}

function buildHourlyStatusRows(liveHeartbeatResult = null) {
  const bucketMap = new Map();

  function addSample(timestampMs, statusLabel, detailText) {
    const d = new Date(timestampMs);
    if (Number.isNaN(d.getTime())) return;
    const pad = (n) => String(n).padStart(2, "0");
    const dateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const hourStr = `${pad(d.getHours())}:00 - ${pad(d.getHours())}:59`;
    const sortKey = `${dateStr} ${pad(d.getHours())}`;

    if (!bucketMap.has(sortKey)) {
      bucketMap.set(sortKey, {
        sortKey,
        dateStr,
        hourStr,
        activeCount: 0,
        passiveCount: 0,
        latestTs: timestampMs,
        latestStatus: statusLabel,
        latestDetail: detailText || ""
      });
    }

    const row = bucketMap.get(sortKey);
    if (statusLabel === "Aktif") {
      row.activeCount += 1;
    } else {
      row.passiveCount += 1;
    }
    if (timestampMs >= row.latestTs) {
      row.latestTs = timestampMs;
      row.latestStatus = statusLabel;
      if (detailText) row.latestDetail = detailText;
    }
  }

  // 1) Mevcut görev kontrol loglarından saatlik özet üret
  for (const t of tasksData) {
    if (!Array.isArray(t.logs)) continue;
    for (const lg of t.logs) {
      const normalized = String(lg.checkedAt || "").replace(" ", "T");
      const parsedMs = new Date(normalized).getTime();
      if (!Number.isNaN(parsedMs)) {
        const st = lg.status === "Aktif" ? "Aktif" : "Pasif";
        addSample(parsedMs, st, lg.reason || `${t.title} (${lg.source || "Kayıt"})`);
      }
    }
  }

  // 2) Canlı heartbeat yanıtından son sinyal saatini dahil et
  if (liveHeartbeatResult) {
    if (liveHeartbeatResult.lastSeen) {
      const hbMs = new Date(liveHeartbeatResult.lastSeen).getTime();
      if (!Number.isNaN(hbMs)) {
        addSample(
          hbMs,
          liveHeartbeatResult.online ? "Aktif" : "Pasif",
          liveHeartbeatResult.reason || "Son heartbeat kaydı"
        );
      }
    } else if (typeof liveHeartbeatResult.online === "boolean") {
      addSample(
        Date.now(),
        liveHeartbeatResult.online ? "Aktif" : "Pasif",
        liveHeartbeatResult.reason || "Anlık heartbeat kontrolü"
      );
    }
  }

  // En fazla son MAX_HOURLY_SNAPSHOT_DAYS günün saat dilimlerini tut (dosya/bellek şişmesini önler)
  const cutoffMs = Date.now() - MAX_HOURLY_SNAPSHOT_DAYS * 24 * 60 * 60 * 1000;
  return Array.from(bucketMap.values())
    .filter((r) => r.latestTs >= cutoffMs)
    .sort((a, b) => b.sortKey.localeCompare(a.sortKey));
}

function renderSaatlikDurumRows(rows, liveRes = null) {
  const body = document.getElementById("saatlikDurumListeBody");
  const ozetEl = document.getElementById("saatlikDurumOzetBilgi");
  if (!body) return;

  if (ozetEl) {
    const activeHours = rows.filter((r) => r.activeCount > 0 && r.passiveCount === 0).length;
    const passiveHours = rows.filter((r) => r.passiveCount > 0 && r.activeCount === 0).length;
    const mixedHours = rows.filter((r) => r.activeCount > 0 && r.passiveCount > 0).length;
    const lastSeenText = liveRes?.lastSeen
      ? `Son sinyal: ${formatLocalDateTimeFromMs(new Date(liveRes.lastSeen).getTime())}`
      : "Son sinyal kaydı bekleniyor";
    ozetEl.textContent = `Son ${MAX_HOURLY_SNAPSHOT_DAYS} gün · Toplam ${rows.length} saat dilimi (Tam Aktif: ${activeHours}, Pasif: ${passiveHours}, Değişken: ${mixedHours}) · ${lastSeenText}`;
  }

  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="5" class="item-meta">Henüz kayıtlı saatlik durum verisi bulunmuyor.</td></tr>`;
    return;
  }

  body.innerHTML = rows
    .map((r) => {
      let durumText = "Aktif";
      let durumRenk = "#15803d";
      if (r.activeCount > 0 && r.passiveCount > 0) {
        durumText = "Aktif / Pasif (Değişken)";
        durumRenk = "#b45309";
      } else if (r.passiveCount > 0 || r.latestStatus !== "Aktif") {
        durumText = "Pasif / Değil";
        durumRenk = "#b91c1c";
      }

      const totalCount = r.activeCount + r.passiveCount;
      const countSummary =
        r.activeCount > 0 && r.passiveCount > 0
          ? `${totalCount} kayıt (${r.activeCount} Aktif / ${r.passiveCount} Pasif)`
          : `${totalCount} kayıt`;

      return `
        <tr>
          <td><strong>${escapeHtml(r.dateStr)}</strong></td>
          <td><strong>${escapeHtml(r.hourStr)}</strong></td>
          <td><span style="font-weight:700; color:${durumRenk};">${escapeHtml(durumText)}</span></td>
          <td>${escapeHtml(countSummary)}</td>
          <td class="item-meta">${escapeHtml(r.latestDetail || "-")}</td>
        </tr>
      `;
    })
    .join("");
}

export async function openSaatlikDurumModal(forceRefreshBadge = false) {
  const modal = document.getElementById("saatlikDurumModal");
  const body = document.getElementById("saatlikDurumListeBody");
  if (!modal || !body) return;

  modal.style.display = "flex";
  body.innerHTML = `<tr><td colspan="5" class="item-meta">Mevcut kayıtlar ve son ev ağı durumu yükleniyor...</td></tr>`;

  const liveRes = forceRefreshBadge
    ? await refreshHomeNetHeartbeatBadge(true)
    : await checkModemReachable(getActiveHeartbeatUrl());

  const rows = buildHourlyStatusRows(liveRes);
  renderSaatlikDurumRows(rows, liveRes);
}

export function closeSaatlikDurumModal() {
  const modal = document.getElementById("saatlikDurumModal");
  if (modal) modal.style.display = "none";
}

function taskRepeatLabel(task) {
  if (task.repeatType === "minutes") {
    return `Her ${task.interval} dk (${task.time} itibarıyla)`;
  }
  if (task.repeatType === "hours") {
    return `Her ${task.interval} saat (${task.time} itibarıyla)`;
  }
  return `Her Gün Saat ${task.time}`;
}

export function renderGorevlerList() {
  const body = document.getElementById("gorevlerListeBody");
  if (!body) return;

  if (!tasksData.length) {
    body.innerHTML = `<tr><td colspan="7" class="item-meta">Henüz görev eklenmedi. Yukarıdaki formdan tarih aralığı ve saat belirleyerek ekleyebilirsiniz.</td></tr>`;
    return;
  }

  body.innerHTML = tasksData
    .map((t) => {
      const logsHtml =
        Array.isArray(t.logs) && t.logs.length
          ? `<div style="max-height:110px; overflow-y:auto; font-size:12px; display:flex; flex-direction:column; gap:3px;">
              ${t.logs
                .map(
                  (lg) => `
                  <div>
                    <strong>${escapeHtml(lg.checkedAt)}</strong> —
                    <span style="font-weight:700; color:${lg.status === "Aktif" ? "#15803d" : "#b91c1c"};">${escapeHtml(lg.status)}</span>
                    <span class="item-meta">(${escapeHtml(lg.source || "Zamanlı")}${lg.reason ? ` · ${escapeHtml(lg.reason)}` : ""})</span>
                  </div>
                `
                )
                .join("")}
            </div>`
          : `<span class="item-meta">Henüz kontrol kaydı yok.</span>`;

      const statusColor = t.lastStatus === "Aktif" ? "#15803d" : t.lastStatus === "Pasif" ? "#b91c1c" : "#475569";

      return `
        <tr>
          <td><strong>${escapeHtml(t.title)}</strong></td>
          <td style="max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(t.modemUrl)}">${escapeHtml(t.modemUrl)}</td>
          <td>${escapeHtml(t.startDate)} / ${escapeHtml(t.endDate)}</td>
          <td>${escapeHtml(taskRepeatLabel(t))}</td>
          <td>
            <strong style="color:${statusColor};">${escapeHtml(t.lastStatus || "Bekleniyor")}</strong>
            ${t.lastCheckedAt ? `<div class="item-meta">${escapeHtml(t.lastCheckedAt)}</div>` : ""}
          </td>
          <td>${logsHtml}</td>
          <td style="text-align:center; white-space:nowrap;">
            <button type="button" class="secondary-btn" data-run-task-id="${escapeHtml(t.id)}">Kontrol Et</button>
            <button type="button" class="edit-btn" data-toggle-task-id="${escapeHtml(t.id)}">${t.active ? "Durdur" : "Başlat"}</button>
            <button type="button" class="del-btn" data-delete-task-id="${escapeHtml(t.id)}">Sil</button>
          </td>
        </tr>
      `;
    })
    .join("");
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
  renderGorevlerList();

  if (notesActivePeriodLabel) {
    notesActivePeriodLabel.textContent = activePeriod ? `Aktif Dönem: ${activePeriod}` : "Tüm Notlar";
  }

  if (notesTableBody) {
    if (!notesData.length) {
      notesTableBody.innerHTML = `<tr><td colspan="9" class="item-meta">Henüz not eklenmedi. "+ Normal Not" butonuna tıklayarak yeni not ekleyebilirsiniz.</td></tr>`;
    } else {
      notesTableBody.innerHTML = notesData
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

  const startIn = document.getElementById("gorevBaslangicInput");
  const endIn = document.getElementById("gorevBitisInput");
  if (startIn && !startIn.value) startIn.value = getTodayStr();
  if (endIn && !endIn.value) endIn.value = getTodayStr();

  const modemUrlInput = document.getElementById("gorevModemUrlInput");
  if (modemUrlInput && (!modemUrlInput.value || modemUrlInput.value === "http://192.168.1.1")) {
    modemUrlInput.value = HOME_NET_HEARTBEAT_URL;
  }

  document.getElementById("btnEvAgHeartbeatYenile")?.addEventListener("click", () => {
    refreshHomeNetHeartbeatBadge(true);
  });
  document.getElementById("btnEvAgPingGonder")?.addEventListener("click", async () => {
    const btn = document.getElementById("btnEvAgPingGonder");
    const origText = btn ? btn.textContent : "";
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Ping Gönderiliyor...";
      }
      await sendManualHeartbeatPing();
    } catch (err) {
      console.warn("Manuel ping hatası:", err);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText || "Test Ping Gönder";
      }
    }
  });
  document.getElementById("btnSaatlikDurumListesiAc")?.addEventListener("click", () => {
    openSaatlikDurumModal(false);
  });
  document.getElementById("btnSaatlikListeYenile")?.addEventListener("click", () => {
    openSaatlikDurumModal(true);
  });
  document.getElementById("btnCloseSaatlikDurumModal")?.addEventListener("click", () => {
    closeSaatlikDurumModal();
  });
  document.getElementById("btnCancelSaatlikDurumModal")?.addEventListener("click", () => {
    closeSaatlikDurumModal();
  });
  document.getElementById("saatlikDurumModal")?.addEventListener("click", (e) => {
    if (e.target && e.target.id === "saatlikDurumModal") {
      closeSaatlikDurumModal();
    }
  });
  document.getElementById("btnGorevlerAc")?.addEventListener("click", () => {
    refreshHomeNetHeartbeatBadge(true);
  });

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
  checkScheduledTasks();
  refreshHomeNetHeartbeatBadge(true);

  setInterval(() => {
    checkDueReminders();
    checkScheduledTasks();
  }, 5000);

  // Uygulama açık kaldığı sürece her 60 saniyede bir ev ağı durumunu tazele
  setInterval(() => {
    if (!document.hidden) {
      refreshHomeNetHeartbeatBadge(false);
    }
  }, 60000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      checkDueReminders();
      checkScheduledTasks();
      refreshHomeNetHeartbeatBadge(true);
    }
  });
  window.addEventListener("focus", () => {
    checkDueReminders();
    checkScheduledTasks();
    refreshHomeNetHeartbeatBadge(true);
  });
  window.addEventListener("pageshow", () => {
    checkDueReminders();
    checkScheduledTasks();
    refreshHomeNetHeartbeatBadge(true);
  });
}
