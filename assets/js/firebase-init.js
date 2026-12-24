import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-check.js";
import { firebaseConfig, appCheckSiteKey } from "../../config/firebase-config.js?v=20261224-styles6";

// 唯一 Firebase 初始化入口：App Check 必須在 getAuth/getFirestore 前完成。
const existing = getApps().some(x => x.name === "[DEFAULT]");
export const app = existing ? getApp() : initializeApp(firebaseConfig);
if (!existing && appCheckSiteKey) {
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey), isTokenAutoRefreshEnabled: true });
}
export const auth = getAuth(app);
export const db = getFirestore(app);
