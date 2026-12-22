import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "../../config/firebase-config.js";

const $ = id => document.getElementById(id);
const requiredKeys = ["apiKey", "authDomain", "projectId", "appId"];
const configReady = !!firebaseConfig && requiredKeys.every(key =>
  typeof firebaseConfig[key] === "string" &&
  firebaseConfig[key].trim() !== "" &&
  !firebaseConfig[key].includes("YOUR_")
);

let auth = null;
let db = null;
let activeUser = null;

function setProfileMessage(message, isError = false) {
  const node = $("profileMessage");
  node.textContent = message;
  node.classList.toggle("error", isError);
}

function setProfileEnabled(enabled) {
  $("profileSection").hidden = !enabled;
  $("saveProfileButton").disabled = !enabled;
}

async function loadProfile(user) {
  activeUser = user;
  setProfileEnabled(!!user);
  if (!user) return;

  $("profileName").value = user.displayName || "";
  $("profileEmail").textContent = user.email || "未提供電子郵件";
  $("profileUid").textContent = user.uid;
  $("profileAvatar").textContent = (user.displayName || user.email || "U").trim().charAt(0).toUpperCase();
  $("profileMessage").textContent = "正在讀取個人資料…";

  try {
    const ref = doc(db, "users", user.uid);
    const snapshot = await getDoc(ref);
    if (activeUser?.uid !== user.uid) return;

    if (snapshot.exists()) {
      const profile = snapshot.data();
      $("profileName").value = typeof profile.displayName === "string"
        ? profile.displayName
        : (user.displayName || "");
      setProfileMessage("個人資料已從雲端載入。");
    } else {
      setProfileMessage("尚未建立 LifeHub 個人資料。確認名稱後，按「儲存個人資料」即可建立。");
    }
  } catch (error) {
    console.error("讀取個人資料失敗", error);
    setProfileMessage("讀取失敗：" + (error.code || error.message || "未知錯誤") + "。請確認 Firestore Rules 已發布。", true);
  }
}

if (configReady) {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    $("authStatus").textContent = "連線初始化中";
    $("accountHint").textContent = "Firebase 設定已載入，正在確認登入狀態。";

    onAuthStateChanged(auth, async user => {
      activeUser = user;
      $("accountTitle").textContent = user ? (user.displayName || user.email || "已登入") : "尚未登入";
      $("accountHint").textContent = user
        ? "Google 帳號已驗證，可管理自己的 LifeHub 個人資料。"
        : "Firebase 已完成初始化；請使用 Google 帳號登入。";
      $("authStatus").textContent = user ? "已登入" : "Firebase 已連線";
      $("loginButton").textContent = user ? "登出" : "Google 登入";
      await loadProfile(user);
    }, error => {
      console.error("Firebase Auth 狀態監聽失敗", error);
      $("authStatus").textContent = "登入服務異常";
      $("accountHint").textContent = "Firebase 已載入，但登入狀態讀取失敗：" + (error.message || error.code || "未知錯誤");
    });
  } catch (err) {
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
    alert("Firebase 尚未完成初始化，請確認 config/firebase-config.js。");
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

$("profileForm").addEventListener("submit", async event => {
  event.preventDefault();
  const user = activeUser;
  const displayName = $("profileName").value.trim();
  if (!user || !db) {
    setProfileMessage("請先登入後再儲存。", true);
    return;
  }
  if (!displayName || displayName.length > 40) {
    setProfileMessage("名稱請輸入 1 至 40 個字元。", true);
    return;
  }

  const button = $("saveProfileButton");
  button.disabled = true;
  button.textContent = "儲存中…";
  setProfileMessage("正在安全地儲存至個人資料空間…");
  try {
    const ref = doc(db, "users", user.uid);
    const snapshot = await getDoc(ref);
    const payload = {
      displayName,
      updatedAt: serverTimestamp()
    };
    if (!snapshot.exists()) payload.createdAt = serverTimestamp();
    await setDoc(ref, payload, { merge: true });
    if (activeUser?.uid === user.uid) {
      $("accountTitle").textContent = displayName;
      $("profileAvatar").textContent = displayName.charAt(0).toUpperCase();
      setProfileMessage("儲存成功。此資料僅存放在你的個人 UID 空間。");
    }
  } catch (error) {
    console.error("儲存個人資料失敗", error);
    setProfileMessage("儲存失敗：" + (error.code || error.message || "未知錯誤") + "。請確認 Firestore Rules 已更新並發布。", true);
  } finally {
    button.disabled = !activeUser;
    button.textContent = "儲存個人資料";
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
