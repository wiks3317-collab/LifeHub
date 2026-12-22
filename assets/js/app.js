import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { firebaseConfig } from "../../config/firebase-config.js";

const $ = id => document.getElementById(id);
const requiredKeys = ["apiKey", "authDomain", "projectId", "appId"];
const configReady = !!firebaseConfig && requiredKeys.every(key =>
  typeof firebaseConfig[key] === "string" &&
  firebaseConfig[key].trim() !== "" &&
  !firebaseConfig[key].includes("YOUR_")
);

let auth = null;
let initError = null;

if (configReady) {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    $("authStatus").textContent = "連線初始化中";
    $("accountHint").textContent = "Firebase 設定已載入，正在確認登入狀態。";

    onAuthStateChanged(auth, user => {
      $("accountTitle").textContent = user ? (user.displayName || user.email || "已登入") : "尚未登入";
      $("accountHint").textContent = user
        ? "Google 帳號已驗證。家庭共享與個人資料模組將於後續階段啟用。"
        : "Firebase 已完成初始化；請使用 Google 帳號登入。";
      $("authStatus").textContent = user ? "已登入" : "Firebase 已連線";
      $("loginButton").textContent = user ? "登出" : "Google 登入";
    }, error => {
      console.error("Firebase Auth 狀態監聽失敗", error);
      $("authStatus").textContent = "登入服務異常";
      $("accountHint").textContent = "Firebase 已載入，但登入狀態讀取失敗：" + (error.message || error.code || "未知錯誤");
    });
  } catch (err) {
    initError = err;
    console.error("Firebase 初始化失敗", err);
    $("authStatus").textContent = "初始化失敗";
    $("accountHint").textContent = "Firebase 設定檔已載入，但初始化失敗：" + (err.message || err.code || "未知錯誤");
  }
} else {
  $("accountHint").textContent = "Firebase 設定檔仍有必要欄位未填寫，請確認 config/firebase-config.js。";
  $("authStatus").textContent = "設定未完成";
}

$("loginButton").addEventListener("click", async () => {
  if (!auth) {
    const message = initError
      ? "Firebase 初始化失敗：" + (initError.message || initError.code || "未知錯誤")
      : "Firebase 設定檔尚未完成，請確認 config/firebase-config.js。";
    alert(message);
    return;
  }
  try {
    if (auth.currentUser) await signOut(auth);
    else await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    console.error("Google 登入／登出失敗", err);
    alert("登入／登出未完成：" + (err.code || err.message || err));
  }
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
