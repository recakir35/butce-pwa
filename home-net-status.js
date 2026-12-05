export const HOME_NET_STATUS_URL =
  "https://script.google.com/macros/s/AKfycbxpkKWm5Lmi0gieRJdbZvlrmibFcMGTTKBC6e4QYZ2o3Bpn4jUDDLWjOnyajmFaQ54G/exec";

export async function getHomeNetStatus(maxMinutes = 10) {
  const response = await fetch(`${HOME_NET_STATUS_URL}?t=${Date.now()}`, {
    cache: "no-store"
  });
  if (!response.ok) {
    throw new Error(`Ev ağı durumu alınamadı (${response.status})`);
  }

  const data = await response.json();
  const lastSeenMs = data.lastSeen ? new Date(data.lastSeen).getTime() : 0;
  const minutesAgo = lastSeenMs ? (Date.now() - lastSeenMs) / 60000 : Infinity;
  const isActive = Number.isFinite(minutesAgo) && minutesAgo <= maxMinutes;

  return {
    isActive,
    statusText: isActive ? "Aktif" : "Değil",
    lastSeen: data.lastSeen || null,
    minutesAgo: Number.isFinite(minutesAgo) ? Math.round(minutesAgo * 10) / 10 : null
  };
}

export async function renderHomeNetTaskStatus(containerEl, maxMinutes = 10) {
  if (!containerEl) return null;

  containerEl.textContent = "Ev İnterneti: Kontrol ediliyor...";
  try {
    const info = await getHomeNetStatus(maxMinutes);
    const timeLabel = info.minutesAgo !== null ? ` (${info.minutesAgo} dk önce)` : "";
    containerEl.textContent = `Ev İnterneti: ${info.statusText}${timeLabel}`;
    containerEl.dataset.homeNetActive = String(info.isActive);
    return info;
  } catch (err) {
    containerEl.textContent = "Ev İnterneti: Değil (Bağlantı yok)";
    containerEl.dataset.homeNetActive = "false";
    return null;
  }
}