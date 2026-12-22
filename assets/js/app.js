import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { firebaseConfig } from "../../config/firebase-config.js";

const $ = id => document.getElementById(id);
const configReady = firebaseConfig && firebaseConfig.apiKey && !String(firebaseConfig.apiKey).startsWith("YOUR_");
let auth = null;
if (configReady) {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    onAuthStateChanged(auth, user => {
      $("accountTitle").textContent = user ? (user.displayName || user.email || "已登入") : "尚未登入";
      $("accountHint").textContent = user ? "Google 帳號已驗證。家庭共享與個人資料模組將於後續階段啟用。" : "登入後可使用個人空間；家庭共享功能將於權限設定完成後開放。";
      $("authStatus").textContent = user ? "已登入" : "未登入";
      $("loginButton").textContent = user ? "登出" : "Google 登入";
    });
  } catch (err) { console.error("Firebase 初始化失敗", err); $("authStatus").textContent = "設定待確認"; }
} else {
  $("accountHint").textContent = "Firebase 尚未設定。請依 README 完成 Firebase 專案與 Google 登入設定。";
  $("authStatus").textContent = "尚未設定";
}
$("loginButton").addEventListener("click", async () => {
  if (!auth) { alert("Firebase 尚未設定，請先完成 README 中的設定步驟。"); return; }
  try { if (auth.currentUser) await signOut(auth); else await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (err) { console.error(err); alert("登入／登出未完成：" + (err.message || err)); }
});
$("themeToggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("lifehub-theme", next);
  $("themeToggle").textContent = next === "dark" ? "☀" : "☾";
});
const savedTheme = localStorage.getItem("lifehub-theme") || "light";
document.documentElement.dataset.theme = savedTheme;
$("themeToggle").textContent = savedTheme === "dark" ? "☀" : "☾";
