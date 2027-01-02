// 記帳 ↔ 資產帳戶連動（共用邏輯，app.js 記帳與 life-modules.js 資產共用）
// 帳戶 = 資產分類「銀行存款」/「現金」（現金即錢包）；信用卡未繳 = 負債連動。
// 餘額 = 起始餘額 + 起始日（含）之後連動記帳重算，改/刪記帳自動修正，不累積誤差。
export const ACCOUNT_CATEGORIES = ["銀行存款", "現金"];
export const isAccountAsset = a => a && a.kind === "asset" && ACCOUNT_CATEGORIES.includes(a.category);
export const isCashAccount = a => isAccountAsset(a) && a.category === "現金";
export const isCardLiability = a => a && a.kind === "liability" && a.category === "信用卡未繳";
export const isLinkedAsset = a => isAccountAsset(a) || isCardLiability(a);
export const paymentLabel = m => m === "card" ? "信用卡" : m === "transfer" ? "轉帳" : m === "voucher" ? "禮券" : "現金";
export const txTypeLabel = t => t === "income" ? "收入" : t === "cardPayment" ? "繳卡費" : t === "transfer" ? "帳戶轉移" : "支出";

// 單筆記帳對某資產的餘額影響（正=增加資產/負債金額，負=減少）
export function txEffectOnAsset(tx, asset) {
  if (!tx || !asset || !asset.openingDate) return 0;
  const date = String(tx.date || "").slice(0, 10);
  if (!date || date < asset.openingDate) return 0;
  const amt = Number(tx.amount) || 0;
  if (!amt) return 0;
  const id = asset.id;
  if (isCardLiability(asset)) {
    if (tx.type === "expense" && tx.paymentMethod === "card" && tx.accountId === id) return amt;
    if (tx.type === "cardPayment" && tx.cardAccountId === id) return -amt;
    if (tx.type === "transfer" && tx.toAccountId === id) return -amt;
    if (tx.type === "transfer" && tx.fromAccountId === id) return amt;
    return 0;
  }
  if (!isAccountAsset(asset)) return 0;
  if (tx.type === "income" && tx.accountId === id && tx.paymentMethod !== "card") return amt;
  if (tx.type === "expense" && tx.accountId === id && tx.paymentMethod !== "card") return -amt;
  if (tx.type === "cardPayment" && tx.accountId === id) return -amt;
  if (tx.type === "transfer" && tx.fromAccountId === id) return -amt;
  if (tx.type === "transfer" && tx.toAccountId === id) return amt;
  return 0;
}

// 回傳 Map<assetId,{balance,monthIn,monthOut,linked}>
export function computeBalances(assets, transactions, month) {
  const out = new Map();
  const now = new Date();
  const curMonth = month || (now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0"));
  for (const a of assets || []) {
    if (!isLinkedAsset(a)) continue;
    const opening = Number(a.openingBalance ?? a.amount) || 0;
    let balance = opening, monthIn = 0, monthOut = 0;
    if (a.openingDate) {
      for (const tx of transactions || []) {
        const eff = txEffectOnAsset(tx, a);
        if (!eff) continue;
        balance += eff;
        if (String(tx.date || "").slice(0, 7) === curMonth) {
          if (eff > 0) monthIn += eff; else monthOut += -eff;
        }
      }
    }
    out.set(a.id, { balance, monthIn, monthOut, linked: !!a.openingDate, opening });
  }
  return out;
}

// 資產目前價值：連動帳戶/信用卡用重算餘額，其餘用 amount（股票市值已寫入 amount）
export function assetValue(a, balances) {
  if (isLinkedAsset(a) && balances && balances.has(a.id)) return balances.get(a.id).balance;
  return Number(a.amount) || 0;
}
export function assetTotals(assets, balances) {
  let asset = 0, liability = 0;
  for (const a of assets || []) {
    const v = assetValue(a, balances);
    if (a.kind === "liability") liability += v; else asset += v;
  }
  return { asset, liability, net: asset - liability };
}
