import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, initializeFirestore,
  persistentLocalCache, persistentMultipleTabManager,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-check.js";
import { firebaseConfig, appCheckSiteKey } from "../../config/firebase-config.js?v=20270102l";

// 唯一 Firebase 初始化入口：App Check 必須在 getAuth/getFirestore 前完成。
const existing = getApps().some(x => x.name === "[DEFAULT]");
export const app = existing ? getApp() : initializeApp(firebaseConfig);
if (false && !existing && appCheckSiteKey) { // 20270102l 暫停 App Check 診斷登入 internal-error，確認後恢復
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey), isTokenAutoRefreshEnabled: true });
}
export const auth = getAuth(app);
// 本機快取持久化：第二次開啟先讀 IndexedDB 快取、背景與伺服器同步，
// 不必等全部資料重新下載。瀏覽器不支援時退回一般模式。
function createDb() {
  if (existing) return getFirestore(app);
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch (error) {
    console.warn("Firestore 本機快取啟用失敗，改用一般模式", error);
    return getFirestore(app);
  }
}
export const db = createDb();
