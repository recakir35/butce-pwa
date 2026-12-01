// Bilgi Notu Modalını Açma / Kapatma / Düzeltme Olayları
if (e.target.id === "btnYeniBilgiNotuAc") {
  editingBnIdx = null;
  document.getElementById("bilgiNotForm")?.reset();
  const baslikEl = document.getElementById("bilgiNotModalBaslik");
  if (baslikEl) baslikEl.textContent = "Yeni Bilgi Notu";
  const modal = document.getElementById("bilgiNotModal");
  if (modal) modal.style.display = "flex";
  setTimeout(() => document.getElementById("bnKonuInput")?.focus(), 0);
  return;
}

if (e.target.id === "btnCloseBilgiNotModal" || e.target.id === "btnCancelBilgiNotModal") {
  editingBnIdx = null;
  document.getElementById("bilgiNotForm")?.reset();
  const modal = document.getElementById("bilgiNotModal");
  if (modal) modal.style.display = "none";
  return;
}

const editBnIdx = e.target.dataset?.editBnIdx;
if (editBnIdx !== undefined) {
  const idx = Number(editBnIdx);
  const list = getInfoNotesData();
  if (list[idx]) {
    editingBnIdx = idx;
    const konuEl = document.getElementById("bnKonuInput");
    if (konuEl) konuEl.value = list[idx].konu || "";
    document.getElementById("bnNotInput").value = list[idx].not || "";
    document.getElementById("bnKategoriInput").value = list[idx].kategori || "";
    document.getElementById("bnTarihInput").value = list[idx].tarih || "";
    const baslikEl = document.getElementById("bilgiNotModalBaslik");
    if (baslikEl) baslikEl.textContent = "Bilgi Notunu Güncelle";
    const modal = document.getElementById("bilgiNotModal");
    if (modal) modal.style.display = "flex";
  }
  return;
}

// bilgiNotForm Submit İşlemi
if (formId === "bilgiNotForm") {
  e.preventDefault();
  const konu = document.getElementById("bnKonuInput")?.value.trim() || "";
  const not = document.getElementById("bnNotInput")?.value.trim() || "";
  const kategori = document.getElementById("bnKategoriInput")?.value.trim() || "Genel";
  const tarih = document.getElementById("bnTarihInput")?.value || "";
  if (!konu || !not) return;

  addOrUpdateInfoNote({ konu, not, kategori, tarih }, editingBnIdx);
  editingBnIdx = null;
  e.target.reset();
  const modal = document.getElementById("bilgiNotModal");
  if (modal) modal.style.display = "none";
}

// Raporlama Modülüne Tüm Liste Verilerinin Aktarılması
initReportsModule({
  getReportData: () => ({
    registeredPeriods,
    kalemler,
    periodEntriesMap,
    creditCards,
    ccItems,
    maasKayitlari,
    yatirimDurumu,
    yatirimGecmis,
    borclarListesi,
    notes: getNotesData(),
    infoNotes: getInfoNotesData()
  }),
  onReportsOpen: () => {
    closeAllPanels();
  }
});
