// 銀行貸款本息攤還（純函式，life-modules 與測試共用）
// 月付金 = P * r(1+r)^n / ((1+r)^n - 1)，r = 年利率/12；利率 0 時平均分攤。
export const isLoanAsset = a => a && a.kind === "liability" && a.category === "貸款";
export const hasLoanTerms = a => isLoanAsset(a) && Number(a.loanPrincipal) > 0 && Number(a.loanTermMonths) > 0;

export function monthlyPayment(principal, annualRatePct, termMonths) {
  const P = Number(principal) || 0, n = Math.round(Number(termMonths) || 0);
  if (P <= 0 || n <= 0) return 0;
  const r = (Number(annualRatePct) || 0) / 100 / 12;
  if (r <= 0) return Math.ceil(P / n);
  return Math.round(P * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1));
}

// 下一期拆分：利息 = 剩餘本金 * 月利率（四捨五入），本金 = 月付 - 利息；
// 最後一期（本金 >= 剩餘）以剩餘本金結清，月付 = 本金 + 利息。
export function nextSplit(balance, annualRatePct, payment) {
  const bal = Math.max(0, Math.round(Number(balance) || 0));
  if (bal <= 0) return { payment: 0, principalPart: 0, interestPart: 0, balanceAfter: 0 };
  const r = (Number(annualRatePct) || 0) / 100 / 12;
  const interestPart = Math.round(bal * r);
  let principalPart = Math.round(Number(payment) || 0) - interestPart;
  if (principalPart <= 0) principalPart = Math.min(bal, 1); // 月付不足利息時至少還 1 元本金避免無限期
  if (principalPart >= bal) principalPart = bal;
  return { payment: principalPart + interestPart, principalPart, interestPart, balanceAfter: bal - principalPart };
}

// 以目前月付估剩餘期數（提前還款後月付不變、期數縮短）
export function remainingPeriods(balance, annualRatePct, payment) {
  let bal = Math.max(0, Math.round(Number(balance) || 0));
  if (bal <= 0) return 0;
  let n = 0, guard = 0;
  while (bal > 0 && guard++ < 1200) { bal = nextSplit(bal, annualRatePct, payment).balanceAfter; n++; }
  return n;
}

// 全程總利息估算（目前餘額、利率、月付不變）
export function totalInterestEstimate(balance, annualRatePct, payment) {
  let bal = Math.max(0, Math.round(Number(balance) || 0)), total = 0, guard = 0;
  while (bal > 0 && guard++ < 1200) { const s = nextSplit(bal, annualRatePct, payment); total += s.interestPart; bal = s.balanceAfter; }
  return total;
}

export function addMonthsClamped(dateStr, months, payDay) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  const day = Math.min(31, Math.max(1, Math.round(Number(payDay) || d || 1)));
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12), nm = total % 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return ny + "-" + String(nm).padStart(2, "0") + "-" + String(Math.min(day, last)).padStart(2, "0");
}

// 第一個還款日：開始日期次月（或同月若還款日在開始日之後）的還款日
export function firstDueDate(startDate, payDay) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || "")) return "";
  const candidate = addMonthsClamped(startDate, 0, payDay);
  return candidate > startDate ? candidate : addMonthsClamped(startDate, 1, payDay);
}

// 貸款目前狀態：剩餘本金 = 校正餘額 - 校正日後還款本金（loanPayment/transfer 且 loanId 相符）
// 校正日當天產生的還款不扣（校正值視為當天還款後餘額），避免重複扣除。
export function loanState(loan, transactions) {
  const principal = Number(loan.loanPrincipal) || 0;
  const calibration = Number(loan.loanBalance ?? loan.amount) || 0;
  const calibDate = loan.loanBalanceDate || loan.loanStartDate || "";
  let principalPaidAfter = 0, interestPaidAfter = 0, periodsAfter = 0;
  for (const tx of transactions || []) {
    if (!tx || tx.loanId !== loan.id) continue;
    const date = String(tx.date || "").slice(0, 10);
    if (calibDate && date <= calibDate) continue;
    if (Number(tx.principalPart) > 0) { principalPaidAfter += Number(tx.principalPart); if (tx.type === "loanPayment" || tx.loanKind === "scheduled") periodsAfter++; }
    if (Number(tx.interestPart) > 0) interestPaidAfter += Number(tx.interestPart);
  }
  const balance = Math.max(0, Math.round(calibration - principalPaidAfter));
  const payment = Number(loan.loanMonthlyPayment) || monthlyPayment(principal, loan.loanRate, loan.loanTermMonths);
  const periodsLeft = remainingPeriods(balance, loan.loanRate, payment);
  const paidPeriods = (Number(loan.loanPaidPeriods) || 0) + periodsAfter;
  const nextDue = balance > 0 ? (loan.loanNextDueDate || "") : "";
  const split = balance > 0 ? nextSplit(balance, loan.loanRate, payment) : { payment: 0, principalPart: 0, interestPart: 0 };
  return {
    balance, payment, periodsLeft, paidPeriods,
    interestPaid: (Number(loan.loanInterestPaidBase) || 0) + interestPaidAfter,
    interestLeft: totalInterestEstimate(balance, loan.loanRate, payment),
    nextDue, nextSplit: split,
    payoffDate: balance > 0 && nextDue ? addMonthsClamped(nextDue, Math.max(0, periodsLeft - 1), loan.loanPayDay) : "",
    progressPct: principal > 0 ? Math.min(100, Math.max(0, (principal - balance) / principal * 100)) : 0,
  };
}
