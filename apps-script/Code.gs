/**
 * Butce PWA - Google Apps Script Drive gateway
 *
 * Deploy as a Web App, execute as the account that owns the budget Drive file.
 * Restrict access to that same Google account. All writes must go through this
 * one deployment so ScriptLock can serialize them.
 */

const CONFIG = Object.freeze({
  APP_ORIGIN: "https://recakir35.github.io",
  FOLDER_NAME: "ButceArsiv",
  STATE_FILE_NAME: "hesap_kalemleri.json",
  BACKUP_PREFIX: "hesap_kalemleri_backup_",
  MAX_BACKUPS: 10,
  MAX_PAYLOAD_CHARS: 5 * 1024 * 1024,
  LOCK_WAIT_MS: 30000
});

const PROP_FOLDER_ID = "BUTCE_FOLDER_ID";
const PROP_FILE_ID = "BUTCE_STATE_FILE_ID";
const PROP_REVISION = "BUTCE_STATE_REVISION";

function doGet() {
  return HtmlService.createHtmlOutputFromFile("Bridge")
    .setTitle("Butce PWA Drive Bridge")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Called only by the trusted GitHub Pages parent frame.
 * Initial migration adopts the existing Drive JSON file without changing it.
 */
function butceGetState() {
  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_WAIT_MS);
  try {
    const store = getStore_();
    if (!store.file) {
      return { ok: true, exists: false, revision: 0, payload: null };
    }
    const raw = store.file.getBlob().getDataAsString("UTF-8");
    const payload = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Drive'daki ana kayıt geçerli bir JSON nesnesi değil. Dosyaya dokunulmadı.");
    }
    return {
      ok: true,
      exists: true,
      revision: store.revision,
      payload: payload,
      modifiedAt: store.file.getLastUpdated().toISOString()
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Compare-and-swap write. A stale device receives a conflict and cannot
 * overwrite a newer revision.
 */
function butceSaveState(payload, expectedRevision) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Kaydedilecek veri geçerli bir nesne olmalı.");
  }
  const serialized = JSON.stringify(payload);
  if (!serialized || serialized.length > CONFIG.MAX_PAYLOAD_CHARS) {
    throw new Error("Kayıt boyutu geçersiz veya izin verilen sınırı aşıyor.");
  }
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error("Sürüm bilgisi geçersiz. Önce Drive verisini yeniden okuyun.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_WAIT_MS);
  try {
    const props = PropertiesService.getScriptProperties();
    const store = getStore_();
    const currentRevision = store.revision;

    if (expectedRevision !== currentRevision) {
      let currentPayload = null;
      if (store.file) {
        currentPayload = JSON.parse(store.file.getBlob().getDataAsString("UTF-8"));
      }
      return {
        ok: false,
        conflict: true,
        revision: currentRevision,
        payload: currentPayload,
        message: "Drive kaydı başka bir cihazda değişmiş. Bu cihazın kaydı üzerine yazılmadı."
      };
    }

    const nextRevision = currentRevision + 1;
    const envelope = Object.assign({}, payload, {
      _syncMeta: {
        revision: nextRevision,
        savedAt: new Date().toISOString()
      }
    });
    const content = JSON.stringify(envelope, null, 2);

    let file = store.file;
    if (file) {
      createBackup_(file);
      file.setContent(content);
    } else {
      const folder = getOrCreateFolder_();
      file = folder.createFile(CONFIG.STATE_FILE_NAME, content, MimeType.JSON);
      props.setProperty(PROP_FILE_ID, file.getId());
      props.setProperty(PROP_FOLDER_ID, folder.getId());
    }

    props.setProperty(PROP_REVISION, String(nextRevision));
    pruneBackups_(getOrCreateFolder_());

    return {
      ok: true,
      revision: nextRevision,
      savedAt: new Date().toISOString()
    };
  } finally {
    lock.releaseLock();
  }
}

function getStore_() {
  const props = PropertiesService.getScriptProperties();
  let fileId = props.getProperty(PROP_FILE_ID);
  let file = null;

  if (fileId) {
    try {
      file = DriveApp.getFileById(fileId);
      if (file.isTrashed()) file = null;
    } catch (err) {
      file = null;
    }
  }

  if (!file) {
    const folder = getOrCreateFolder_();
    const matches = folder.getFilesByName(CONFIG.STATE_FILE_NAME);
    if (matches.hasNext()) {
      file = matches.next();
      props.setProperty(PROP_FILE_ID, file.getId());
    }
  }

  let revision = Number(props.getProperty(PROP_REVISION) || 0);
  if (file && !revision) {
    const existing = JSON.parse(file.getBlob().getDataAsString("UTF-8"));
    const embedded = Number(existing && existing._syncMeta && existing._syncMeta.revision);
    revision = Number.isInteger(embedded) && embedded > 0 ? embedded : 1;
    props.setProperty(PROP_REVISION, String(revision));
  }

  return { file: file, revision: revision };
}

function getOrCreateFolder_() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty(PROP_FOLDER_ID);
  if (savedId) {
    try {
      const saved = DriveApp.getFolderById(savedId);
      if (!saved.isTrashed()) return saved;
    } catch (err) {}
  }
  const folders = DriveApp.getFoldersByName(CONFIG.FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(CONFIG.FOLDER_NAME);
  props.setProperty(PROP_FOLDER_ID, folder.getId());
  return folder;
}

function createBackup_(file) {
  const folder = getOrCreateFolder_();
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyyMMdd_HHmmss_SSS");
  file.makeCopy(CONFIG.BACKUP_PREFIX + stamp + ".json", folder);
}

function pruneBackups_(folder) {
  const files = [];
  const iterator = folder.getFiles();
  while (iterator.hasNext()) {
    const file = iterator.next();
    if (file.getName().indexOf(CONFIG.BACKUP_PREFIX) === 0 && !file.isTrashed()) {
      files.push(file);
    }
  }
  files.sort(function(a, b) {
    return b.getDateCreated().getTime() - a.getDateCreated().getTime();
  });
  files.slice(CONFIG.MAX_BACKUPS).forEach(function(file) {
    file.setTrashed(true);
  });
}
