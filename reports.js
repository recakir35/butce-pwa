let dataProviderFn = () => ({
  registeredPeriods: [],
  kalemler: [],
  periodEntriesMap: {},
  creditCards: [],
  ccItems: [],
  maasKayitlari: [],
  yatirimDurumu: {},
  yatirimGecmis: [],
  borclarListesi: [],
  notes: [],
  infoNotes: [],
  tasks: []
});

let onOpenFn = () => {};
let onCloseFn = () => {};
let isReportsOpen = false;
let currentViewMode = "list"; // "list" | "report"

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

function fmtShortTL(val) {
  const n = Number(val || 0);
  if (n === 0) return "-";
  return `${n.toLocaleString("tr-TR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} TL`;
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

function addMonthsToDateStr(dateStr, monthsToAdd) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || "-";
  const [y, m, d] = dateStr.split("-").map(Number);
  const targetIdx = y * 12 + (m - 1) + monthsToAdd;
  const targetY = Math.floor(targetIdx / 12);
  const targetM = (targetIdx % 12) + 1;
  const maxDayInMonth = new Date(targetY, targetM, 0).getDate();
  const safeDay = Math.min(d, maxDayInMonth);
  return `${targetY}-${String(targetM).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
}

function formatDateTR(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || "-";
  const [y, m, d] = isoDate.split("-");
  return `${d}.${m}.${y}`;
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
  const startPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ccItem.startPeriod || ""))
    ? ccItem.startPeriod
    : (ccItem.date && ccItem.date.length >= 7 ? ccItem.date.slice(0, 7) : period);
  const startIdx = monthToIdx(startPeriod);
  const cnt = Math.max(1, Number(ccItem.installments) || 1);
  const step = selIdx - startIdx + 1;
  if (step < 1 || step > cnt) return null;
  const totalAmt = Number(ccItem.totalAmount) || 0;
  const monthOffsetFromDate =
    ccItem.date && ccItem.date.length >= 7
      ? (startIdx - monthToIdx(ccItem.date.slice(0, 7))) + (step - 1)
      : step - 1;
  return {
    step,
    count: cnt,
    installmentDate: ccItem.date ? addMonthsToDateStr(ccItem.date, monthOffsetFromDate) : "",
    amount: totalAmt / cnt
  };
}

function computePeriodFlowSummary(period, flow, state, kalemFilterId = "all") {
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
    if (kalemFilterId !== "all" && item.id !== kalemFilterId) continue;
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
        amt += val;
        if (sOv.paid) itemPaid += val;
        subRows.push({
          subId: s.subId,
          subName: s.name || "(İsimsiz Alt Kalem)",
          amount: val,
          paid: Boolean(sOv.paid),
          dueDate: sOv.dueDate || "",
          note: sOv.note || ""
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
      dueDate: ov.dueDate || "",
      note: ov.note || "",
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

function buildMonthMatrixHtml(periods, flows, state, kalemFilter) {
  const rowMap = new Map();
  const colTotals = Object.fromEntries(periods.map((p) => [p, 0]));
  let grandTotal = 0;

  for (const p of periods) {
    for (const fl of flows) {
      const sum = computePeriodFlowSummary(p, fl, state, kalemFilter);
      for (const k of sum.byKalem) {
        const mainKey = `${k.kalemId}__${fl}`;
        if (!rowMap.has(mainKey)) {
          rowMap.set(mainKey, {
            key: mainKey,
            label: k.kalemName,
            flowLabel: fl === "income" ? "Gelir" : "Gider",
            isSub: false,
            values: {},
            rowTotal: 0
          });
        }
        const mainRec = rowMap.get(mainKey);
        mainRec.values[p] = (mainRec.values[p] || 0) + k.amount;
        mainRec.rowTotal += k.amount;
        colTotals[p] = (colTotals[p] || 0) + k.amount;
        grandTotal += k.amount;

        for (const sub of k.subRows || []) {
          const subKey = `${k.kalemId}__${fl}__sub__${sub.subName}`;
          if (!rowMap.has(subKey)) {
            rowMap.set(subKey, {
              key: subKey,
              label: sub.subName,
              parentLabel: k.kalemName,
              flowLabel: fl === "income" ? "Gelir" : "Gider",
              isSub: true,
              values: {},
              rowTotal: 0
            });
          }
          const subRec = rowMap.get(subKey);
          subRec.values[p] = (subRec.values[p] || 0) + sub.amount;
          subRec.rowTotal += sub.amount;
        }
      }
    }
  }

  const rows = Array.from(rowMap.values());
  if (!rows.length) {
    return `<div class="report-empty-state">Seçili filtrelere uygun kayıt bulunamadı.</div>`;
  }

  return `
    <div class="list-section-header">
      <h3 class="list-section-title">Ay Ay Sütunlu Tablo Görünümü (${periods.length} Dönem)</h3>
      <span class="badge">${rows.length} Satır</span>
    </div>
    <div class="sheet-frame matrix-scroll" style="min-height:auto; margin-bottom:18px;">
      <table class="excel-table matrix-table">
        <thead>
          <tr>
            <th>Hesap Kalemi / Alt Kalem</th>
            <th>Tür</th>
            ${periods.map((p) => `<th style="text-align:right;">${escapeRepHtml(p)}</th>`).join("")}
            <th style="text-align:right;">Satır Toplamı</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
            <tr class="${r.isSub ? "sub-row" : ""}">
              <td style="${r.isSub ? "padding-left:24px;" : ""}">
                ${r.isSub ? `↳ <strong>${escapeRepHtml(r.label)}</strong>` : `<strong>${escapeRepHtml(r.label)}</strong>`}
              </td>
              <td>${escapeRepHtml(r.flowLabel)}</td>
              ${periods
                .map(
                  (p) =>
                    `<td style="text-align:right;${r.isSub ? "" : " font-weight:600;"}">${fmtShortTL(r.values[p] || 0)}</td>`
                )
                .join("")}
              <td style="text-align:right; font-weight:700;">${fmtTL(r.rowTotal)}</td>
            </tr>`
            )
            .join("")}
        </tbody>
        <tfoot>
          <tr>
            <td>GENEL TOPLAM</td>
            <td>-</td>
            ${periods.map((p) => `<td style="text-align:right;">${fmtTL(colTotals[p] || 0)}</td>`).join("")}
            <td style="text-align:right;">${fmtTL(grandTotal)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

function renderListOnlyContent(state, type, flowFilter, kalemFilter, periods) {
  const canvasEl = document.getElementById("reportOutputCanvas");
  if (!canvasEl) return;

  if (type === "kalem_detailed_list" || type === "month_compare") {
    const flows = flowFilter === "all" ? ["income", "expense"] : [flowFilter];
    const matrixHtml = buildMonthMatrixHtml(periods, flows, state, kalemFilter);

    const flatRows = [];
    for (const p of periods) {
      for (const fl of flows) {
        const sum = computePeriodFlowSummary(p, fl, state, kalemFilter);
        for (const k of sum.byKalem) {
          if (k.subRows && k.subRows.length > 0) {
            for (const sub of k.subRows) {
              flatRows.push({
                period: p,
                flowText: fl === "income" ? "Gelir" : "Gider",
                kalemName: k.kalemName,
                subName: sub.subName,
                amount: sub.amount,
                paidStatus: fl === "expense" ? (sub.paid ? "Ödendi" : "Ödenmedi") : "Gelir",
                dueDate: sub.dueDate || "-",
                note: sub.note || k.note || "-"
              });
            }
          } else {
            flatRows.push({
              period: p,
              flowText: fl === "income" ? "Gelir" : "Gider",
              kalemName: k.kalemName,
              subName: "-",
              amount: k.amount,
              paidStatus: fl === "expense" ? (k.remaining <= 0 && k.amount > 0 ? "Ödendi" : "Ödenmedi") : "Gelir",
              dueDate: k.dueDate || "-",
              note: k.note || "-"
            });
          }
        }
      }
    }

    canvasEl.innerHTML = `
      ${matrixHtml}
      <div class="list-section-header">
        <h3 class="list-section-title">Satır Satır Detay Dökümü</h3>
        <span class="badge">${flatRows.length} Kayıt</span>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Dönem</th>
              <th>Tür</th>
              <th>Hesap Kalemi</th>
              <th>Alt Kalem (Telefon / Abone vb.)</th>
              <th style="text-align:right;">Tutar</th>
              <th>Durum</th>
              <th>Tarih</th>
              <th>Açıklama</th>
            </tr>
          </thead>
          <tbody>
            ${
              flatRows.length
                ? flatRows
                    .map(
                      (r, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeRepHtml(r.period)}</strong></td>
                    <td>${escapeRepHtml(r.flowText)}</td>
                    <td>${escapeRepHtml(r.kalemName)}</td>
                    <td><strong>${escapeRepHtml(r.subName)}</strong></td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(r.amount)}</td>
                    <td>${escapeRepHtml(r.paidStatus)}</td>
                    <td>${escapeRepHtml(r.dueDate)}</td>
                    <td>${escapeRepHtml(r.note)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="9" class="item-meta">Kayıt bulunamadı.</td></tr>`
            }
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
      yearMap[yr].income += computePeriodFlowSummary(p, "income", state, kalemFilter).total;
      yearMap[yr].expense += computePeriodFlowSummary(p, "expense", state, kalemFilter).total;
      yearMap[yr].months += 1;
    }
    const years = Object.values(yearMap).sort((a, b) => a.year.localeCompare(b.year));

    canvasEl.innerHTML = `
      <div class="list-section-header">
        <h3 class="list-section-title">Yıllık Liste</h3>
        <span class="badge">${years.length} Yıl</span>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Yıl</th>
              <th>Dönem Sayısı</th>
              ${flowFilter !== "expense" ? `<th style="text-align:right;">Toplam Gelir</th>` : ""}
              ${flowFilter !== "income" ? `<th style="text-align:right;">Toplam Gider</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${years
              .map(
                (y) => `
              <tr>
                <td><strong>${escapeRepHtml(y.year)}</strong></td>
                <td>${y.months} ay</td>
                ${flowFilter !== "expense" ? `<td style="text-align:right;">${fmtTL(y.income)}</td>` : ""}
                ${flowFilter !== "income" ? `<td style="text-align:right;">${fmtTL(y.expense)}</td>` : ""}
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
        const sum = computePeriodFlowSummary(p, fl, state, kalemFilter);
        for (const k of sum.byKalem) {
          const mapKey = `${k.kalemId}__${fl}`;
          if (!aggMap[mapKey]) {
            aggMap[mapKey] = {
              name: k.kalemName,
              flowLabel: fl === "income" ? "Gelir" : "Gider",
              total: 0,
              subs: {}
            };
          }
          aggMap[mapKey].total += k.amount;
          for (const sub of k.subRows || []) {
            aggMap[mapKey].subs[sub.subName] = (aggMap[mapKey].subs[sub.subName] || 0) + sub.amount;
          }
        }
      }
    }

    const list = Object.values(aggMap).sort((a, b) => b.total - a.total);
    canvasEl.innerHTML = `
      <div class="list-section-header">
        <h3 class="list-section-title">Hesap Kalemi & Alt Grup Toplam Listesi</h3>
        <span class="badge">${list.length} Ana Kalem</span>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Hesap Kalemi / Alt Grup</th><th>Tür</th><th style="text-align:right;">Seçili Aralık Toplamı</th></tr></thead>
          <tbody>
            ${list
              .map((x) => {
                const subEntries = Object.entries(x.subs);
                const subHtml = subEntries
                  .map(
                    ([sName, sVal]) => `
                    <tr style="background:#f8fafc;">
                      <td style="padding-left:26px;">↳ ${escapeRepHtml(sName)}</td>
                      <td>Alt Grup</td>
                      <td style="text-align:right;">${fmtTL(sVal)}</td>
                    </tr>`
                  )
                  .join("");
                return `
                  <tr>
                    <td><strong>${escapeRepHtml(x.name)}</strong></td>
                    <td>${escapeRepHtml(x.flowLabel)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(x.total)}</td>
                  </tr>
                  ${subHtml}
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "payment_status") {
    const rows = periods.map((p) => {
      const exp = computePeriodFlowSummary(p, "expense", state, kalemFilter);
      return { period: p, total: exp.total, paid: exp.paid, rem: exp.remaining };
    });

    canvasEl.innerHTML = `
      <div class="list-section-header">
        <h3 class="list-section-title">Ödeme Durumu Listesi</h3>
        <span class="badge">${rows.length} Dönem</span>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Dönem</th><th style="text-align:right;">Toplam Gider</th><th style="text-align:right;">Ödenen</th><th style="text-align:right;">Kalan</th></tr></thead>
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
    const cardMap = Object.fromEntries(cards.map((c) => [c.id, c.bankName]));

    const detailedCcRows = [];
    for (const p of periods) {
      for (const it of items) {
        const m = getCcMatch(it, p);
        if (!m) continue;
        detailedCcRows.push({
          period: p,
          installmentDate: m.installmentDate || it.date || "",
          firstDate: it.date || "",
          bankName: cardMap[it.cardId] || "Kart",
          desc: it.desc || "",
          totalAmount: Number(it.totalAmount) || 0,
          stepText: m.count > 1 ? `${m.step}/${m.count}. Taksit` : "Tek Çekim",
          amount: m.amount
        });
      }
    }
    detailedCcRows.sort((a, b) => a.installmentDate.localeCompare(b.installmentDate));
    const sumCc = detailedCcRows.reduce((s, r) => s + r.amount, 0);

    canvasEl.innerHTML = `
      <div class="list-section-header">
        <h3 class="list-section-title">Kredi Kartı Harcama & Taksit Listesi</h3>
        <span class="badge">${detailedCcRows.length} Satır · Toplam: ${fmtTL(sumCc)}</span>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Dönem</th>
              <th>Taksit Tarihi</th>
              <th>İlk Harcama Tarihi</th>
              <th>Kart / Banka</th>
              <th>Açıklama</th>
              <th>Taksit</th>
              <th style="text-align:right;">Dönem Tutarı</th>
            </tr>
          </thead>
          <tbody>
            ${
              detailedCcRows.length
                ? detailedCcRows
                    .map(
                      (r, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeRepHtml(r.period)}</strong></td>
                    <td>${escapeRepHtml(formatDateTR(r.installmentDate))}</td>
                    <td>${escapeRepHtml(formatDateTR(r.firstDate))}</td>
                    <td>${escapeRepHtml(r.bankName)}</td>
                    <td>${escapeRepHtml(r.desc)}</td>
                    <td><span class="badge">${escapeRepHtml(r.stepText)}</span></td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(r.amount)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="8" class="item-meta">Seçili aralıkta kredi kartı harcaması bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  renderSharedTableViews(canvasEl, state, type, periods, true);
}

function renderSharedTableViews(canvasEl, state, type, periods, listOnly) {
  if (type === "salary_list") {
    const maasList = (state.maasKayitlari || [])
      .filter((m) => !m.donem || periods.includes(m.donem))
      .slice()
      .sort((a, b) => String(b.donem || "").localeCompare(String(a.donem || "")));
    const totMaas = maasList.reduce((s, m) => s + (Number(m.maas) || 0), 0);
    const totNakit = maasList.reduce((s, m) => s + (Number(m.nakit) || 0), 0);

    const headerHtml = listOnly
      ? `<div class="list-section-header"><h3 class="list-section-title">Maaş Kayıtları Listesi</h3><span class="badge">${maasList.length} Kayıt</span></div>`
      : `<div class="report-kpi-grid">
          <div class="report-kpi-box"><div class="report-kpi-label">Kayıt Sayısı</div><div class="report-kpi-value">${maasList.length}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Toplam Maaş</div><div class="report-kpi-value">${fmtTL(totMaas)}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Toplam Nakit</div><div class="report-kpi-value">${fmtTL(totNakit)}</div></div>
        </div>`;

    canvasEl.innerHTML = `
      ${headerHtml}
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Dönem</th><th>SGK</th><th>Ceza</th><th>Yatan</th><th>Ek</th><th>Elden</th><th>Hakediş</th><th>Maaş</th><th>Nakit</th></tr></thead>
          <tbody>
            ${
              maasList.length
                ? maasList
                    .map(
                      (m) => `
                  <tr>
                    <td><strong>${escapeRepHtml(m.donem || "-")}</strong></td>
                    <td style="text-align:right;">${fmtTL(m.sgk)}</td>
                    <td style="text-align:right;">${fmtTL(m.ceza)}</td>
                    <td style="text-align:right;">${fmtTL(m.yatan)}</td>
                    <td style="text-align:right;">${fmtTL(m.ek)}</td>
                    <td style="text-align:right;">${fmtTL(m.elden)}</td>
                    <td style="text-align:right;">${fmtTL(m.hakedis)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(m.maas)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(m.nakit)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="9" class="item-meta">Seçili aralıkta maaş kaydı bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "notes_summary") {
    const allNotes = state.notes || [];
    const filteredNotes = allNotes.filter((n) => !n.period || periods.includes(n.period));
    const doneCount = filteredNotes.filter((n) => n.done).length;
    const openCount = filteredNotes.length - doneCount;

    const groupCounts = {};
    for (const n of filteredNotes) {
      const g = n.group || "Genel";
      groupCounts[g] = (groupCounts[g] || 0) + 1;
    }
    const groupKeys = Object.keys(groupCounts);

    const topHtml = listOnly
      ? `<div class="list-section-header"><h3 class="list-section-title">Normal Notlar & Hatırlatmalar Listesi</h3><span class="badge">${filteredNotes.length} Not</span></div>`
      : `<div class="report-kpi-grid">
          <div class="report-kpi-box"><div class="report-kpi-label">Toplam Not</div><div class="report-kpi-value">${filteredNotes.length}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Yapılan</div><div class="report-kpi-value">${doneCount}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Bekleyen</div><div class="report-kpi-value">${openCount}</div></div>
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
        </div>`;

    canvasEl.innerHTML = `
      ${topHtml}
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>#</th><th>Not</th><th>Grup</th><th>Dönem</th><th>Son Tarih</th><th>Hatırlatma</th><th>Durum</th></tr></thead>
          <tbody>
            ${
              filteredNotes.length
                ? filteredNotes
                    .map(
                      (n, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td>${escapeRepHtml(n.text)}</td>
                    <td>${escapeRepHtml(n.group || "Genel")}</td>
                    <td>${escapeRepHtml(n.period || "Genel")}</td>
                    <td>${escapeRepHtml(n.dueDate || "-")}</td>
                    <td>${escapeRepHtml(n.reminderAt || "-")}</td>
                    <td>${n.done ? "Yapıldı" : "Bekliyor"}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="item-meta">Not bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "info_notes_list") {
    const infoList = state.infoNotes || [];
    const topHtml = listOnly
      ? `<div class="list-section-header"><h3 class="list-section-title">Bilgi Notları Listesi</h3><span class="badge">${infoList.length} Kayıt</span></div>`
      : `<div class="report-kpi-grid"><div class="report-kpi-box"><div class="report-kpi-label">Toplam Bilgi Notu</div><div class="report-kpi-value">${infoList.length}</div></div></div>`;

    canvasEl.innerHTML = `
      ${topHtml}
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>#</th><th>Konu</th><th>Bilgi Notu</th><th>Kategori</th><th>Tarih</th></tr></thead>
          <tbody>
            ${
              infoList.length
                ? infoList
                    .map(
                      (bn, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeRepHtml(bn.konu || "-")}</strong></td>
                    <td>${escapeRepHtml(bn.not || "")}</td>
                    <td>${escapeRepHtml(bn.kategori || "Genel")}</td>
                    <td>${escapeRepHtml(bn.tarih || "-")}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5" class="item-meta">Kayıtlı bilgi notu bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "tasks_list") {
    const tasks = state.tasks || [];
    const topHtml = listOnly
      ? `<div class="list-section-header"><h3 class="list-section-title">Görevler & Modem Kontrol Listesi</h3><span class="badge">${tasks.length} Görev</span></div>`
      : `<div class="report-kpi-grid"><div class="report-kpi-box"><div class="report-kpi-label">Toplam Görev</div><div class="report-kpi-value">${tasks.length}</div></div></div>`;

    canvasEl.innerHTML = `
      ${topHtml}
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Görev</th>
              <th>Modem Adresi</th>
              <th>Tarih Aralığı</th>
              <th>Son Durum</th>
              <th>Son Kontrol</th>
              <th>Kayıt Geçmişi</th>
            </tr>
          </thead>
          <tbody>
            ${
              tasks.length
                ? tasks
                    .map(
                      (t, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeRepHtml(t.title || "-")}</strong></td>
                    <td>${escapeRepHtml(t.modemUrl || "-")}</td>
                    <td>${escapeRepHtml(t.startDate || "-")} / ${escapeRepHtml(t.endDate || "-")}</td>
                    <td><strong>${escapeRepHtml(t.lastStatus || "Bekleniyor")}</strong></td>
                    <td>${escapeRepHtml(t.lastCheckedAt || "-")}</td>
                    <td>${
                      Array.isArray(t.logs) && t.logs.length
                        ? t.logs
                            .slice(0, 10)
                            .map((lg) => `${escapeRepHtml(lg.checkedAt)}: ${escapeRepHtml(lg.status)}`)
                            .join(" | ")
                        : "-"
                    }</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="item-meta">Kayıtlı görev bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "investments_list") {
    const dur = state.yatirimDurumu || {};
    const gecmis = state.yatirimGecmis || [];
    const topHtml = listOnly
      ? `<div class="list-section-header"><h3 class="list-section-title">Yatırım İşlem Geçmişi Listesi</h3><span class="badge">${gecmis.length} İşlem</span></div>`
      : `<div class="report-kpi-grid">
          <div class="report-kpi-box"><div class="report-kpi-label">Dolar ($)</div><div class="report-kpi-value">${Number(dur.dolar || 0).toLocaleString("tr-TR")}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Euro (€)</div><div class="report-kpi-value">${Number(dur.euro || 0).toLocaleString("tr-TR")}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Nakit (₺)</div><div class="report-kpi-value">${fmtTL(dur.nakit || 0)}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Altın (gr)</div><div class="report-kpi-value">${Number(dur.altin || 0).toLocaleString("tr-TR")}</div></div>
          <div class="report-kpi-box"><div class="report-kpi-label">Diğer</div><div class="report-kpi-value">${Number(dur.diger || 0).toLocaleString("tr-TR")}</div></div>
        </div>`;

    canvasEl.innerHTML = `
      ${topHtml}
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>#</th><th>Tarih</th><th>İşlem</th><th>Detay</th><th>Dolar</th><th>Euro</th><th>Nakit</th><th>Altın</th><th>Diğer</th></tr></thead>
          <tbody>
            ${
              gecmis.length
                ? gecmis
                    .map(
                      (g, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td>${escapeRepHtml(g.tarih || "-")}</td>
                    <td>${escapeRepHtml(g.islem || "-")}</td>
                    <td>${escapeRepHtml(g.detay || "-")}</td>
                    <td style="text-align:right;">${Number(g.dolar || 0).toLocaleString("tr-TR")}</td>
                    <td style="text-align:right;">${Number(g.euro || 0).toLocaleString("tr-TR")}</td>
                    <td style="text-align:right;">${fmtTL(g.nakit || 0)}</td>
                    <td style="text-align:right;">${Number(g.altin || 0).toLocaleString("tr-TR")}</td>
                    <td style="text-align:right;">${Number(g.diger || 0).toLocaleString("tr-TR")}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="9" class="item-meta">Yatırım geçmişi kaydı bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "debts_list") {
    const borclar = state.borclarListesi || [];
    const cinsMap = new Map();
    for (const b of borclar) {
      const c = String(b.cins || "TL").trim() || "TL";
      cinsMap.set(c, (cinsMap.get(c) || 0) + (Number(b.miktar) || 0));
    }
    const kpiHtml = Array.from(cinsMap.entries())
      .map(
        ([c, top]) =>
          `<div class="report-kpi-box"><div class="report-kpi-label">Toplam (${escapeRepHtml(c)})</div><div class="report-kpi-value">${top.toLocaleString("tr-TR")} ${escapeRepHtml(c)}</div></div>`
      )
      .join("");

    const topHtml = listOnly
      ? `<div class="list-section-header"><h3 class="list-section-title">Borçlar Listesi</h3><span class="badge">${borclar.length} Kayıt</span></div>`
      : `<div class="report-kpi-grid">
          <div class="report-kpi-box"><div class="report-kpi-label">Toplam Borç Kaydı</div><div class="report-kpi-value">${borclar.length}</div></div>
          ${kpiHtml}
        </div>`;

    canvasEl.innerHTML = `
      ${topHtml}
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>#</th><th>Kime</th><th style="text-align:right;">Miktar</th><th>Cinsi</th><th>Açıklama</th></tr></thead>
          <tbody>
            ${
              borclar.length
                ? borclar
                    .map(
                      (b, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeRepHtml(b.kime || "-")}</strong></td>
                    <td style="text-align:right; font-weight:700;">${Number(b.miktar || 0).toLocaleString("tr-TR")}</td>
                    <td>${escapeRepHtml(b.cins || "TL")}</td>
                    <td>${escapeRepHtml(b.aciklama || "-")}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5" class="item-meta">Kayıtlı borç bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }
}

function renderReportContent(mode = currentViewMode) {
  currentViewMode = mode;
  const canvasEl = document.getElementById("reportOutputCanvas");
  if (!canvasEl) return;

  const state = dataProviderFn();
  const type = document.getElementById("reportTypeSelect")?.value || "kalem_detailed_list";
  const flowFilter = document.getElementById("reportFlowFilter")?.value || "all";
  const kalemFilter = document.getElementById("reportKalemFilter")?.value || "all";
  const periods = getFilteredPeriods(state);

  if (!periods.length) {
    canvasEl.innerHTML = `<div class="report-empty-state">Listelenecek veya raporlanacak kayıtlı dönem bulunamadı.</div>`;
    return;
  }

  if (mode === "list") {
    renderListOnlyContent(state, type, flowFilter, kalemFilter, periods);
    return;
  }

  if (type === "month_compare") {
    const rows = periods.map((p) => {
      const inc = computePeriodFlowSummary(p, "income", state, kalemFilter).total;
      const exp = computePeriodFlowSummary(p, "expense", state, kalemFilter).total;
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
              ${flowFilter !== "expense" ? `<th>Gelir</th>` : ""}
              ${flowFilter !== "income" ? `<th>Gider</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td><strong>${escapeRepHtml(r.period)}</strong></td>
                ${flowFilter !== "expense" ? `<td style="text-align:right;">${fmtTL(r.income)}</td>` : ""}
                ${flowFilter !== "income" ? `<td style="text-align:right;">${fmtTL(r.expense)}</td>` : ""}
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
      yearMap[yr].income += computePeriodFlowSummary(p, "income", state, kalemFilter).total;
      yearMap[yr].expense += computePeriodFlowSummary(p, "expense", state, kalemFilter).total;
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
              ${flowFilter !== "expense" ? `<th>Toplam Gelir</th>` : ""}
              ${flowFilter !== "income" ? `<th>Toplam Gider</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${years
              .map(
                (y) => `
              <tr>
                <td><strong>${escapeRepHtml(y.year)}</strong></td>
                <td>${y.months} ay</td>
                ${flowFilter !== "expense" ? `<td style="text-align:right;">${fmtTL(y.income)}</td>` : ""}
                ${flowFilter !== "income" ? `<td style="text-align:right;">${fmtTL(y.expense)}</td>` : ""}
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "kalem_detailed_list") {
    const flows = flowFilter === "all" ? ["income", "expense"] : [flowFilter];
    const detailedRows = [];
    let grandTotal = 0;

    for (const p of periods) {
      for (const fl of flows) {
        const sum = computePeriodFlowSummary(p, fl, state, kalemFilter);
        for (const k of sum.byKalem) {
          grandTotal += k.amount;
          detailedRows.push(k);
          for (const sub of k.subRows || []) {
            detailedRows.push(sub);
          }
        }
      }
    }

    const monthTotals = periods.map((p) => {
      let s = 0;
      for (const fl of flows) {
        s += computePeriodFlowSummary(p, fl, state, kalemFilter).total;
      }
      return s;
    });

    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Raporlanan Dönem</div><div class="report-kpi-value">${periods.length} Ay</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Kayıt Satırı</div><div class="report-kpi-value">${detailedRows.length}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Seçili Aralık Toplamı</div><div class="report-kpi-value">${fmtTL(grandTotal)}</div></div>
      </div>
      <div class="report-chart-card">
        <h3 class="report-chart-title">Ay Ay Tutar Karşılaştırması</h3>
        ${buildGroupedBarSvg(periods, [{ name: "Aylık Toplam", color: "#1d4ed8", values: monthTotals }], 210)}
      </div>
      ${buildMonthMatrixHtml(periods, flows, state, kalemFilter)}
    `;
    return;
  }

  if (type === "category_breakdown") {
    const flows = flowFilter === "all" ? ["expense", "income"] : [flowFilter];
    const aggMap = {};

    for (const p of periods) {
      for (const fl of flows) {
        const sum = computePeriodFlowSummary(p, fl, state, kalemFilter);
        for (const k of sum.byKalem) {
          const mapKey = `${k.kalemId}__${fl}`;
          if (!aggMap[mapKey]) {
            aggMap[mapKey] = {
              name: k.kalemName,
              flowLabel: fl === "income" ? "Gelir" : "Gider",
              total: 0,
              subs: {}
            };
          }
          aggMap[mapKey].total += k.amount;
          for (const sub of k.subRows || []) {
            aggMap[mapKey].subs[sub.subName] = (aggMap[mapKey].subs[sub.subName] || 0) + sub.amount;
          }
        }
      }
    }

    const list = Object.values(aggMap).sort((a, b) => b.total - a.total);
    canvasEl.innerHTML = `
      <div class="report-chart-card">
        <h3 class="report-chart-title">Kalem Bazlı Toplam Dağılım Grafiği</h3>
        ${buildGroupedBarSvg(
          list.map((x) => `${x.name} (${x.flowLabel})`),
          [{ name: "Toplam Tutar", color: "#0f766e", values: list.map((x) => x.total) }]
        )}
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Hesap Kalemi / Alt Grup</th><th>Tür</th><th style="text-align:right;">Seçili Aralık Toplamı</th></tr></thead>
          <tbody>
            ${list
              .map((x) => {
                const subEntries = Object.entries(x.subs);
                const subHtml = subEntries
                  .map(
                    ([sName, sVal]) => `
                    <tr style="background:#f8fafc;">
                      <td style="padding-left:26px;">↳ ${escapeRepHtml(sName)}</td>
                      <td>Alt Grup</td>
                      <td style="text-align:right;">${fmtTL(sVal)}</td>
                    </tr>`
                  )
                  .join("");
                return `
                  <tr>
                    <td><strong>${escapeRepHtml(x.name)}</strong></td>
                    <td>${escapeRepHtml(x.flowLabel)}</td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(x.total)}</td>
                  </tr>
                  ${subHtml}
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (type === "payment_status") {
    const rows = periods.map((p) => {
      const exp = computePeriodFlowSummary(p, "expense", state, kalemFilter);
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
    const cardMap = Object.fromEntries(cards.map((c) => [c.id, c.bankName]));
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

    const detailedCcRows = [];
    for (const p of periods) {
      for (const it of items) {
        const m = getCcMatch(it, p);
        if (!m) continue;
        detailedCcRows.push({
          period: p,
          installmentDate: m.installmentDate || it.date || "",
          firstDate: it.date || "",
          bankName: cardMap[it.cardId] || "Kart",
          desc: it.desc || "",
          totalAmount: Number(it.totalAmount) || 0,
          stepText: m.count > 1 ? `${m.step}/${m.count}. Taksit` : "Tek Çekim",
          amount: m.amount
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
      <div class="sheet-frame" style="min-height:auto; margin-bottom:16px;">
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
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Dönem</th>
              <th>Taksit Tarihi</th>
              <th>İlk Harcama Tarihi</th>
              <th>Kart / Banka</th>
              <th>Açıklama</th>
              <th>Taksit</th>
              <th style="text-align:right;">Dönem Tutarı</th>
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
                    <td>${escapeRepHtml(formatDateTR(r.firstDate))}</td>
                    <td>${escapeRepHtml(r.bankName)}</td>
                    <td>${escapeRepHtml(r.desc)}</td>
                    <td><span class="badge">${escapeRepHtml(r.stepText)}</span></td>
                    <td style="text-align:right; font-weight:700;">${fmtTL(r.amount)}</td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" class="item-meta">Seçili aralıkta kredi kartı harcaması bulunmuyor.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  renderSharedTableViews(canvasEl, state, type, periods, false);
}

function getPeriodRangeFromSelectors(fromId, toId, state) {
  const allPeriods = [...(state.registeredPeriods || [])].sort();
  if (!allPeriods.length) return [];
  const fromVal = document.getElementById(fromId)?.value || allPeriods[0];
  const toVal = document.getElementById(toId)?.value || allPeriods[allPeriods.length - 1];
  const minP = fromVal <= toVal ? fromVal : toVal;
  const maxP = fromVal <= toVal ? toVal : fromVal;
  return allPeriods.filter((p) => p >= minP && p <= maxP);
}

function updateRightListSubFilters() {
  const state = dataProviderFn();
  const section = document.getElementById("listSectionSelect")?.value || "credit_cards";
  const subSelect = document.getElementById("listSubGroupSelect");
  const subjectList = document.getElementById("listSubjectSuggestions");
  if (!subSelect || !subjectList) return;

  const subOpts = [`<option value="all">Tümü (Tüm Alt Gruplar)</option>`];
  const subjects = new Set();

  if (section === "credit_cards") {
    for (const c of state.creditCards || []) {
      subOpts.push(`<option value="${escapeRepHtml(c.id)}">${escapeRepHtml(c.bankName)}</option>`);
    }
    for (const it of state.ccItems || []) {
      if (it.desc) subjects.add(it.desc);
    }
  } else if (section === "account_items") {
    for (const k of state.kalemler || []) {
      subOpts.push(`<option value="kalem:${escapeRepHtml(k.id)}">${escapeRepHtml(k.name)}</option>`);
      for (const s of k.subItems || []) {
        subOpts.push(`<option value="sub:${escapeRepHtml(k.id)}:${escapeRepHtml(s.name)}">↳ ${escapeRepHtml(k.name)} / ${escapeRepHtml(s.name)}</option>`);
        if (s.name) subjects.add(s.name);
      }
      if (k.name) subjects.add(k.name);
    }
  } else if (section === "notes") {
    const groups = new Set(["Genel"]);
    for (const n of state.notes || []) {
      if (n.group) groups.add(n.group);
      if (n.text) subjects.add(n.text);
    }
    for (const bn of state.infoNotes || []) {
      if (bn.kategori) groups.add(bn.kategori);
      if (bn.konu) subjects.add(bn.konu);
    }
    for (const g of groups) {
      subOpts.push(`<option value="${escapeRepHtml(g)}">${escapeRepHtml(g)}</option>`);
    }
  } else if (section === "salary") {
    const years = new Set();
    for (const m of state.maasKayitlari || []) {
      if (m.donem) {
        years.add(m.donem.slice(0, 4));
        subjects.add(m.donem);
      }
    }
    for (const y of Array.from(years).sort()) {
      subOpts.push(`<option value="${escapeRepHtml(y)}">${escapeRepHtml(y)} Yılı</option>`);
    }
  }

  subSelect.innerHTML = subOpts.join("");
  subjectList.innerHTML = Array.from(subjects)
    .slice(0, 100)
    .map((s) => `<option value="${escapeRepHtml(s)}"></option>`)
    .join("");
}

function renderRightPanelCustomList() {
  const canvasEl = document.getElementById("reportOutputCanvas");
  if (!canvasEl) return;

  const state = dataProviderFn();
  const section = document.getElementById("listSectionSelect")?.value || "credit_cards";
  const subVal = document.getElementById("listSubGroupSelect")?.value || "all";
  const subjectQuery = (document.getElementById("listSubjectInput")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("listStatusFilter")?.value || "all";
  const periods = getPeriodRangeFromSelectors("listPeriodFrom", "listPeriodTo", state);

  if (section === "credit_cards") {
    const cardMap = Object.fromEntries((state.creditCards || []).map((c) => [c.id, c.bankName]));
    const rows = [];
    for (const p of periods) {
      for (const it of state.ccItems || []) {
        if (subVal !== "all" && it.cardId !== subVal) continue;
        const m = getCcMatch(it, p);
        if (!m) continue;
        if (statusFilter === "installment" && m.count <= 1) continue;
        const bank = cardMap[it.cardId] || "Kart";
        const desc = it.desc || "";
        if (subjectQuery && !`${bank} ${desc}`.toLowerCase().includes(subjectQuery)) continue;
        rows.push({
          period: p,
          date: m.installmentDate || it.date || "-",
          bank,
          desc,
          step: m.count > 1 ? `${m.step}/${m.count}. Taksit` : "Tek Çekim",
          amount: m.amount
        });
      }
    }
    const total = rows.reduce((s, r) => s + r.amount, 0);
    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Kredi Kartı Kayıt Sayısı</div><div class="report-kpi-value">${rows.length}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Filtrelenen Dönem Toplamı</div><div class="report-kpi-value">${fmtTL(total)}</div></div>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Dönem</th><th>Tarih</th><th>Kart / Alt Grup</th><th>Konu / Açıklama</th><th>Taksit</th><th style="text-align:right;">Tutar</th></tr></thead>
          <tbody>
            ${
              rows.length
                ? rows.map((r) => `<tr><td><strong>${escapeRepHtml(r.period)}</strong></td><td>${escapeRepHtml(formatDateTR(r.date))}</td><td>${escapeRepHtml(r.bank)}</td><td>${escapeRepHtml(r.desc)}</td><td><span class="badge">${escapeRepHtml(r.step)}</span></td><td style="text-align:right; font-weight:700;">${fmtTL(r.amount)}</td></tr>`).join("")
                : `<tr><td colspan="6" class="item-meta">Seçilen kriterlere uygun kredi kartı kaydı bulunamadı.</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
    return;
  }

  if (section === "account_items") {
    const rows = [];
    const flows = statusFilter === "income" ? ["income"] : statusFilter === "expense" ? ["expense"] : ["expense", "income"];
    for (const p of periods) {
      for (const fl of flows) {
        const summary = computePeriodFlowSummary(p, fl, state, "all");
        for (const it of summary.byKalem || []) {
          const isPaid = it.amount > 0 && it.remaining <= 0;
          const noteText = it.note || "";
          if (subVal.startsWith("kalem:") && it.kalemId !== subVal.replace("kalem:", "")) continue;
          if (subVal.startsWith("sub:")) {
            const [, kId, sName] = subVal.split(":");
            if (it.kalemId !== kId) continue;
            const matchedSub = (it.subRows || []).find((sb) => sb.subName === sName);
            if (!matchedSub) continue;
            const subNote = matchedSub.note || noteText;
            if (subjectQuery && !`${it.kalemName} ${matchedSub.subName} ${subNote}`.toLowerCase().includes(subjectQuery)) continue;
            if (statusFilter === "paid_or_done" && !matchedSub.paid) continue;
            if (statusFilter === "unpaid_or_pending" && matchedSub.paid) continue;
            rows.push({
              period: p,
              flow: fl === "income" ? "Gelir" : "Gider",
              kalem: it.kalemName,
              subName: matchedSub.subName,
              paid: matchedSub.paid,
              amount: matchedSub.amount,
              note: subNote
            });
            continue;
          }
          if (statusFilter === "paid_or_done" && !isPaid) continue;
          if (statusFilter === "unpaid_or_pending" && isPaid) continue;
          const subText = (it.subRows || []).map((sb) => sb.subName).join(", ");
          if (subjectQuery && !`${it.kalemName} ${subText} ${noteText}`.toLowerCase().includes(subjectQuery)) continue;
          rows.push({
            period: p,
            flow: fl === "income" ? "Gelir" : "Gider",
            kalem: it.kalemName,
            subName: subText || "-",
            paid: isPaid,
            amount: it.amount,
            note: noteText
          });
        }
      }
    }
    const total = rows.reduce((s, r) => s + r.amount, 0);
    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Listelenen Kalem Satırı</div><div class="report-kpi-value">${rows.length}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Toplam Tutar</div><div class="report-kpi-value">${fmtTL(total)}</div></div>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Dönem</th><th>Akış</th><th>Hesap Kalemi</th><th>Alt Grup / Konu</th><th>Açıklama</th><th>Durum</th><th style="text-align:right;">Tutar</th></tr></thead>
          <tbody>
            ${
              rows.length
                ? rows.map((r) => `<tr><td><strong>${escapeRepHtml(r.period)}</strong></td><td>${escapeRepHtml(r.flow)}</td><td><strong>${escapeRepHtml(r.kalem)}</strong></td><td>${escapeRepHtml(r.subName)}</td><td>${escapeRepHtml(r.note || "-")}</td><td>${r.paid ? "Ödendi" : "Bekliyor"}</td><td style="text-align:right; font-weight:700;">${fmtTL(r.amount)}</td></tr>`).join("")
                : `<tr><td colspan="7" class="item-meta">Kriterlere uygun hesap kalemi kaydı bulunamadı.</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
    return;
  }

  if (section === "notes") {
    const mergedNotes = [];
    for (const n of state.notes || []) {
      mergedNotes.push({
        kind: "Normal Not",
        group: n.group || "Genel",
        subject: n.text || "",
        detail: n.period ? `Dönem: ${n.period}` : "-",
        date: n.dueDate || "-",
        done: Boolean(n.done)
      });
    }
    for (const bn of state.infoNotes || []) {
      mergedNotes.push({
        kind: "Bilgi Notu",
        group: bn.kategori || "Genel",
        subject: bn.konu || "(Konusuz)",
        detail: bn.not || "",
        date: bn.tarih || "-",
        done: true
      });
    }

    const filtered = mergedNotes.filter((item) => {
      if (subVal !== "all" && item.group !== subVal) return false;
      if (statusFilter === "paid_or_done" && !item.done) return false;
      if (statusFilter === "unpaid_or_pending" && item.done) return false;
      if (subjectQuery && !`${item.group} ${item.subject} ${item.detail}`.toLowerCase().includes(subjectQuery)) return false;
      return true;
    });

    canvasEl.innerHTML = `
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Not Türü</th><th>Alt Grup / Kategori</th><th>Konu / Başlık</th><th>İçerik / Dönem</th><th>Tarih</th><th>Durum</th></tr></thead>
          <tbody>
            ${
              filtered.length
                ? filtered.map((r) => `<tr><td><span class="badge">${escapeRepHtml(r.kind)}</span></td><td>${escapeRepHtml(r.group)}</td><td><strong>${escapeRepHtml(r.subject)}</strong></td><td>${escapeRepHtml(r.detail)}</td><td>${escapeRepHtml(r.date)}</td><td>${r.done ? "Tamamlandı" : "Bekliyor"}</td></tr>`).join("")
                : `<tr><td colspan="6" class="item-meta">Seçilen kriterlere uygun not bulunamadı.</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
    return;
  }

  if (section === "salary") {
    const rows = (state.maasKayitlari || []).filter((m) => {
      if (subVal !== "all" && !String(m.donem || "").startsWith(subVal)) return false;
      if (subjectQuery && !JSON.stringify(m).toLowerCase().includes(subjectQuery)) return false;
      return true;
    });
    const toplamMaas = rows.reduce((s, r) => s + (Number(r.maas) || 0), 0);

    canvasEl.innerHTML = `
      <div class="report-kpi-grid">
        <div class="report-kpi-box"><div class="report-kpi-label">Maaş Dönem Sayısı</div><div class="report-kpi-value">${rows.length}</div></div>
        <div class="report-kpi-box"><div class="report-kpi-label">Toplam Net Maaş</div><div class="report-kpi-value">${fmtTL(toplamMaas)}</div></div>
      </div>
      <div class="sheet-frame" style="min-height:auto;">
        <table class="excel-table">
          <thead><tr><th>Dönem</th><th style="text-align:right;">Hakediş</th><th style="text-align:right;">SGK / Kesinti</th><th style="text-align:right;">Yatan</th><th style="text-align:right;">Ek / Elden</th><th style="text-align:right;">Toplam Maaş</th></tr></thead>
          <tbody>
            ${
              rows.length
                ? rows.map((r) => `<tr><td><strong>${escapeRepHtml(r.donem || "-")}</strong></td><td style="text-align:right;">${fmtTL(r.hakedis)}</td><td style="text-align:right;">${fmtTL((Number(r.sgk) || 0) + (Number(r.ceza) || 0))}</td><td style="text-align:right;">${fmtTL(r.yatan)}</td><td style="text-align:right;">${fmtTL((Number(r.ek) || 0) + (Number(r.elden) || 0))}</td><td style="text-align:right; font-weight:700;">${fmtTL(r.maas)}</td></tr>`).join("")
                : `<tr><td colspan="6" class="item-meta">Kriterlere uygun maaş kaydı bulunamadı.</td></tr>`
            }
          </tbody>
        </table>
      </div>`;
  }
}

function populateReportSelectors() {
  const state = dataProviderFn();
  const periods = [...(state.registeredPeriods || [])].sort();
  const fromEl = document.getElementById("reportPeriodFrom");
  const toEl = document.getElementById("reportPeriodTo");
  const listFromEl = document.getElementById("listPeriodFrom");
  const listToEl = document.getElementById("listPeriodTo");
  const kalemEl = document.getElementById("reportKalemFilter");

  const opts = periods.map((p) => `<option value="${escapeRepHtml(p)}">${escapeRepHtml(p)}</option>`).join("");
  if (fromEl && toEl) {
    fromEl.innerHTML = opts;
    toEl.innerHTML = opts;
    if (periods.length) {
      fromEl.value = periods[0];
      toEl.value = periods[periods.length - 1];
    }
  }

  if (listFromEl && listToEl) {
    listFromEl.innerHTML = opts;
    listToEl.innerHTML = opts;
    if (periods.length) {
      listFromEl.value = periods[0];
      listToEl.value = periods[periods.length - 1];
    }
  }

  if (kalemEl) {
    const kList = state.kalemler || [];
    kalemEl.innerHTML =
      `<option value="all">Tüm Hesap Kalemleri</option>` +
      kList.map((k) => `<option value="${escapeRepHtml(k.id)}">${escapeRepHtml(k.name)}</option>`).join("");
  }

  updateRightListSubFilters();
}

export function openReportsView() {
  isReportsOpen = true;
  const reportsView = document.getElementById("reportsView");
  const budgetWorkspace = document.getElementById("budgetWorkspace");
  const btnOpen = document.getElementById("btnOpenReports");

  if (typeof onOpenFn === "function") onOpenFn();
  populateReportSelectors();

  if (budgetWorkspace) budgetWorkspace.style.display = "none";
  if (reportsView) reportsView.classList.add("open");
  if (btnOpen) btnOpen.classList.add("active");

  renderRightPanelCustomList();
}

export function closeReportsView() {
  if (!isReportsOpen) return;
  isReportsOpen = false;
  const reportsView = document.getElementById("reportsView");
  const budgetWorkspace = document.getElementById("budgetWorkspace");
  const btnOpen = document.getElementById("btnOpenReports");
  const canvasEl = document.getElementById("reportOutputCanvas");

  if (canvasEl) canvasEl.innerHTML = "";
  if (reportsView) reportsView.classList.remove("open");
  if (budgetWorkspace) budgetWorkspace.style.display = "block";
  if (btnOpen) btnOpen.classList.remove("active");

  if (typeof onCloseFn === "function") onCloseFn();
}

export function initReportsModule(options = {}) {
  if (typeof options.getReportData === "function") dataProviderFn = options.getReportData;
  if (typeof options.onReportsOpen === "function") onOpenFn = options.onReportsOpen;
  if (typeof options.onReportsClose === "function") onCloseFn = options.onReportsClose;

  const btnOpen = document.getElementById("btnOpenReports");
  const btnBack = document.getElementById("btnBackToBudget");
  const btnList = document.getElementById("btnGenerateList");
  const btnGen = document.getElementById("btnGenerateReport");
  const btnClear = document.getElementById("btnClearReport");
  const listSectionEl = document.getElementById("listSectionSelect");

  if (listSectionEl) {
    listSectionEl.addEventListener("change", updateRightListSubFilters);
  }

  if (btnOpen) {
    btnOpen.addEventListener("click", () => {
      if (isReportsOpen) closeReportsView();
      else openReportsView();
    });
  }

  if (btnBack) {
    btnBack.addEventListener("click", closeReportsView);
  }

  if (btnList) {
    btnList.addEventListener("click", () => renderRightPanelCustomList());
  }

  if (btnGen) {
    btnGen.addEventListener("click", () => renderReportContent("report"));
  }

  if (btnClear) {
    btnClear.addEventListener("click", () => {
      const canvasEl = document.getElementById("reportOutputCanvas");
      if (canvasEl) {
        canvasEl.innerHTML = `<div class="report-empty-state">Ekran temizlendi. Yeni çıktı almak için "Listele" veya "Rapor Oluştur" butonuna tıklayın.</div>`;
      }
    });
  }
}