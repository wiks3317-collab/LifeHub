// 日期區間工具：交易 date 是 "YYYY-MM-DDTHH:mm" 字串，字串比較即時間順序。
// 區間一律 [start, end)（含 start、不含 end），月份/年份查詢共用。

export function monthRange(month) {
  const [y, m] = String(month).split("-").map(Number);
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const end = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return { start, end };
}

export function yearRange(year) {
  const y = Number(year);
  return { start: `${y}-01-01`, end: `${y + 1}-01-01` };
}

// 日期輸入的結束日是「含當天」，轉成不含的隔天。
export function nextDay(date) {
  const [y, m, d] = String(date).split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

// 已載入區間是否完整涵蓋目標區間（end 為 null 代表無上界）。
export function rangeCovered(loadedRanges, start, end) {
  return loadedRanges.some((r) =>
    r.start <= start && (r.end === null || (end !== null && r.end >= end)));
}

// 合併新抓到的文件進既有清單（以 id 去重，新資料覆蓋舊的），依 date 新到舊排序。
export function mergeById(existing, incoming) {
  const byId = new Map(existing.map((item) => [item.id, item]));
  incoming.forEach((item) => byId.set(item.id, item));
  return [...byId.values()].sort((a, b) =>
    (b.date || "").localeCompare(a.date || "")
    || (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
}
