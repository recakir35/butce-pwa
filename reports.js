export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatMoney(val) {
  const num = Number(val) || 0;
  return (
    num.toLocaleString("tr-TR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }) + " TL"
  );
}

export function formatDateTr(isoDate) {
  if (!isoDate || typeof isoDate !== "string") return "";
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function getCurrentMonthValue() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function shiftMonth(ym, delta) {
  const [yStr, mStr] = ym.split("-");
  const date = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function monthDiff(startYm, endYm) {
  const [sy, sm] = startYm.split("-").map(Number);
  const [ey, em] = endYm.split("-").map(Number);
  return (ey - sy) * 12 + (em - sm);
}

export function getCardDisplayName(card) {
  if (!card) return "Kart";
  const bank = (card.bankName || "").trim();
  const name = (card.name || "").trim();
  if (bank && name && bank.toLowerCase() !== name.toLowerCase()) {
    return `${bank} - ${name}`;
  }
  return bank || name || "Kredi Kartı";
}

function isThisMonthPaidInOwnPeriod(item, periodEntriesMap) {
  const startYM = item.startPeriod || "";
  if (!startYM) return false;
  const flowEntries = (periodEntriesMap[startYM] || {})[item.flow] || {};
  const entry = flowEntries[item.id] || {};
  if (Array.isArray(item.subItems) && item.subItems.length > 0) {
    const subEntries = entry.subEntries || {};
    return item.subItems.every((s) => Boolean((subEntries[s.id] || {}).paid));
  }
  return Boolean(entry.paid);
}

export function isKalemActive(item, selectedPeriod, periodEntriesMap = {}) {
  if (item.mode === "fixed") return true;
  const startYM = item.startPeriod || getCurrentMonthValue();
  const selYM = selectedPeriod || getCurrentMonthValue();
  const diff = monthDiff(startYM, selYM);

  if (item.mode === "this_month") {
    if (diff < 0) return false;
    if (diff === 0) return true;
    // Seçili aya ait kalemler ödeme tamamlandıysa yeni dönemde görünmesin
    return !isThisMonthPaidInOwnPeriod(item, periodEntriesMap);
  }
  if (item.mode === "scheduled") {
    return diff === 0;
  }
  if (item.mode === "yearly") {
    if (diff < 0) return false;
    return startYM.split("-")[1] === selYM.split("-")[1];
  }
  if (item.mode === "installment") {
    const total = Number(item.installments) || 1;
    return diff >= 0 && diff < total;
  }
  return true;
}

export function computeCardPeriodItems(card, period) {
  if (!card || !Array.isArray(card.expenses)) return [];
  const list = [];
  for (const exp of card.expenses) {
    const startP = exp.startPeriod || (exp.date ? exp.date.slice(0, 7) : period);
    const totalInst = Math.max(1, Number(exp.installments) || 1);
    const diff = monthDiff(startP, period);
    if (diff >= 0 && diff < totalInst) {
      const baseAmount = Number(exp.amount) || 0;
      const monthlyAmount = Math.round((baseAmount / totalInst) * 100) / 100;
      list.push({
        id: exp.id,
        desc: exp.desc,
        date: exp.date || "",
        startPeriod: startP,
        baseAmount,
        installments: totalInst,
        currentInstallment: diff + 1,
        monthlyAmount
      });
    }
  }
  return list;
}

export function computeCardTotalForPeriod(card, period) {
  return computeCardPeriodItems(card, period).reduce((sum, x) => sum + x.monthlyAmount, 0);
}

export function computeLinkedCardAmount(kalemId, period, creditCards) {
  let total = 0;
  for (const card of creditCards) {
    if (card.targetKalemId === kalemId) {
      total += computeCardTotalForPeriod(card, period);
    }
  }
  return Math.round(total * 100) / 100;
}

export function getLinkedCardsForKalem(kalemId, creditCards) {
  return creditCards.filter((c) => c.targetKalemId === kalemId);
}

export function computePeriodFlowSummary({
  period,
  flow,
  kalemler,
  periodEntriesMap,
  creditCards
}) {
  const flowEntries = (periodEntriesMap[period] || {})[flow] || {};
  const activeItems = kalemler.filter(
    (k) => (k.flow === flow || k.flow === "both") && isKalemActive(k, period, periodEntriesMap)
  );

  let totalAmount = 0;
  let totalPaid = 0;
  let totalRemaining = 0;
  const byKalem = [];

  for (const item of activeItems) {
    const entry = flowEntries[item.id] || {};
    const linkedCards = flow === "expense" ? getLinkedCardsForKalem(item.id, creditCards) : [];
    const hasLinkedCard = linkedCards.length > 0;
    const linkedAmount = hasLinkedCard ? computeLinkedCardAmount(item.id, period, creditCards) : 0;

    if (Array.isArray(item.subItems) && item.subItems.length > 0) {
      const subEntries = entry.subEntries || {};
      let kAmount = 0;
      let kPaid = 0;
      const subRows = [];

      for (const sub of item.subItems) {
        const sEnt = subEntries[sub.id] || {};
        const amt =
          sEnt.amount !== undefined && sEnt.amount !== ""
            ? Number(sEnt.amount) || 0
            : Number(sub.defaultAmount) || 0;
        const paid = Boolean(sEnt.paid);
        kAmount += amt;
        if (paid) kPaid += amt;
        subRows.push({
          subId: sub.id,
          subName: sub.name,
          amount: amt,
          paid,
          dueDate: sEnt.dueDate || "",
          note: sEnt.note || ""
        });
      }

      if (hasLinkedCard && linkedAmount > 0) {
        kAmount += linkedAmount;
        if (entry.paid) kPaid += linkedAmount;
      }

      const kRem = Math.max(0, kAmount - kPaid);
      totalAmount += kAmount;
      totalPaid += kPaid;
      totalRemaining += kRem;

      byKalem.push({
        kalemId: item.id,
        kalemName: item.name,
        amount: kAmount,
        paid: kPaid,
        remaining: kRem,
        isPaid: kAmount > 0 && kRem <= 0,
        dueDate: entry.dueDate || "",
        note: entry.note || "",
        subRows
      });
    } else {
      const rawAmt = hasLinkedCard
        ? linkedAmount
        : entry.amount !== undefined && entry.amount !== ""
          ? Number(entry.amount) || 0
          : Number(item.defaultAmount) || 0;
      const paid = Boolean(entry.paid);
      const pAmt = paid ? rawAmt : 0;
      const rAmt = paid ? 0 : rawAmt;

      totalAmount += rawAmt;
      totalPaid += pAmt;
      totalRemaining += rAmt;

      byKalem.push({
        kalemId: item.id,
        kalemName: item.name,
        amount: rawAmt,
        paid: pAmt,
        remaining: rAmt,
        isPaid: paid,
        dueDate: entry.dueDate || "",
        note: entry.note || "",
        subRows: []
      });
    }
  }

  return {
    period,
    flow,
    totalAmount,
    totalPaid,
    totalRemaining,
    byKalem
  };
}

function getAllAvailablePeriods(periods, periodEntriesMap, creditCards, notesData, maasData) {
  const set = new Set(periods || []);
  for (const p of Object.keys(periodEntriesMap || {})) {
    if (p) set.add(p);
  }
  for (const card of creditCards || []) {
    for (const exp of card.expenses || []) {
      const sp = exp.startPeriod || (exp.date ? exp.date.slice(0, 7) : "");
      const inst = Math.max(1, Number(exp.installments) || 1);
      if (sp) {
        for (let i = 0; i < inst; i++) {
          set.add(shiftMonth(sp, i));
        }
      }
    }
  }
  for (const n of notesData || []) {
    if (n.period) set.add(n.period);
  }
  for (const m of maasData || []) {
    if (m.donem) set.add(m.donem);
  }
  if (set.size === 0) set.add(getCurrentMonthValue());
  return Array.from(set).sort();
}

export function initReportsModule({ getState }) {
  const btnOpenReports = document.getElementById("btnOpenReports");
  const btnBackToBudget = document.getElementById("btnBackToBudget");
  const btnGenerateReport = document.getElementById("btnGenerateReport");
  const btnGenerateList = document.getElementById("btnGenerateList");
  const btnClearReport = document.getElementById("btnClearReport");
  const reportsView = document.getElementById("reportsView");
  const budgetWorkspace = document.getElementById("budgetWorkspace");

  const reportTypeSelect = document.getElementById("reportTypeSelect");
  const reportPeriodFrom = document.getElementById("reportPeriodFrom");
  const reportPeriodTo = document.getElementById("reportPeriodTo");
  const reportFlowFilter = document.getElementById("reportFlowFilter");
  const reportKalemFilter = document.getElementById("reportKalemFilter");

  const listSectionSelect = document.getElementById("listSectionSelect");
  const listSubGroupSelect = document.getElementById("listSubGroupSelect");
  const listSubjectInput = document.getElementById("listSubjectInput");
  const listSubjectSuggestions = document.getElementById("listSubjectSuggestions");
  const listStatusFilter = document.getElementById("listStatusFilter");
  const listPeriodFrom = document.getElementById("listPeriodFrom");
  const listPeriodTo = document.getElementById("listPeriodTo");

  const reportOutputCanvas = document.getElementById("reportOutputCanvas");

  function populateSelectors() {
    const state = getState();
    const allPeriods = getAllAvailablePeriods(
      state.periods,
      state.periodEntriesMap,
      state.creditCards,
      state.notes,
      state.maasData
    );

    const periodSelects = [reportPeriodFrom, reportPeriodTo, listPeriodFrom, listPeriodTo];
    for (const sel of periodSelects) {
      if (!sel) continue;
      const prev = sel.value;
      sel.innerHTML = "";
      for (const p of allPeriods) {
        const opt = document.createElement("option");
        opt.value = p;
        opt.textContent = p;
        sel.appendChild(opt);
      }
      if (prev && allPeriods.includes(prev)) {
        sel.value = prev;
      }
    }

    if (reportPeriodFrom && !reportPeriodFrom.value) {
      reportPeriodFrom.value = allPeriods[0];
    }
    if (reportPeriodTo && !reportPeriodTo.value) {
      reportPeriodTo.value = allPeriods[allPeriods.length - 1];
    }
    if (listPeriodFrom && !listPeriodFrom.value) {
      listPeriodFrom.value = allPeriods[0];
    }
    if (listPeriodTo && !listPeriodTo.value) {
      listPeriodTo.value = allPeriods[allPeriods.length - 1];
    }

    if (reportKalemFilter) {
      const prevK = reportKalemFilter.value;
      reportKalemFilter.innerHTML = `<option value="all">Tüm Hesap Kalemleri</option>`;
      for (const k of state.kalemler || []) {
        const opt = document.createElement("option");
        opt.value = k.id;
        opt.textContent = k.name;
        reportKalemFilter.appendChild(opt);
      }
      if (prevK && Array.from(reportKalemFilter.options).some((o) => o.value === prevK)) {
        reportKalemFilter.value = prevK;
      }
    }

    refreshListSubGroupsAndSubjects();
  }

  function refreshListSubGroupsAndSubjects() {
    const state = getState();
    const section = listSectionSelect ? listSectionSelect.value : "credit_cards";

    if (listSubGroupSelect) {
      listSubGroupSelect.innerHTML = `<option value="all">Tümü</option>`;
      if (section === "credit_cards") {
        for (const c of state.creditCards || []) {
          const opt = document.createElement("option");
          opt.value = c.id;
          opt.textContent = getCardDisplayName(c);
          listSubGroupSelect.appendChild(opt);
        }
      } else if (section === "account_items") {
        for (const k of state.kalemler || []) {
          const opt = document.createElement("option");
          opt.value = k.id;
          opt.textContent = k.name;
          listSubGroupSelect.appendChild(opt);
        }
      } else if (section === "notes") {
        const groups = new Set(["Genel"]);
        for (const n of state.notes || []) {
          if (n.group) groups.add(n.group);
        }
        for (const g of groups) {
          const opt = document.createElement("option");
          opt.value = g;
          opt.textContent = g;
          listSubGroupSelect.appendChild(opt);
        }
      } else if (section === "salary") {
        const opts = [
          { val: "all", text: "Tüm Maaş & Yatırım & Borç" },
          { val: "maas", text: "Maaş Kayıtları" },
          { val: "yatirim", text: "Yatırım Hareketleri" },
          { val: "borc", text: "Borçlar Listesi" }
        ];
        listSubGroupSelect.innerHTML = "";
        for (const o of opts) {
          const opt = document.createElement("option");
          opt.value = o.val;
          opt.textContent = o.text;
          listSubGroupSelect.appendChild(opt);
        }
      }
    }

    if (listSubjectSuggestions) {
      listSubjectSuggestions.innerHTML = "";
      const suggestions = new Set();
      if (section === "credit_cards") {
        for (const c of state.creditCards || []) {
          for (const exp of c.expenses || []) {
            if (exp.desc) suggestions.add(exp.desc);
          }
        }
      } else if (section === "account_items") {
        for (const k of state.kalemler || []) {
          if (k.name) suggestions.add(k.name);
        }
        for (const p of Object.keys(state.periodEntriesMap || {})) {
          const pObj = state.periodEntriesMap[p] || {};
          for (const fl of ["expense", "income"]) {
            const flObj = pObj[fl] || {};
            for (const ent of Object.values(flObj)) {
              if (ent && ent.note) suggestions.add(ent.note);
            }
          }
        }
      } else if (section === "notes") {
        for (const n of state.notes || []) {
          if (n.text) suggestions.add(n.text);
        }
        for (const info of state.infoNotes || []) {
          if (info.topic) suggestions.add(info.topic);
        }
      }
      for (const s of suggestions) {
        const opt = document.createElement("option");
        opt.value = s;
        listSubjectSuggestions.appendChild(opt);
      }
    }
  }

  function getPeriodRange(fromYm, toYm) {
    const start = fromYm <= toYm ? fromYm : toYm;
    const end = fromYm <= toYm ? toYm : fromYm;
    const list = [];
    let cur = start;
    let guard = 0;
    while (cur <= end && guard < 120) {
      list.push(cur);
      cur = shiftMonth(cur, 1);
      guard++;
    }
    return list;
  }

  function renderLeftPanelReport() {
    if (!reportOutputCanvas) return;
    const state = getState();
    const type = reportTypeSelect ? reportTypeSelect.value : "month_compare";
    const fromP = reportPeriodFrom ? reportPeriodFrom.value : getCurrentMonthValue();
    const toP = reportPeriodTo ? reportPeriodTo.value : fromP;
    const flowFilter = reportFlowFilter ? reportFlowFilter.value : "all";
    const kalemFilter = reportKalemFilter ? reportKalemFilter.value : "all";

    const range = getPeriodRange(fromP, toP);
    const filteredKalemler =
      kalemFilter === "all"
        ? state.kalemler || []
        : (state.kalemler || []).filter((k) => k.id === kalemFilter);

    if (type === "month_compare") {
      let rowsHtml = "";
      let grandIncome = 0;
      let grandExpense = 0;

      for (const p of range) {
        const inc = computePeriodFlowSummary({
          period: p,
          flow: "income",
          kalemler: filteredKalemler,
          periodEntriesMap: state.periodEntriesMap,
          creditCards: state.creditCards
        });
        const exp = computePeriodFlowSummary({
          period: p,
          flow: "expense",
          kalemler: filteredKalemler,
          periodEntriesMap: state.periodEntriesMap,
          creditCards: state.creditCards
        });
        const net = inc.totalAmount - exp.totalAmount;
        grandIncome += inc.totalAmount;
        grandExpense += exp.totalAmount;

        rowsHtml += `
          <tr>
            <td><strong>${escapeHtml(p)}</strong></td>
            <td class="num-cell">${formatMoney(inc.totalAmount)}</td>
            <td class="num-cell">${formatMoney(exp.totalAmount)}</td>
            <td class="num-cell">${formatMoney(exp.totalPaid)}</td>
            <td class="num-cell">${formatMoney(exp.totalRemaining)}</td>
            <td class="num-cell" style="font-weight:700; color:${net >= 0 ? "#166534" : "#b91c1c"};">${formatMoney(net)}</td>
          </tr>
        `;
      }

      const grandNet = grandIncome - grandExpense;
      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Ay - Ay Karşılaştırma Raporu (${escapeHtml(range[0])} — ${escapeHtml(range[range.length - 1])})</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Dönem</th>
                  <th class="num-cell">Toplam Gelir</th>
                  <th class="num-cell">Toplam Gider</th>
                  <th class="num-cell">Ödenen Gider</th>
                  <th class="num-cell">Kalan Gider</th>
                  <th class="num-cell">Net Fark (Gelir - Gider)</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
              <tfoot>
                <tr style="font-weight:700; background:#f1f5f9;">
                  <td>GENEL TOPLAM</td>
                  <td class="num-cell">${formatMoney(grandIncome)}</td>
                  <td class="num-cell">${formatMoney(grandExpense)}</td>
                  <td class="num-cell">—</td>
                  <td class="num-cell">—</td>
                  <td class="num-cell">${formatMoney(grandNet)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (type === "year_compare") {
      const byYear = {};
      for (const p of range) {
        const y = p.slice(0, 4);
        if (!byYear[y]) byYear[y] = { income: 0, expense: 0, paid: 0, remaining: 0 };
        const inc = computePeriodFlowSummary({
          period: p,
          flow: "income",
          kalemler: filteredKalemler,
          periodEntriesMap: state.periodEntriesMap,
          creditCards: state.creditCards
        });
        const exp = computePeriodFlowSummary({
          period: p,
          flow: "expense",
          kalemler: filteredKalemler,
          periodEntriesMap: state.periodEntriesMap,
          creditCards: state.creditCards
        });
        byYear[y].income += inc.totalAmount;
        byYear[y].expense += exp.totalAmount;
        byYear[y].paid += exp.totalPaid;
        byYear[y].remaining += exp.totalRemaining;
      }

      const years = Object.keys(byYear).sort();
      const rowsHtml = years
        .map((y) => {
          const d = byYear[y];
          const net = d.income - d.expense;
          return `
            <tr>
              <td><strong>${escapeHtml(y)}</strong></td>
              <td class="num-cell">${formatMoney(d.income)}</td>
              <td class="num-cell">${formatMoney(d.expense)}</td>
              <td class="num-cell">${formatMoney(d.paid)}</td>
              <td class="num-cell">${formatMoney(d.remaining)}</td>
              <td class="num-cell" style="font-weight:700; color:${net >= 0 ? "#166534" : "#b91c1c"};">${formatMoney(net)}</td>
            </tr>
          `;
        })
        .join("");

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Yıl - Yıl Karşılaştırma Raporu</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Yıl</th>
                  <th class="num-cell">Toplam Gelir</th>
                  <th class="num-cell">Toplam Gider</th>
                  <th class="num-cell">Ödenen Gider</th>
                  <th class="num-cell">Kalan Gider</th>
                  <th class="num-cell">Net Fark</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (type === "category_breakdown") {
      const agg = {};
      const flowsToCheck = flowFilter === "all" ? ["expense", "income"] : [flowFilter];

      for (const p of range) {
        for (const fl of flowsToCheck) {
          const sum = computePeriodFlowSummary({
            period: p,
            flow: fl,
            kalemler: filteredKalemler,
            periodEntriesMap: state.periodEntriesMap,
            creditCards: state.creditCards
          });
          for (const item of sum.byKalem) {
            const key = `${fl}_${item.kalemId}`;
            if (!agg[key]) {
              agg[key] = {
                flow: fl,
                name: item.kalemName,
                amount: 0,
                paid: 0,
                remaining: 0
              };
            }
            agg[key].amount += item.amount;
            agg[key].paid += item.paid;
            agg[key].remaining += item.remaining;
          }
        }
      }

      const list = Object.values(agg).sort((a, b) => b.amount - a.amount);
      const rowsHtml = list
        .map(
          (row) => `
          <tr>
            <td>${row.flow === "income" ? "Gelir" : "Gider"}</td>
            <td><strong>${escapeHtml(row.name)}</strong></td>
            <td class="num-cell">${formatMoney(row.amount)}</td>
            <td class="num-cell">${formatMoney(row.paid)}</td>
            <td class="num-cell">${formatMoney(row.remaining)}</td>
          </tr>
        `
        )
        .join("");

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Hesap Kalemi Bazlı Toplam Dağılım (${escapeHtml(range[0])} — ${escapeHtml(range[range.length - 1])})</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Tür</th>
                  <th>Hesap Kalemi</th>
                  <th class="num-cell">Toplam Tutar</th>
                  <th class="num-cell">Ödenen</th>
                  <th class="num-cell">Kalan</th>
                </tr>
              </thead>
              <tbody>${rowsHtml || `<tr class="empty-row"><td colspan="5">Kayıt bulunamadı.</td></tr>`}</tbody>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (type === "payment_status") {
      let rowsHtml = "";
      let sumTotal = 0;
      let sumPaid = 0;
      let sumRem = 0;

      for (const p of range) {
        const exp = computePeriodFlowSummary({
          period: p,
          flow: "expense",
          kalemler: filteredKalemler,
          periodEntriesMap: state.periodEntriesMap,
          creditCards: state.creditCards
        });
        sumTotal += exp.totalAmount;
        sumPaid += exp.totalPaid;
        sumRem += exp.totalRemaining;
        const rate = exp.totalAmount > 0 ? Math.round((exp.totalPaid / exp.totalAmount) * 100) : 100;

        rowsHtml += `
          <tr>
            <td><strong>${escapeHtml(p)}</strong></td>
            <td class="num-cell">${formatMoney(exp.totalAmount)}</td>
            <td class="num-cell">${formatMoney(exp.totalPaid)}</td>
            <td class="num-cell">${formatMoney(exp.totalRemaining)}</td>
            <td class="num-cell">%${rate}</td>
          </tr>
        `;
      }

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Ödeme Durumu Raporu (Ödenen vs Kalan)</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Dönem</th>
                  <th class="num-cell">Toplam Gider</th>
                  <th class="num-cell">Ödenen</th>
                  <th class="num-cell">Kalan</th>
                  <th class="num-cell">Tamamlanma</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
              <tfoot>
                <tr style="font-weight:700; background:#f1f5f9;">
                  <td>TOPLAM</td>
                  <td class="num-cell">${formatMoney(sumTotal)}</td>
                  <td class="num-cell">${formatMoney(sumPaid)}</td>
                  <td class="num-cell">${formatMoney(sumRem)}</td>
                  <td class="num-cell">${sumTotal > 0 ? "%" + Math.round((sumPaid / sumTotal) * 100) : "%100"}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (type === "cc_installments") {
      const cards = state.creditCards || [];
      let headerCols = `<th>Kart</th>`;
      for (const p of range) {
        headerCols += `<th class="num-cell">${escapeHtml(p)}</th>`;
      }
      headerCols += `<th class="num-cell">Dönemler Toplamı</th>`;

      const colTotals = range.map(() => 0);
      let grandCcTotal = 0;

      const bodyRows = cards
        .map((c) => {
          let rowSum = 0;
          const cells = range
            .map((p, idx) => {
              const amt = computeCardTotalForPeriod(c, p);
              rowSum += amt;
              colTotals[idx] += amt;
              return `<td class="num-cell">${formatMoney(amt)}</td>`;
            })
            .join("");
          grandCcTotal += rowSum;
          return `
            <tr>
              <td><strong>${escapeHtml(getCardDisplayName(c))}</strong></td>
              ${cells}
              <td class="num-cell" style="font-weight:700;">${formatMoney(rowSum)}</td>
            </tr>
          `;
        })
        .join("");

      const footCells = colTotals.map((t) => `<td class="num-cell">${formatMoney(t)}</td>`).join("");

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Kredi Kartı & Taksit Projeksiyon Raporu</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead><tr>${headerCols}</tr></thead>
              <tbody>${bodyRows || `<tr class="empty-row"><td colspan="${range.length + 2}">Kayıtlı kart yok.</td></tr>`}</tbody>
              <tfoot>
                <tr style="font-weight:700; background:#f1f5f9;">
                  <td>TOPLAM</td>
                  ${footCells}
                  <td class="num-cell">${formatMoney(grandCcTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
    }
  }

  function renderRightPanelCustomList() {
    if (!reportOutputCanvas) return;
    const state = getState();
    const section = listSectionSelect ? listSectionSelect.value : "credit_cards";
    const subGroup = listSubGroupSelect ? listSubGroupSelect.value : "all";
    const subjectQuery = (listSubjectInput ? listSubjectInput.value : "").trim().toLowerCase();
    const statusFilter = listStatusFilter ? listStatusFilter.value : "all";
    const fromP = listPeriodFrom ? listPeriodFrom.value : getCurrentMonthValue();
    const toP = listPeriodTo ? listPeriodTo.value : fromP;
    const range = getPeriodRange(fromP, toP);

    if (section === "credit_cards") {
      const cards = (state.creditCards || []).filter((c) => subGroup === "all" || c.id === subGroup);
      const rows = [];
      let total = 0;

      for (const p of range) {
        for (const card of cards) {
          const items = computeCardPeriodItems(card, p);
          for (const it of items) {
            if (subjectQuery && !it.desc.toLowerCase().includes(subjectQuery)) continue;
            if (statusFilter === "installment" && it.installments <= 1) continue;
            total += it.monthlyAmount;
            rows.push(`
              <tr>
                <td>${escapeHtml(p)}</td>
                <td><strong>${escapeHtml(getCardDisplayName(card))}</strong></td>
                <td>${escapeHtml(it.desc)}</td>
                <td>${it.date ? formatDateTr(it.date) : "—"}</td>
                <td>${it.currentInstallment} / ${it.installments}</td>
                <td class="num-cell">${formatMoney(it.baseAmount)}</td>
                <td class="num-cell"><strong>${formatMoney(it.monthlyAmount)}</strong></td>
              </tr>
            `);
          }
        }
      }

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Kredi Kartları Detay Listesi (${rows.length} kayıt)</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Dönem</th>
                  <th>Kart</th>
                  <th>Harcama Açıklaması</th>
                  <th>Harcama Tarihi</th>
                  <th>Taksit</th>
                  <th class="num-cell">Ana Tutar</th>
                  <th class="num-cell">Dönem Taksiti</th>
                </tr>
              </thead>
              <tbody>${rows.join("") || `<tr class="empty-row"><td colspan="7">Eşleşen kayıt bulunamadı.</td></tr>`}</tbody>
              <tfoot>
                <tr style="font-weight:700; background:#f1f5f9;">
                  <td colspan="6">TOPLAM</td>
                  <td class="num-cell">${formatMoney(total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (section === "account_items") {
      const flows =
        statusFilter === "expense"
          ? ["expense"]
          : statusFilter === "income"
            ? ["income"]
            : ["expense", "income"];
      const rows = [];
      let total = 0;
      let totalPaid = 0;
      let totalRemaining = 0;

      for (const p of range) {
        for (const fl of flows) {
          const summary = computePeriodFlowSummary({
            period: p,
            flow: fl,
            kalemler: state.kalemler || [],
            periodEntriesMap: state.periodEntriesMap,
            creditCards: state.creditCards
          });
          const kalemItems = summary.byKalem || [];

          for (const it of kalemItems) {
            if (subGroup !== "all" && it.kalemId !== subGroup) continue;

            const isPaid = Boolean(it.isPaid);
            if (statusFilter === "paid_or_done" && !isPaid) continue;
            if (statusFilter === "unpaid_or_pending" && isPaid) continue;

            const hasSubRows = Array.isArray(it.subRows) && it.subRows.length > 0;
            const subNotesText = hasSubRows
              ? it.subRows
                  .map((s) => `${s.subName}${s.note ? ": " + s.note : ""}`)
                  .join(" | ")
              : "";
            const combinedNote = [it.note, subNotesText].filter(Boolean).join(" — ");

            if (subjectQuery) {
              const nameMatch = (it.kalemName || "").toLowerCase().includes(subjectQuery);
              const noteMatch = combinedNote.toLowerCase().includes(subjectQuery);
              if (!nameMatch && !noteMatch) continue;
            }

            total += it.amount;
            totalPaid += it.paid;
            totalRemaining += it.remaining;

            rows.push(`
              <tr class="${isPaid ? "row-paid" : ""}">
                <td>${escapeHtml(p)}</td>
                <td>${fl === "income" ? "Gelir" : "Gider"}</td>
                <td><strong>${escapeHtml(it.kalemName)}</strong></td>
                <td>${combinedNote ? escapeHtml(combinedNote) : "—"}</td>
                <td>${it.dueDate ? formatDateTr(it.dueDate) : "—"}</td>
                <td class="num-cell"><strong>${formatMoney(it.amount)}</strong></td>
                <td>${fl === "income" ? "Gelir" : isPaid ? "Ödendi" : "Bekliyor"}</td>
              </tr>
            `);
          }
        }
      }

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Hesap Kalemleri Detay Listesi (${rows.length} kayıt)</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Dönem</th>
                  <th>Tür</th>
                  <th>Hesap Kalemi</th>
                  <th>Açıklama</th>
                  <th>Son Ödeme Tarihi</th>
                  <th class="num-cell">Tutar</th>
                  <th>Durum</th>
                </tr>
              </thead>
              <tbody>${rows.join("") || `<tr class="empty-row"><td colspan="7">Eşleşen kayıt bulunamadı.</td></tr>`}</tbody>
              <tfoot>
                <tr style="font-weight:700; background:#f1f5f9;">
                  <td colspan="5">TOPLAM (Ödenen: ${formatMoney(totalPaid)} | Kalan: ${formatMoney(totalRemaining)})</td>
                  <td class="num-cell">${formatMoney(total)}</td>
                  <td>—</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (section === "notes") {
      const notes = state.notes || [];
      const rows = [];
      for (const n of notes) {
        if (subGroup !== "all" && (n.group || "Genel") !== subGroup) continue;
        if (subjectQuery && !(n.text || "").toLowerCase().includes(subjectQuery)) continue;
        if (statusFilter === "paid_or_done" && !n.done) continue;
        if (statusFilter === "unpaid_or_pending" && n.done) continue;
        if (n.period && (n.period < fromP || n.period > toP)) continue;

        rows.push(`
          <tr class="${n.done ? "row-paid" : ""}">
            <td>${escapeHtml(n.period || "Genel")}</td>
            <td>${escapeHtml(n.group || "Genel")}</td>
            <td>${escapeHtml(n.text)}</td>
            <td>${n.dueDate ? formatDateTr(n.dueDate) : "—"}</td>
            <td>${n.done ? "Yapıldı" : "Bekliyor"}</td>
          </tr>
        `);
      }

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Notlar Detay Listesi (${rows.length} kayıt)</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Dönem</th>
                  <th>Grup</th>
                  <th>Not Metni</th>
                  <th>Son Tarih</th>
                  <th>Durum</th>
                </tr>
              </thead>
              <tbody>${rows.join("") || `<tr class="empty-row"><td colspan="5">Eşleşen not bulunamadı.</td></tr>`}</tbody>
            </table>
          </div>
        </div>
      `;
      return;
    }

    if (section === "salary") {
      const maasList = (state.maasData || []).filter((m) => {
        if (m.donem && (m.donem < fromP || m.donem > toP)) return false;
        if (subjectQuery && !(m.donem || "").toLowerCase().includes(subjectQuery)) return false;
        return true;
      });

      const rows = maasList
        .map(
          (m) => `
          <tr>
            <td><strong>${escapeHtml(m.donem || "")}</strong></td>
            <td class="num-cell">${formatMoney(m.sgk)}</td>
            <td class="num-cell">${formatMoney(m.ceza)}</td>
            <td class="num-cell">${formatMoney(m.yatan)}</td>
            <td class="num-cell">${formatMoney(m.ek)}</td>
            <td class="num-cell">${formatMoney(m.elden)}</td>
            <td class="num-cell"><strong>${formatMoney(m.hakedis)}</strong></td>
            <td class="num-cell"><strong>${formatMoney(m.maas)}</strong></td>
          </tr>
        `
        )
        .join("");

      reportOutputCanvas.innerHTML = `
        <div class="report-card">
          <div class="report-card-title">Maaş Listesi (${maasList.length} kayıt)</div>
          <div class="sheet-frame" style="min-height:auto;">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>Dönem</th>
                  <th class="num-cell">SGK</th>
                  <th class="num-cell">Ceza</th>
                  <th class="num-cell">Yatan</th>
                  <th class="num-cell">Ek</th>
                  <th class="num-cell">Elden</th>
                  <th class="num-cell">Hakediş</th>
                  <th class="num-cell">Maaş</th>
                </tr>
              </thead>
              <tbody>${rows || `<tr class="empty-row"><td colspan="8">Eşleşen maaş kaydı bulunamadı.</td></tr>`}</tbody>
            </table>
          </div>
        </div>
      `;
    }
  }

  if (btnOpenReports) {
    btnOpenReports.addEventListener("click", () => {
      populateSelectors();
      if (budgetWorkspace) budgetWorkspace.style.display = "none";
      if (reportsView) reportsView.classList.add("open");
    });
  }

  if (btnBackToBudget) {
    btnBackToBudget.addEventListener("click", () => {
      if (reportsView) reportsView.classList.remove("open");
      if (budgetWorkspace) budgetWorkspace.style.display = "";
    });
  }

  if (listSectionSelect) {
    listSectionSelect.addEventListener("change", refreshListSubGroupsAndSubjects);
  }

  if (btnGenerateReport) {
    btnGenerateReport.addEventListener("click", renderLeftPanelReport);
  }

  if (btnGenerateList) {
    btnGenerateList.addEventListener("click", renderRightPanelCustomList);
  }

  if (btnClearReport) {
    btnClearReport.addEventListener("click", () => {
      if (reportOutputCanvas) reportOutputCanvas.innerHTML = "";
    });
  }
}
