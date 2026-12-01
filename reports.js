let dataProviderFn = () => ({
  registeredPeriods: [],
  kalemler: [],
  periodEntriesMap: {},
  creditCards: [],
  ccItems: [],
  notes: [],
  bilgiNotlari: [],
  gorevler: [],
  maasKayitlari: [],
  yatirimIslemleri: [],
  yatirimKurlari: {},
  borclar: []
});

let onOpenFn = () => {};
let onCloseFn = () => {};
let isReportsOpen = false;

function escapeRepHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTL(val) {
  return `${Number(val || 0).toLocaleString("tr-TR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} TL`;
}

function fmtNum(val) {
  return Number(val || 0).toLocaleString("tr-TR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function monthToIdx(ym) {
  if (!ym || !ym.includes("-")) return 0;
  const [y, m] = ym.split("-").map(Number);
  return y * 12 + (m - 1);
}

function idxToMonth(idx) {
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}

function isKalemActive(item, period, flow) {
  const flowOk =
    item.flow === "both" ||
    (flow === "expense" && item.flow === "expense") ||
    (flow === "income" && item.flow === "income");
  if (!flowOk) return false;

  const startYM = item.startPeriod || period;
  const [, selM] = period.split("-").map(Number);
  const [, startM] = startYM.split("-").map(Number);
  const selIdx = monthToIdx(period);
  const startIdx = monthToIdx(startYM);

  if (item.mode === "this_month" || item.mode === "scheduled") {
    return period === startYM;
  }
  if (item.mode === "yearly") {
    return selIdx >= startIdx && selM === startM;
  }
  if (item.mode === "installment") {
    const cnt = Math.max(1, Number(item.installments) || 1);
    const step = selIdx - startIdx + 1;
    return step >= 1 && step <= cnt;
  }
  if (item.mode === "fixed") {
    return selIdx >= startIdx;
  }
  return false;
}

function getCcMatch(ccItem, period) {
  const selIdx = monthToIdx(period);
  const startIdx = monthToIdx(ccItem.startPeriod || period);
  const cnt = Math.max(1, Number(ccItem.installments) || 1);
  const step = selIdx - startIdx + 1;
  if (step < 1 || step > cnt) return null;
  const totalAmt = Number(ccItem.totalAmount) || 0;
  return {
    step,
    count: cnt,
    amount: totalAmt / cnt
  };
}

function getInstallmentDateForStep(baseDateStr, startPeriod, step) {
  const stepOffset = Math.max(0, Number(step || 1) - 1);
  if (baseDateStr && /^\d{4}-\d{2}-\d{2}$/.test(baseDateStr)) {
    const [y, m, d] = baseDateStr.split("-").map(Number);
    const targetMonthZero = (m - 1) + stepOffset;
    const targetYear = y + Math.floor(targetMonthZero / 12);
    const targetMonth = (targetMonthZero % 12) + 1;
    const maxDay = new Date(targetYear, targetMonth, 0).getDate();
    const safeDay = Math.min(d, maxDay);
    return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
  }
  if (startPeriod && /^\d{4}-\d{2}$/.test(startPeriod)) {
    const ym = idxToMonth(monthToIdx(startPeriod) + stepOffset);
    return `${ym}-01`;
  }
  return "-";
}

function formatDateTR(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || "-";
  const [y, m, d] = isoDate.split("-");
  return `${d}.${m}.${y}`;
}

function computePeriodFlowSummary(period, flow, state, kalemFilterId = "") {
  const pData = state.periodEntriesMap[period] || { overrides: {}, subOverrides: {} };
  const overrides = pData.overrides || {};
  const subOverrides = pData.subOverrides || {};

  const syncedCardMap = {};
  if (flow === "expense") {
    for (const card of state.creditCards || []) {
      if (!card.linkedKalemId) continue;
      const cardTotal = (state.ccItems || [])
        .filter((x) => x.cardId === card.id)
        .reduce((s, x) => {
          const m = getCcMatch(x, period);
          return s + (m ? m.amount : 0);
        }, 0);
      syncedCardMap[card.linkedKalemId] = (syncedCardMap[card.linkedKalemId] || 0) + cardTotal;
    }
  }

  let total = 0;
  let paid = 0;
  const byKalem = [];

  for (const item of state.kalemler || []) {
    if (kalemFilterId && item.id !== kalemFilterId) continue;
    if (!isKalemActive(item, period, flow)) continue;
    const key = `${item.id}__${flow}`;
    const ov = overrides[key] || {};
    const subs = Array.isArray(item.subItems) ? item.subItems : [];
    const hasSubs = subs.length > 0;
    const hasCard = flow === "expense" && Object.prototype.hasOwnProperty.call(syncedCardMap, item.id);

    let amt = 0;
    let itemPaid = 0;
    const subRows = [];

    if (hasSubs) {
      for (const s of subs) {
        const sOvKey = `${s.subId}__${flow}`;
        const sOv = subOverrides[sOvKey] || {};
        const raw = sOv.amount !== undefined ? sOv.amount : s.fixedAmount;
        const n = parseFloat(raw);
        const val = Number.isNaN(n) ? 0 : n;
        const isPaid = Boolean(sOv.paid);
        amt += val;
        if (isPaid) itemPaid += val;
        subRows.push({
          subId: s.subId,
          name: s.name,
          amount: val,
          paid: isPaid,
          dueDate: sOv.dueDate || "",
          description: sOv.description || ""
        });
      }
    } else if (hasCard) {
      amt = syncedCardMap[item.id] || 0;
      if (ov.paid) itemPaid = amt;
    } else {
      const raw = ov.amount !== undefined ? ov.amount : item.defaultAmount;
      const n = parseFloat(raw);
      amt = Number.isNaN(n) ? 0 : n;
      if (ov.paid) itemPaid = amt;
    }

    total += amt;
    paid += itemPaid;
    byKalem.push({
      kalemId: item.id,
      kalemName: item.name,
      flow,
      amount: amt,
      paid: itemPaid,
      remaining: Math.max(0, amt - itemPaid),
      isPaid: Boolean(ov.paid),
      dueDate: ov.dueDate || "",
      description: ov.description || "",
      subRows
    });
  }

  return {
    total,
    paid,
    remaining: Math.max(0, total - paid),
    byKalem
  };
}

function getFilteredPeriods(state) {
  const all = [...(state.registeredPeriods || [])].sort();
  if (!all.length) return [];

  const fromEl = document.getElementById("reportPeriodFrom");
  const toEl = document.getElementById("reportPeriodTo");
  let fromYM = fromEl?.value || all[0];
  let toYM = toEl?.value || all[all.length - 1];

  if (monthToIdx(fromYM) > monthToIdx(toYM)) {
    const tmp = fromYM;
    fromYM = toYM;
    toYM = tmp;
  }

  return all.filter((p) => monthToIdx(p) >= monthToIdx(fromYM) && monthToIdx(p) <= monthToIdx(toYM));
}

function buildGroupedBarSvg(labels, seriesList, height = 240) {
  if (!labels.length) {
    return `<div class="item-meta">Grafik için veri bulunmuyor.</div>`;
  }

  const maxVal = Math.max(
    1,
    ...seriesList.flatMap((s) => s.values.map((v) => Math.max(0, Number(v) || 0)))
  );

  const barWidth = 22;
  const groupGap = 24;
  const seriesGap = 6;
  const leftPad = 64;
  const rightPad = 24;
  const topPad = 20;
  const bottomPad = 44;

  const groupWidth = seriesList.length * barWidth + (seriesList.length - 1) * seriesGap;
  const plotHeight = height - topPad - bottomPad;
  const svgWidth = Math.max(460, leftPad + rightPad + labels.length * (groupWidth + groupGap));

  let gridLines = "";
  for (let i = 0; i <= 4; i++) {
    const ratio = i / 4;
    const y = topPad + plotHeight - ratio * plotHeight;
    const tickVal = Math.round(maxVal * ratio);
    gridLines += `
      <line x1="${leftPad}" y1="${y.toFixed(1)}" x2="${svgWidth - rightPad}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3,3" />
      <text x="${leftPad - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">${tickVal.toLocaleString("tr-TR")}</text>
    `;
  }

  let barsSvg = "";
  labels.forEach((lbl, gIdx) => {
    const gx = leftPad + gIdx * (groupWidth + groupGap);

    seriesList.forEach((s, sIdx) => {
      const val = Math.max(0, Number(s.values[gIdx]) || 0);
      const bh = (val / maxVal) * plotHeight;
      const bx = gx + sIdx * (barWidth + seriesGap);
      const by = topPad + plotHeight - bh;

      barsSvg += `
        <rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barWidth}" height="${Math.max(0, bh).toFixed(1)}" rx="3" fill="${s.color}">
          <title>${escapeRepHtml(lbl)} · ${escapeRepHtml(s.name)}: ${fmtTL(val)}</title>
        </rect>
      `;
    });

    const centerX = gx + groupWidth / 2;
    barsSvg += `
      <text x="${centerX.toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${escapeRepHtml(lbl)}</text>
    `;
  });

  const legendHtml = seriesList
    .map(
      (s) => `
      <span class="report-legend-item">
        <span class="report-swatch" style="background:${s.color};"></span>
        <span>${escapeRepHtml(s.name)}</span>
      </span>
    `
    )
    .join("");

  return `
    <div class="report-legend">${legendHtml}</div>
    <svg width="${svgWidth}" height="${height}" viewBox="0 0 ${svgWidth} ${height}" role="img">
      ${gridLines}
      <line x1="${leftPad}" y1="${topPad + plotHeight}" x2="${svgWidth - rightPad}" y2="${topPad + plotHeight}" stroke="#94a3b8" />
      ${barsSvg}
    </svg>
  `;
}

function renderReportContent() {
  const canvasEl = document.getElementById("reportOutputCanvas");
  if (!canvasEl) return;

  const state = dataProviderFn();
  const type = document.getElementById("reportTypeSelect")?.value || "detailed_list";
  const flowFilter = document.getElementById("reportFlowFilter")?.value || "all";
  const kalemFilterId = document.getElementById("reportKalemFilter")?.value || "";
  const periods = getFilteredPeriods(state);

  if (type === "maas_list") {
    const maasList = [...(state.maasKayitlari || [])].sort((a, b) =>
      String(b.donem || "").localeCompare(String(a.donem || ""))
    );
    const yatirimlar = [...(state.yatirimIslemleri || [])].sort((a, b) =>
      String(b.tarih || "").localeCompare(String(a.tarih || ""))
    );
    const borclar = state.borclar || [];

    const totHakedis = maasList.reduce((s, r) => s + (Number(r.hakedis) || 0), 0);
    const totMaas = maasList.reduce((s, r) => s + (Number(r.maas) || 0), 0);
    const totNakit = maasList.reduce((s, r) => s + (Number(r.nakit) || 0), 0);

    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Kayıtlı Maaş Dönemi</div><div class="report-kpi-value">${maasList.length} dönem</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Toplam Hakediş</div><div class="report-kpi-value">${fmtTL(totHakedis)}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Toplam Maaş</div><div class="report-kpi-value">${fmtTL(totMaas)}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Toplam Nakit ($)</div><div class="report-kpi-value">${fmtNum(totNakit)}</div></div>
      </div>

      <h3 class="report-chart-title">1. Maaş Listesi (Döneme Göre Büyükten Küçüğe)</h3>
      <div class="sheet-frame" style="min-height:auto; margin-bottom:18px;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Dönem Ay</th>
              <th>SGK</th>
              <th>Ceza</th>
              <th>Yatan</th>
              <th>Ek</th>
              <th>Elden</th>
              <th>Hakediş</th>
              <th>Maaş</th>
              <th>DLR Kur</th>
              <th>Nakit</th>
            </tr>
          </thead>
          <tbody>
            ${
              maasList.length
                ? maasList
                    .map(
                      (m) => `
                  <tr>
                    <td><strong>${escapeRepHtml(m.donem)}</strong></td>
                    <td style="text-align:right;">${fmtNum(m.sgk)}</td>
                    <td style="text-align:right;">${fmtNum(m.ceza)}</td>
                    <td style="text-align:right;">${fmtNum(m.yatan)}</td>
                    <td style="text-align:right;">${fmtNum(m.ek)}</td>
                    <td style="text-align:right;">${fmtNum(m.elden)}</td>
                    <td style="text-align:right; font-weight:600;">${fmtNum(m.hakedis)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtNum(m.maas)}</td>
                    <td style="text-align:right;">${fmtNum(m.kur)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtNum(m.nakit)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="10" class="item-meta">Maaş kaydı bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <h3 class="report-chart-title">2. Yatırım Hareketleri Listesi</h3>
      <div class="sheet-frame" style="min-height:auto; margin-bottom:18px;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Tarih</th>
              <th>İşlem</th>
              <th>Detay</th>
              <th>Dolar ($)</th>
              <th>Euro (€)</th>
              <th>Nakit (₺)</th>
              <th>Altın (gr)</th>
              <th>Diğer</th>
            </tr>
          </thead>
          <tbody>
            ${
              yatirimlar.length
                ? yatirimlar
                    .map(
                      (y) => `
                  <tr>
                    <td>${escapeRepHtml(y.tarih || "-")}</td>
                    <td><strong>${escapeRepHtml(y.tip || "-")}</strong></td>
                    <td>${escapeRepHtml(y.detay || "-")}</td>
                    <td style="text-align:right;">${fmtNum(y.dolar)}</td>
                    <td style="text-align:right;">${fmtNum(y.euro)}</td>
                    <td style="text-align:right;">${fmtNum(y.nakit)}</td>
                    <td style="text-align:right;">${fmtNum(y.altin)}</td>
                    <td style="text-align:right;">${fmtNum(y.diger)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="8" class="item-meta">Yatırım kaydı bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <h3 class="report-chart-title">3. Borçlar Listesi</h3>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Kime</th>
              <th>Miktar</th>
              <th>Cinsi</th>
              <th>Açıklama</th>
            </tr>
          </thead>
          <tbody>
            ${
              borclar.length
                ? borclar
                    .map(
                      (b) => `
                  <tr>
                    <td><strong>${escapeRepHtml(b.kime)}</strong></td>
                    <td style="text-align:right; font-weight:700;">${fmtNum(b.miktar)}</td>
                    <td>${escapeRepHtml(b.cins)}</td>
                    <td>${escapeRepHtml(b.aciklama || "-")}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="4" class="item-meta">Borç kaydı bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "notes_summary") {
    const allNotes = state.notes || [];
    const filteredNotes = allNotes.filter(
      (n) => !n.period || !periods.length || periods.includes(n.period)
    );
    const doneCount = filteredNotes.filter((n) => n.done).length;
    const openCount = filteredNotes.length - doneCount;
    const bilgiNotlari = state.bilgiNotlari || [];
    const gorevler = state.gorevler || [];

    const groupCounts = {};
    for (const n of filteredNotes) {
      const g = n.group || "Genel";
      groupCounts[g] = (groupCounts[g] || 0) + 1;
    }
    const groupKeys = Object.keys(groupCounts);

    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Normal Notlar</div><div class="report-kpi-value">${filteredNotes.length} (${doneCount} Yapıldı / ${openCount} Bekliyor)</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Bilgi Notları</div><div class="report-kpi-value">${bilgiNotlari.length} kayıt</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Görevler</div><div class="report-kpi-value">${gorevler.length} görev</div></div>
      </div>
      <div class="report-chart-card">
        <h3 class="report-chart-title">Not Grubu Dağılımı</h3>
        ${
          groupKeys.length
            ? buildGroupedBarSvg(groupKeys, [
                { name: "Not Sayısı", color: "#2563eb", values: groupKeys.map((g) => groupCounts[g]) }
              ], 200)
            : `<div class="item-meta">Bu aralıkta not bulunmuyor.</div>`
        }
      </div>

      <h3 class="report-chart-title">1. Normal Notlar Listesi</h3>
      <div class="sheet-frame" style="min-height:auto; margin-bottom:18px;">
        <table class="excel-table">
          <thead><tr><th>Not</th><th>Grup</th><th>Dönem</th><th>Son Tarih</th><th>Hatırlatma</th><th>Durum</th></tr></thead>
          <tbody>
            ${
              filteredNotes.length
                ? filteredNotes
                    .map(
                      (n) => `
                  <tr>
                    <td>${escapeRepHtml(n.text)}</td>
                    <td>${escapeRepHtml(n.group || "Genel")}</td>
                    <td>${escapeRepHtml(n.period || "Genel")}</td>
                    <td>${escapeRepHtml(n.dueDate || "-")}</td>
                    <td>${escapeRepHtml(n.reminderAt ? n.reminderAt.replace("T", " ") : "-")}</td>
                    <td>${n.done ? "Yapıldı" : "Bekliyor"}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="6" class="item-meta">Normal not bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <h3 class="report-chart-title">2. Bilgi Notları Listesi</h3>
      <div class="sheet-frame" style="min-height:auto; margin-bottom:18px;">
        <table class="excel-table">
          <thead><tr><th>Konu</th><th>Kategori</th><th>Tarih</th><th>Bilgi Notu</th></tr></thead>
          <tbody>
            ${
              bilgiNotlari.length
                ? bilgiNotlari
                    .map(
                      (bn) => `
                  <tr>
                    <td><strong>${escapeRepHtml(bn.konu)}</strong></td>
                    <td>${escapeRepHtml(bn.kategori || "-")}</td>
                    <td>${escapeRepHtml(bn.tarih || "-")}</td>
                    <td>${escapeRepHtml(bn.not)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="4" class="item-meta">Bilgi notu bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <h3 class="report-chart-title">3. Görevler &amp; Modem Kontrol Listesi</h3>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Görev</th><th>Modem Adresi</th><th>Tarih Aralığı</th><th>Saat / Tekrar</th><th>Son Durum</th></tr></thead>
          <tbody>
            ${
              gorevler.length
                ? gorevler
                    .map(
                      (g) => `
                  <tr>
                    <td><strong>${escapeRepHtml(g.baslik)}</strong></td>
                    <td>${escapeRepHtml(g.modemUrl)}</td>
                    <td>${escapeRepHtml(g.baslangicTarihi)} - ${escapeRepHtml(g.bitisTarihi)}</td>
                    <td>${escapeRepHtml(g.kontrolSaati)} (${escapeRepHtml(g.tekrarTipi || "daily")})</td>
                    <td><strong>${escapeRepHtml(g.sonDurum || "Bekleniyor")}</strong></td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5" class="item-meta">Görev kaydı bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (!periods.length) {
    canvasEl.innerHTML = `<div class="report-empty-state">Raporlanacak kayıtlı dönem bulunamadı.</div>`;
    return;
  }

  if (type === "detailed_list") {
    const flows = flowFilter === "all" ? ["income", "expense"] : [flowFilter];
    const detailedRows = [];
    const pivotMap = {};

    for (const p of periods) {
      for (const fl of flows) {
        const sum = computePeriodFlowSummary(p, fl, state, kalemFilterId);
        for (const k of sum.byKalem) {
          const flowLabel = fl === "income" ? "Gelir" : "Gider";
          if (k.subRows && k.subRows.length > 0) {
            for (const sub of k.subRows) {
              detailedRows.push({
                period: p,
                flowLabel,
                kalemName: k.kalemName,
                subName: sub.name,
                amount: sub.amount,
                paidStatus: fl === "income" ? "-" : (sub.paid ? "Ödendi" : "Ödenmedi"),
                dueDate: sub.dueDate || k.dueDate || "-",
                description: sub.description || k.description || "-"
              });
              const pKey = `${k.kalemName} › ${sub.name} (${flowLabel})`;
              if (!pivotMap[pKey]) pivotMap[pKey] = { label: pKey, byPeriod: {}, total: 0 };
              pivotMap[pKey].byPeriod[p] = (pivotMap[pKey].byPeriod[p] || 0) + sub.amount;
              pivotMap[pKey].total += sub.amount;
            }
          } else {
            detailedRows.push({
              period: p,
              flowLabel,
              kalemName: k.kalemName,
              subName: "-",
              amount: k.amount,
              paidStatus: fl === "income" ? "-" : (k.isPaid ? "Ödendi" : "Ödenmedi"),
              dueDate: k.dueDate || "-",
              description: k.description || "-"
            });
            const pKey = `${k.kalemName} (${flowLabel})`;
            if (!pivotMap[pKey]) pivotMap[pKey] = { label: pKey, byPeriod: {}, total: 0 };
            pivotMap[pKey].byPeriod[p] = (pivotMap[pKey].byPeriod[p] || 0) + k.amount;
            pivotMap[pKey].total += k.amount;
          }
        }
      }
    }

    const totalIncome = detailedRows
      .filter((r) => r.flowLabel === "Gelir")
      .reduce((s, r) => s + r.amount, 0);
    const totalExpense = detailedRows
      .filter((r) => r.flowLabel === "Gider")
      .reduce((s, r) => s + r.amount, 0);

    const pivotList = Object.values(pivotMap).sort((a, b) => b.total - a.total);

    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Listelenen Satır Sayısı</div><div class="report-kpi-value">${detailedRows.length} kayıt</div></div>
        ${flowFilter !== "expense" ? `<div class="report-kpi-box"><div class="report-kpi-label">Seçili Aralık Toplam Gelir</div><div class="report-kpi-value">${fmtTL(totalIncome)}</div></div>` : ""}
        ${flowFilter !== "income" ? `<div class="report-kpi-box"><div class="report-kpi-label">Seçili Aralık Toplam Gider</div><div class="report-kpi-value">${fmtTL(totalExpense)}</div></div>` : ""}
      </div>

      <h3 class="report-chart-title">Ay - Ay Karşılaştırmalı Alt Grup / Kalem Matrisi</h3>
      <div class="sheet-frame" style="min-height:auto; margin-bottom:20px;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Ana Kalem / Alt Kalem</th>
              ${periods.map((p) => `<th>${escapeRepHtml(p)}</th>`).join("")}
              <th>Dönemler Toplamı</th>
            </tr>
          </thead>
          <tbody>
            ${
              pivotList.length
                ? pivotList
                    .map(
                      (row) => `
                  <tr>
                    <td><strong>${escapeRepHtml(row.label)}</strong></td>
                    ${periods
                      .map((p) => `<td style="text-align:right;">${fmtTL(row.byPeriod[p] || 0)}</td>`)
                      .join("")}
                    <td style="text-align:right; font-weight:700;">${fmtTL(row.total)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="${periods.length + 2}" class="item-meta">Seçili filtreye uygun kayıt bulunamadı.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <h3 class="report-chart-title">Satır Bazlı Detaylı Döküm Listesi</h3>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Dönem</th>
              <th>Tür</th>
              <th>Ana Hesap Kalemi</th>
              <th>Alt Grup / Kalem</th>
              <th>Tutar</th>
              <th>Ödeme Durumu</th>
              <th>Son Ödeme Tarihi</th>
              <th>Açıklama</th>
            </tr>
          </thead>
          <tbody>
            ${
              detailedRows.length
                ? detailedRows
                    .map(
                      (r) => `
                  <tr>
                    <td><strong>${escapeRepHtml(r.period)}</strong></td>
                    <td>${escapeRepHtml(r.flowLabel)}</td>
                    <td>${escapeRepHtml(r.kalemName)}</td>
                    <td>${escapeRepHtml(r.subName)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(r.amount)}</td>
                    <td>${escapeRepHtml(r.paidStatus)}</td>
                    <td>${escapeRepHtml(r.dueDate)}</td>
                    <td>${escapeRepHtml(r.description)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="8" class="item-meta">Kayıt bulunamadı.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "month_compare") {
    const rows = periods.map((p) => {
      const inc = computePeriodFlowSummary(p, "income", state, kalemFilterId).total;
      const exp = computePeriodFlowSummary(p, "expense", state, kalemFilterId).total;
      return { period: p, income: inc, expense: exp };
    });

    const totInc = rows.reduce((s, r) => s + r.income, 0);
    const totExp = rows.reduce((s, r) => s + r.expense, 0);

    const series = [];
    if (flowFilter !== "expense") series.push({ name: "Gelir", color: "#16a34a", values: rows.map((r) => r.income) });
    if (flowFilter !== "income") series.push({ name: "Gider", color: "#dc2626", values: rows.map((r) => r.expense) });

    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        ${flowFilter !== "expense" ? `<div class="report-kpi-box"><div class="report-kpi-label">Toplam Gelir</div><div class="report-kpi-value">${fmtTL(totInc)}</div></div>` : ""}
        ${flowFilter !== "income" ? `<div class="report-kpi-box"><div class="report-kpi-label">Toplam Gider</div><div class="report-kpi-value">${fmtTL(totExp)}</div></div>` : ""}
      </div>
      <div class="report-chart-card">
        <h3 class="report-chart-title">Ay - Ay Karşılaştırma Grafiği</h3>
        ${buildGroupedBarSvg(rows.map((r) => r.period), series)}
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Dönem</th>
              ${flowFilter !== "expense" ? "<th>Gelir</th>" : ""}
              ${flowFilter !== "income" ? "<th>Gider</th>" : ""}
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td><strong>${escapeRepHtml(r.period)}</strong></td>
                ${flowFilter !== "expense" ? `<td style="text-align:right; font-weight:700;">${fmtTL(r.income)}</td>` : ""}
                ${flowFilter !== "income" ? `<td style="text-align:right; font-weight:700;">${fmtTL(r.expense)}</td>` : ""}
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "year_compare") {
    const yearMap = {};
    for (const p of periods) {
      const yr = p.slice(0, 4);
      if (!yearMap[yr]) yearMap[yr] = { year: yr, income: 0, expense: 0, months: 0 };
      yearMap[yr].income += computePeriodFlowSummary(p, "income", state, kalemFilterId).total;
      yearMap[yr].expense += computePeriodFlowSummary(p, "expense", state, kalemFilterId).total;
      yearMap[yr].months += 1;
    }
    const years = Object.values(yearMap).sort((a, b) => a.year.localeCompare(b.year));

    const series = [];
    if (flowFilter !== "expense") series.push({ name: "Yıllık Gelir", color: "#16a34a", values: years.map((y) => y.income) });
    if (flowFilter !== "income") series.push({ name: "Yıllık Gider", color: "#dc2626", values: years.map((y) => y.expense) });

    canvasEl.innerHTML = `
      <div class="report-chart-card">
        <h3 class="report-chart-title">Yıl - Yıl Karşılaştırma Grafiği</h3>
        ${buildGroupedBarSvg(years.map((y) => y.year), series)}
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Yıl</th>
              <th>Dönem Sayısı</th>
              ${flowFilter !== "expense" ? "<th>Toplam Gelir</th>" : ""}
              ${flowFilter !== "income" ? "<th>Toplam Gider</th>" : ""}
            </tr>
          </thead>
          <tbody>
            ${years
              .map(
                (y) => `
              <tr>
                <td><strong>${escapeRepHtml(y.year)}</strong></td>
                <td>${y.months} ay</td>
                ${flowFilter !== "expense" ? `<td style="text-align:right; font-weight:700;">${fmtTL(y.income)}</td>` : ""}
                ${flowFilter !== "income" ? `<td style="text-align:right; font-weight:700;">${fmtTL(y.expense)}</td>` : ""}
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "category_breakdown") {
    const flows = flowFilter === "all" ? ["expense", "income"] : [flowFilter];
    const aggMap = {};

    for (const p of periods) {
      for (const fl of flows) {
        const sum = computePeriodFlowSummary(p, fl, state, kalemFilterId);
        for (const k of sum.byKalem) {
          const flowLabel = fl === "income" ? "Gelir" : "Gider";
          if (k.subRows && k.subRows.length > 0) {
            for (const sub of k.subRows) {
              const mapKey = `${k.kalemId}__${sub.subId}__${fl}`;
              if (!aggMap[mapKey]) {
                aggMap[mapKey] = {
                  name: `${k.kalemName} › ${sub.name}`,
                  flowLabel,
                  total: 0
                };
              }
              aggMap[mapKey].total += sub.amount;
            }
          } else {
            const mapKey = `${k.kalemId}__${fl}`;
            if (!aggMap[mapKey]) {
              aggMap[mapKey] = {
                name: k.kalemName,
                flowLabel,
                total: 0
              };
            }
            aggMap[mapKey].total += k.amount;
          }
        }
      }
    }

    const list = Object.values(aggMap).sort((a, b) => b.total - a.total);
    canvasEl.innerHTML = `
      <div class="report-chart-card">
        <h3 class="report-chart-title">Kalem &amp; Alt Grup Bazlı Toplam Dağılım Grafiği</h3>
        ${buildGroupedBarSvg(
          list.map((x) => `${x.name} (${x.flowLabel})`),
          [{ name: "Toplam Tutar", color: "#0f766e", values: list.map((x) => x.total) }]
        )}
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Hesap Kalemi / Alt Grup</th><th>Tür</th><th>Seçili Aralık Toplamı</th></tr></thead>
          <tbody>
            ${list
              .map(
                (x) => `
              <tr>
                <td><strong>${escapeRepHtml(x.name)}</strong></td>
                <td>${escapeRepHtml(x.flowLabel)}</td>
                <td style="text-align:right; font-weight:700;">${fmtTL(x.total)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "payment_status") {
    const rows = periods.map((p) => {
      const exp = computePeriodFlowSummary(p, "expense", state, kalemFilterId);
      return { period: p, total: exp.total, paid: exp.paid, rem: exp.remaining };
    });

    const totAll = rows.reduce((s, r) => s + r.total, 0);
    const totPaid = rows.reduce((s, r) => s + r.paid, 0);
    const totRem = rows.reduce((s, r) => s + r.rem, 0);

    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Toplam Gider</div><div class="report-kpi-value">${fmtTL(totAll)}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Ödenen</div><div class="report-kpi-value">${fmtTL(totPaid)}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Kalan</div><div class="report-kpi-value">${fmtTL(totRem)}</div></div>
      </div>
      <div class="report-chart-card">
        <h3 class="report-chart-title">Ödenen vs. Kalan Gider Grafiği</h3>
        ${buildGroupedBarSvg(rows.map((r) => r.period), [
          { name: "Ödenen", color: "#16a34a", values: rows.map((r) => r.paid) },
          { name: "Kalan", color: "#dc2626", values: rows.map((r) => r.rem) }
        ])}
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Dönem</th><th>Toplam Gider</th><th>Ödenen</th><th>Kalan</th></tr></thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td><strong>${escapeRepHtml(r.period)}</strong></td>
                <td style="text-align:right;">${fmtTL(r.total)}</td>
                <td style="text-align:right;">${fmtTL(r.paid)}</td>
                <td style="text-align:right; font-weight:700;">${fmtTL(r.rem)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "cc_installments") {
    const cards = state.creditCards || [];
    const items = state.ccItems || [];
    const baseYM = periods[periods.length - 1];
    const baseIdx = monthToIdx(baseYM);
    const projMonths = [];
    for (let i = 0; i < 6; i++) {
      projMonths.push(idxToMonth(baseIdx + i));
    }

    const cardSeries = cards.map((c, idx) => {
      const palette = ["#1d4ed8", "#9333ea", "#ea580c", "#0d9488", "#be123c"];
      return {
        name: c.bankName,
        color: palette[idx % palette.length],
        values: projMonths.map((ym) =>
          items
            .filter((it) => it.cardId === c.id)
            .reduce((s, it) => {
              const m = getCcMatch(it, ym);
              return s + (m ? m.amount : 0);
            }, 0)
        )
      };
    });

    const cardMap = Object.fromEntries(cards.map((c) => [c.id, c.bankName]));
    const detailedCcRows = [];
    for (const ym of periods) {
      for (const it of items) {
        const m = getCcMatch(it, ym);
        if (!m) continue;
        detailedCcRows.push({
          period: ym,
          installmentDate: getInstallmentDateForStep(it.expenseDate, it.startPeriod, m.step),
          bankName: cardMap[it.cardId] || "Kart",
          description: it.description,
          totalAmount: Number(it.totalAmount) || 0,
          stepText: `${m.step}/${m.count}`,
          monthAmount: m.amount
        });
      }
    }
    detailedCcRows.sort((a, b) => a.installmentDate.localeCompare(b.installmentDate));

    canvasEl.innerHTML = `
      <div class="report-chart-card">
        <h3 class="report-chart-title">6 Dönemlik Kredi Kartı Taksit Projeksiyonu (${escapeRepHtml(baseYM)} İtibarıyla)</h3>
        ${
          cardSeries.length
            ? buildGroupedBarSvg(projMonths, cardSeries)
            : `<div class="item-meta">Kayıtlı kredi kartı bulunmuyor.</div>`
        }
      </div>
      <div class="sheet-frame" style="min-height:auto; margin-bottom:18px;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Dönem</th>
              ${cards.map((c) => `<th>${escapeRepHtml(c.bankName)}</th>`).join("")}
              <th>Toplam</th>
            </tr>
          </thead>
          <tbody>
            ${projMonths
              .map((ym, mIdx) => {
                const rowSum = cardSeries.reduce((s, cs) => s + (cs.values[mIdx] || 0), 0);
                return `
                  <tr>
                    <td><strong>${escapeRepHtml(ym)}</strong></td>
                    ${cardSeries
                      .map((cs) => `<td style="text-align:right;">${fmtTL(cs.values[mIdx] || 0)}</td>`)
                      .join("")}
                    <td style="text-align:right; font-weight:700;">${fmtTL(rowSum)}</td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>

      <h3 class="report-chart-title">Seçili Dönem Aralığı Kredi Kartı Harcama &amp; Taksit Listesi</h3>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Taksit Dönemi</th>
              <th>Harcama / Taksit Tarihi</th>
              <th>Kart</th>
              <th>Açıklama</th>
              <th>Ana Tutar</th>
              <th>Taksit</th>
              <th>Dönem Tutarı</th>
            </tr>
          </thead>
          <tbody>
            ${
              detailedCcRows.length
                ? detailedCcRows
                    .map(
                      (r) => `
                  <tr>
                    <td><strong>${escapeRepHtml(r.period)}</strong></td>
                    <td>${escapeRepHtml(formatDateTR(r.installmentDate))}</td>
                    <td>${escapeRepHtml(r.bankName)}</td>
                    <td>${escapeRepHtml(r.description)}</td>
                    <td style="text-align:right;">${fmtTL(r.totalAmount)}</td>
                    <td>${escapeRepHtml(r.stepText)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(r.monthAmount)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="item-meta">Bu aralıkta kart harcaması bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }
}

function populatePeriodSelects() {
  const state = dataProviderFn();
  const periods = [...(state.registeredPeriods || [])].sort();
  const fromEl = document.getElementById("reportPeriodFrom");
  const toEl = document.getElementById("reportPeriodTo");
  const kalemEl = document.getElementById("reportKalemFilter");

  if (kalemEl) {
    const prevKalem = kalemEl.value;
    const kalemOpts = [`<option value="">Tüm Hesap Kalemleri</option>`].concat(
      (state.kalemler || []).map(
        (k) => `<option value="${escapeRepHtml(k.id)}">${escapeRepHtml(k.name)}</option>`
      )
    );
    kalemEl.innerHTML = kalemOpts.join("");
    if (prevKalem) kalemEl.value = prevKalem;
  }

  if (!fromEl || !toEl) return;

  if (!periods.length) {
    fromEl.innerHTML = `<option value="">-</option>`;
    toEl.innerHTML = `<option value="">-</option>`;
    return;
  }

  const prevFrom = fromEl.value;
  const prevTo = toEl.value;
  const opts = periods.map((p) => `<option value="${escapeRepHtml(p)}">${escapeRepHtml(p)}</option>`).join("");
  fromEl.innerHTML = opts;
  toEl.innerHTML = opts;

  fromEl.value = periods.includes(prevFrom) ? prevFrom : periods[0];
  toEl.value = periods.includes(prevTo) ? prevTo : periods[periods.length - 1];
}

export function clearReportCanvas() {
  const canvasEl = document.getElementById("reportOutputCanvas");
  if (!canvasEl) return;
  canvasEl.innerHTML = `<div class="report-empty-state">Rapor ve listeleme alanı hazır. Üstten tür, tarih aralığı ve gerekirse hesap kalemi seçip <strong>Listele / Rapor Oluştur</strong> butonuna basın.</div>`;
}

export function openReportsView(presetOptions = null) {
  isReportsOpen = true;
  const viewEl = document.getElementById("reportsView");
  const workspaceEl = document.getElementById("budgetWorkspace");
  const btnOpenEl = document.getElementById("btnOpenReports");

  if (viewEl) viewEl.classList.add("open");
  if (workspaceEl) workspaceEl.style.display = "none";
  if (btnOpenEl) btnOpenEl.classList.add("active");

  populatePeriodSelects();

  if (presetOptions && typeof presetOptions === "object") {
    const typeEl = document.getElementById("reportTypeSelect");
    const flowEl = document.getElementById("reportFlowFilter");
    const kalemEl = document.getElementById("reportKalemFilter");
    if (typeEl && presetOptions.type) typeEl.value = presetOptions.type;
    if (flowEl && presetOptions.flow) flowEl.value = presetOptions.flow;
    if (kalemEl && presetOptions.kalemId !== undefined) kalemEl.value = presetOptions.kalemId;
    renderReportContent();
  } else {
    clearReportCanvas();
  }

  onOpenFn();
}

export function closeReportsView() {
  if (!isReportsOpen) return;
  isReportsOpen = false;
  const viewEl = document.getElementById("reportsView");
  const workspaceEl = document.getElementById("budgetWorkspace");
  const btnOpenEl = document.getElementById("btnOpenReports");

  if (viewEl) viewEl.classList.remove("open");
  if (workspaceEl) workspaceEl.style.display = "";
  if (btnOpenEl) btnOpenEl.classList.remove("active");

  clearReportCanvas();
  onCloseFn();
}

export function initReportsModule({ getReportData, onReportsOpen, onReportsClose } = {}) {
  if (typeof getReportData === "function") dataProviderFn = getReportData;
  if (typeof onReportsOpen === "function") onOpenFn = onReportsOpen;
  if (typeof onReportsClose === "function") onCloseFn = onReportsClose;

  const btnOpen = document.getElementById("btnOpenReports");
  const btnBack = document.getElementById("btnBackToBudget");
  const btnGenerate = document.getElementById("btnGenerateReport");
  const btnClear = document.getElementById("btnClearReport");
  const btnPrint = document.getElementById("btnPrintReport");

  if (btnOpen) {
    btnOpen.addEventListener("click", () => {
      if (isReportsOpen) {
        closeReportsView();
      } else {
        openReportsView();
      }
    });
  }

  if (btnBack) {
    btnBack.addEventListener("click", () => {
      closeReportsView();
    });
  }

  if (btnGenerate) {
    btnGenerate.addEventListener("click", () => {
      renderReportContent();
    });
  }

  if (btnClear) {
    btnClear.addEventListener("click", () => {
      clearReportCanvas();
    });
  }

  if (btnPrint) {
    btnPrint.addEventListener("click", () => {
      window.print();
    });
  }

  document.querySelectorAll("[data-quick-list]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const listType = btn.getAttribute("data-quick-list") || "detailed_list";
      const listFlow = btn.getAttribute("data-quick-flow") || "all";
      openReportsView({ type: listType, flow: listFlow, kalemId: "" });
    });
  });

  clearReportCanvas();
}
