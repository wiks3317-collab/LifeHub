import {
  collection, doc, getDoc, getDocs, getDocFromCache, getDocsFromCache,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-init.js?v=20261224-perf3";

// 三個模組（app / tasks / life-modules）共用的查詢快取：
// 個人資料、家庭清單、家庭成員只查一次，避免每個模組各抓一遍。
// 讀取策略：先讀 Firestore 本機快取（IndexedDB，幾乎即時）讓畫面先出來，
// 同時背景向伺服器抓最新；若與快取不同，更新快取並發
// "lifehub:shared-refreshed" 事件（detail.kind）通知模組重渲染。
// getDoc/getDocs 預設走伺服器、不讀本機快取，所以必須用 FromCache 版本。
// 寫入後由呼叫端 invalidate 對應快取；登出時 clearSharedCache 全清。

let profileCache = null; // { uid, promise }
let familiesCache = null; // { uid, promise }
const membersCache = new Map(); // familyId -> promise

export function clearSharedCache() {
  profileCache = null;
  familiesCache = null;
  membersCache.clear();
}
export function invalidateFamilies() { familiesCache = null; }
export function invalidateMembers(familyId) {
  if (familyId) membersCache.delete(familyId);
  else membersCache.clear();
}
export function updateCachedProfileName(uid, displayName) {
  if (profileCache?.uid === uid) {
    profileCache = { uid, promise: Promise.resolve({ exists: true, displayName }) };
  }
  invalidateMembers();
}

const sameData = (a, b) => {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
};

// cacheFn 回傳快取值或 null（無快取）；serverFn 回傳伺服器最新值。
// setEntry(promise) 把（更新後的）promise 存回對應快取格。
function cacheFirst(kind, cacheFn, serverFn, setEntry) {
  const promise = (async () => {
    let cached = null;
    try { cached = await cacheFn(); } catch (e) { cached = null; }
    if (cached !== null && cached !== undefined) {
      serverFn().then((fresh) => {
        if (!sameData(cached, fresh)) {
          setEntry(Promise.resolve(fresh));
          window.dispatchEvent(new CustomEvent("lifehub:shared-refreshed", { detail: { kind } }));
        }
      }).catch(() => {});
      return cached;
    }
    return serverFn();
  })();
  setEntry(promise);
  promise.catch(() => {});
  return promise;
}

// 回傳 { exists, displayName }
export function loadSharedProfile(uid, { force = false } = {}) {
  if (!force && profileCache?.uid === uid) return profileCache.promise;
  const ref = doc(db, "users", uid);
  const shape = (snap) => ({
    exists: snap.exists(),
    displayName: snap.exists() && typeof snap.data().displayName === "string"
      ? snap.data().displayName : "",
  });
  if (force) {
    const promise = getDoc(ref).then(shape);
    profileCache = { uid, promise };
    promise.catch(() => { if (profileCache?.promise === promise) profileCache = null; });
    return promise;
  }
  return cacheFirst("profile",
    async () => { const s = await getDocFromCache(ref); return s.exists() ? shape(s) : null; },
    () => getDoc(ref).then(shape),
    (promise) => { profileCache = { uid, promise }; });
}

async function fetchFamilies(uid, fromCache) {
  const getDocsFn = fromCache ? getDocsFromCache : getDocs;
  const getDocFn = fromCache ? getDocFromCache : getDoc;
  const refs = await getDocsFn(collection(db, "users", uid, "familyRefs"));
  if (fromCache && refs.empty) return null;
  const families = await Promise.all(refs.docs.map(async (ref) => {
    let snap;
    try { snap = await getDocFn(doc(db, "families", ref.id)); }
    catch (e) { return null; }
    if (!snap.exists()) return null;
    return { id: ref.id, ...ref.data(), name: snap.data().name || ref.data().name || "家庭" };
  }));
  const list = families.filter(Boolean);
  return fromCache && !list.length ? null : list;
}

// 回傳 [{ id, name, ...familyRefData }]，只含家庭文件還存在的家庭。
export function loadSharedFamilies(uid, { force = false } = {}) {
  if (!force && familiesCache?.uid === uid) return familiesCache.promise;
  if (force) {
    const promise = fetchFamilies(uid, false);
    familiesCache = { uid, promise };
    promise.catch(() => { if (familiesCache?.promise === promise) familiesCache = null; });
    return promise;
  }
  return cacheFirst("families",
    () => fetchFamilies(uid, true),
    () => fetchFamilies(uid, false),
    (promise) => { familiesCache = { uid, promise }; });
}

// 回傳 [{ uid, displayName, email, role, ... }]
export function loadSharedMembers(familyId, { force = false } = {}) {
  if (!force && membersCache.has(familyId)) return membersCache.get(familyId);
  const col = collection(db, "families", familyId, "members");
  const shape = (snap) => snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  if (force) {
    const promise = getDocs(col).then(shape);
    membersCache.set(familyId, promise);
    promise.catch(() => { if (membersCache.get(familyId) === promise) membersCache.delete(familyId); });
    return promise;
  }
  return cacheFirst("members",
    async () => { const s = await getDocsFromCache(col); return s.empty ? null : shape(s); },
    () => getDocs(col).then(shape),
    (promise) => { membersCache.set(familyId, promise); });
}
