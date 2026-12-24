import { collection, doc, getDoc, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-init.js?v=20261224-perf1";

// 三個模組（app / tasks / life-modules）共用的查詢快取：
// 個人資料、家庭清單、家庭成員只查一次，避免每個模組各抓一遍。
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

// 回傳 { exists, displayName }
export function loadSharedProfile(uid, { force = false } = {}) {
  if (!force && profileCache?.uid === uid) return profileCache.promise;
  const promise = getDoc(doc(db, "users", uid)).then((snap) => ({
    exists: snap.exists(),
    displayName: snap.exists() && typeof snap.data().displayName === "string"
      ? snap.data().displayName : "",
  }));
  profileCache = { uid, promise };
  promise.catch(() => { if (profileCache?.promise === promise) profileCache = null; });
  return promise;
}

// 回傳 [{ id, name, ...familyRefData }]，只含家庭文件還存在的家庭。
export function loadSharedFamilies(uid, { force = false } = {}) {
  if (!force && familiesCache?.uid === uid) return familiesCache.promise;
  const promise = (async () => {
    const refs = await getDocs(collection(db, "users", uid, "familyRefs"));
    const families = await Promise.all(refs.docs.map(async (ref) => {
      const snap = await getDoc(doc(db, "families", ref.id));
      if (!snap.exists()) return null;
      return { id: ref.id, ...ref.data(), name: snap.data().name || ref.data().name || "家庭" };
    }));
    return families.filter(Boolean);
  })();
  familiesCache = { uid, promise };
  promise.catch(() => { if (familiesCache?.promise === promise) familiesCache = null; });
  return promise;
}

// 回傳 [{ uid, displayName, email, role, ... }]
export function loadSharedMembers(familyId, { force = false } = {}) {
  if (!force && membersCache.has(familyId)) return membersCache.get(familyId);
  const promise = getDocs(collection(db, "families", familyId, "members"))
    .then((snap) => snap.docs.map((d) => ({ uid: d.id, ...d.data() })));
  membersCache.set(familyId, promise);
  promise.catch(() => { if (membersCache.get(familyId) === promise) membersCache.delete(familyId); });
  return promise;
}
