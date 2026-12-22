import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, serverTimestamp, collection,
  getDocs, writeBatch, query, orderBy
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "../../config/firebase-config.js";

const $ = id => document.getElementById(id);
const requiredKeys = ["apiKey", "authDomain", "projectId", "appId"];
const configReady = !!firebaseConfig && requiredKeys.every(key =>
  typeof firebaseConfig[key] === "string" && firebaseConfig[key].trim() && !firebaseConfig[key].includes("YOUR_")
);
let auth = null, db = null, activeUser = null, activeFamilyId = null, families = [];

function message(id, text, error = false) {
  const el = $(id); el.textContent = text; el.classList.toggle("error", error);
}
function setBusy(button, busy, label) {
  button.disabled = busy;
  if (busy) { button.dataset.originalLabel = button.textContent; button.textContent = label; }
  else { button.textContent = button.dataset.originalLabel || button.textContent; }
}
function setProfileMessage(text, error = false) { message("profileMessage", text, error); }
function setFamilyMessage(text, error = false) { message("familyMessage", text, error); }
function makeCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(12); crypto.getRandomValues(bytes);
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
}
function escapeText(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

async function loadProfile(user) {
  $("profileSection").hidden = !user;
  $("familySection").hidden = !user;
  $("saveProfileButton").disabled = !user;
  if (!user) { $("familyList").replaceChildren(); $("familyDetail").hidden = true; return; }
  $("profileName").value = user.displayName || "";
  $("profileEmail").textContent = user.email || "未提供電子郵件";
  $("profileUid").textContent = user.uid;
  $("profileAvatar").textContent = (user.displayName || user.email || "U").trim().charAt(0).toUpperCase();
  message("profileMessage", "正在讀取個人資料…");
  try {
    const snapshot = await getDoc(doc(db, "users", user.uid));
    if (activeUser?.uid !== user.uid) return;
    if (snapshot.exists()) {
      const profile = snapshot.data();
      $("profileName").value = typeof profile.displayName === "string" ? profile.displayName : (user.displayName || "");
      setProfileMessage("個人資料已從雲端載入。");
    } else setProfileMessage("尚未建立 LifeHub 個人資料。確認名稱後，按「儲存個人資料」即可建立。");
  } catch (error) {
    console.error("讀取個人資料失敗", error);
    setProfileMessage("讀取失敗：" + (error.code || error.message || "未知錯誤") + "。請確認 Firestore Rules。", true);
  }
  await loadFamilies(user);
}

async function loadFamilies(user) {
  $("familyList").textContent = "正在載入家庭清單…";
  $("familyDetail").hidden = true;
  try {
    const refs = await getDocs(collection(db, "users", user.uid, "familyRefs"));
    if (activeUser?.uid !== user.uid) return;
    families = refs.docs.map(d => ({ id: d.id, ...d.data() }));
    renderFamilies();
    if (!families.length) $("familyList").textContent = "目前尚未加入任何家庭。你可以建立家庭，或輸入邀請碼加入。";
    const preferred = localStorage.getItem("lifehub-active-family");
    const selected = families.find(f => f.id === preferred) || families[0];
    if (selected) await selectFamily(selected.id);
  } catch (error) {
    console.error("載入家庭清單失敗", error);
    $("familyList").textContent = "家庭清單載入失敗：" + (error.code || error.message || "未知錯誤");
  }
}

function renderFamilies() {
  const host = $("familyList"); host.replaceChildren();
  families.forEach(family => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "family-chip";
    button.textContent = family.name || "未命名家庭";
    button.addEventListener("click", () => selectFamily(family.id));
    host.append(button);
  });
}

async function selectFamily(familyId) {
  const user = activeUser; if (!user) return;
  const family = families.find(f => f.id === familyId); if (!family) return;
  try {
    const [familySnap, membersSnap] = await Promise.all([
      getDoc(doc(db, "families", familyId)),
      getDocs(collection(db, "families", familyId, "members"))
    ]);
    if (!familySnap.exists() || activeUser?.uid !== user.uid) return;
    const data = familySnap.data();
    const ownMember = membersSnap.docs.find(d => d.id === user.uid);
    if (!ownMember) throw new Error("找不到目前帳號的家庭成員權限文件。");
    activeFamilyId = familyId;
    localStorage.setItem("lifehub-active-family", familyId);
    $("familyDetail").hidden = false;
    $("activeFamilyName").textContent = data.name || family.name || "家庭空間";
    $("activeFamilyRole").textContent = ownMember.data().role === "owner" ? "建立者" : "一般成員";
    $("inviteTools").hidden = ownMember.data().role !== "owner";
    $("inviteResult").textContent = "";
    const list = $("memberList"); list.replaceChildren();
    membersSnap.docs.forEach(memberDoc => {
      const m = memberDoc.data();
      const item = document.createElement("div"); item.className = "member-item";
      const identity = document.createElement("div");
      const strong = document.createElement("strong"); strong.textContent = m.displayName || m.email || "LifeHub 成員";
      const small = document.createElement("small"); small.textContent = m.email || memberDoc.id;
      identity.append(strong, small);
      const role = document.createElement("span"); role.className = "tag"; role.textContent = m.role === "owner" ? "建立者" : "成員";
      item.append(identity, role); list.append(item);
    });
  } catch (error) {
    console.error("讀取家庭空間失敗", error);
    setFamilyMessage("無法讀取家庭空間：" + (error.code || error.message || "未知錯誤"), true);
  }
}

async function createFamily(event) {
  event.preventDefault();
  const user = activeUser, name = $("familyNameInput").value.trim(), button = $("createFamilyButton");
  if (!user || !name || name.length > 40) { setFamilyMessage("請輸入 1 至 40 個字元的家庭名稱。", true); return; }
  setBusy(button, true, "建立中…");
  try {
    const familyRef = doc(collection(db, "families"));
    const memberRef = doc(db, "families", familyRef.id, "members", user.uid);
    const familyRefRef = doc(db, "users", user.uid, "familyRefs", familyRef.id);
    const batch = writeBatch(db);
    batch.set(familyRef, { name, ownerUid: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    batch.set(memberRef, {
      uid: user.uid, displayName: $("profileName").value.trim() || user.displayName || "家庭建立者",
      email: user.email || "", role: "owner", joinedAt: serverTimestamp()
    });
    batch.set(familyRefRef, { name, role: "owner", joinedAt: serverTimestamp() });
    await batch.commit();
    $("familyNameInput").value = "";
    setFamilyMessage("家庭空間建立成功。你目前是建立者。");
    await loadFamilies(user);
  } catch (error) {
    console.error("建立家庭失敗", error);
    setFamilyMessage("建立失敗：" + (error.code || error.message || "未知錯誤") + "。請確認新版 Firestore Rules 已發布。", true);
  } finally { setBusy(button, false); }
}

async function joinFamily(event) {
  event.preventDefault();
  const user = activeUser, code = $("inviteCodeInput").value.trim().toUpperCase(), button = $("joinFamilyButton");
  if (!user || !/^[A-HJ-NP-Z2-9]{12}$/.test(code)) { setFamilyMessage("邀請碼格式不正確，請輸入 12 位英數字。", true); return; }
  setBusy(button, true, "驗證中…");
  try {
    const inviteRef = doc(db, "familyInvites", code);
    const inviteSnap = await getDoc(inviteRef);
    if (!inviteSnap.exists()) throw new Error("找不到此邀請碼。");
    const invite = inviteSnap.data();
    if (invite.used || !invite.expiresAt || invite.expiresAt.toMillis() <= Date.now()) throw new Error("邀請碼已使用或已逾期。");
    if (invite.createdBy === user.uid) throw new Error("建立者無須使用自己的邀請碼加入。");
    const memberRef = doc(db, "families", invite.familyId, "members", user.uid);
    const userFamilyRef = doc(db, "users", user.uid, "familyRefs", invite.familyId);
    const batch = writeBatch(db);
    batch.set(memberRef, {
      uid: user.uid, displayName: $("profileName").value.trim() || user.displayName || "家庭成員",
      email: user.email || "", role: "member", inviteCode: code, joinedAt: serverTimestamp()
    });
    batch.set(userFamilyRef, { name: invite.familyName, role: "member", joinedAt: serverTimestamp() });
    batch.update(inviteRef, { used: true, usedBy: user.uid, usedAt: serverTimestamp() });
    await batch.commit();
    $("inviteCodeInput").value = "";
    setFamilyMessage("加入成功，已將家庭加入你的共享清單。");
    await loadFamilies(user);
  } catch (error) {
    console.error("加入家庭失敗", error);
    setFamilyMessage("加入失敗：" + (error.code || error.message || "未知錯誤"), true);
  } finally { setBusy(button, false); }
}

async function createInvite() {
  const user = activeUser, family = families.find(f => f.id === activeFamilyId), button = $("createInviteButton");
  if (!user || !family || !activeFamilyId) return;
  setBusy(button, true, "產生中…");
  try {
    const code = makeCode(), expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await setDoc(doc(db, "familyInvites", code), {
      familyId: activeFamilyId, familyName: family.name || $("activeFamilyName").textContent,
      role: "member", createdBy: user.uid, createdAt: serverTimestamp(),
      expiresAt, used: false, usedBy: null
    });
    const link = new URL(location.href); link.searchParams.set("invite", code);
    $("inviteResult").replaceChildren();
    const line = document.createElement("p"); line.textContent = "邀請碼（7 天有效、限使用一次）： " + code;
    const copyCode = document.createElement("button"); copyCode.type = "button"; copyCode.className = "text-button"; copyCode.textContent = "複製邀請碼";
    copyCode.addEventListener("click", async () => { await navigator.clipboard.writeText(code); copyCode.textContent = "已複製"; });
    const copyLink = document.createElement("button"); copyLink.type = "button"; copyLink.className = "text-button"; copyLink.textContent = "複製邀請連結";
    copyLink.addEventListener("click", async () => { await navigator.clipboard.writeText(link.toString()); copyLink.textContent = "已複製"; });
    $("inviteResult").append(line, copyCode, copyLink);
  } catch (error) {
    console.error("產生邀請碼失敗", error);
    message("familyMessage", "邀請碼產生失敗：" + (error.code || error.message || "未知錯誤"), true);
  } finally { setBusy(button, false); }
}

if (configReady) {
  try {
    const app = initializeApp(firebaseConfig); auth = getAuth(app); db = getFirestore(app);
    $("authStatus").textContent = "連線初始化中";
    $("accountHint").textContent = "Firebase 設定已載入，正在確認登入狀態。";
    onAuthStateChanged(auth, async user => {
      activeUser = user; activeFamilyId = null; families = [];
      $("accountTitle").textContent = user ? (user.displayName || user.email || "已登入") : "尚未登入";
      $("accountHint").textContent = user ? "Google 帳號已驗證，可管理個人資料及家庭空間。" : "Firebase 已完成初始化；請使用 Google 帳號登入。";
      $("authStatus").textContent = user ? "已登入" : "Firebase 已連線";
      $("loginButton").textContent = user ? "登出" : "Google 登入";
      await loadProfile(user);
      const invite = new URLSearchParams(location.search).get("invite");
      if (user && invite) { $("inviteCodeInput").value = invite.toUpperCase(); $("joinFamilyForm").scrollIntoView({behavior:"smooth",block:"center"}); }
    }, error => {
      console.error("Firebase Auth 狀態監聽失敗", error);
      $("authStatus").textContent = "登入服務異常";
      $("accountHint").textContent = "登入狀態讀取失敗：" + (error.message || error.code || "未知錯誤");
    });
  } catch (err) {
    console.error("Firebase 初始化失敗", err);
    $("authStatus").textContent = "初始化失敗";
    $("accountHint").textContent = "Firebase 初始化失敗：" + (err.message || err.code || "未知錯誤");
  }
} else {
  $("accountHint").textContent = "Firebase 設定檔仍有必要欄位未填寫，請確認 config/firebase-config.js。";
  $("authStatus").textContent = "設定未完成";
}

$("loginButton").addEventListener("click", async () => {
  if (!auth) { alert("Firebase 尚未完成初始化，請確認 config/firebase-config.js。"); return; }
  try { if (auth.currentUser) await signOut(auth); else await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (err) { console.error("Google 登入／登出失敗", err); alert("登入／登出未完成：" + (err.code || err.message || err)); }
});
$("profileForm").addEventListener("submit", async event => {
  event.preventDefault();
  const user = activeUser, displayName = $("profileName").value.trim(), button = $("saveProfileButton");
  if (!user || !db || !displayName || displayName.length > 40) { setProfileMessage("名稱請輸入 1 至 40 個字元，並確認已登入。", true); return; }
  setBusy(button, true, "儲存中…"); setProfileMessage("正在安全地儲存至個人資料空間…");
  try {
    const ref = doc(db, "users", user.uid), snapshot = await getDoc(ref);
    const payload = { displayName, updatedAt: serverTimestamp() };
    if (!snapshot.exists()) payload.createdAt = serverTimestamp();
    await setDoc(ref, payload, { merge: true });
    if (activeUser?.uid === user.uid) {
      $("accountTitle").textContent = displayName; $("profileAvatar").textContent = displayName.charAt(0).toUpperCase();
      setProfileMessage("儲存成功。此資料僅存放在你的個人 UID 空間。");
    }
  } catch (error) {
    console.error("儲存個人資料失敗", error);
    setProfileMessage("儲存失敗：" + (error.code || error.message || "未知錯誤") + "。請確認 Firestore Rules。", true);
  } finally { setBusy(button, false); }
});
$("createFamilyForm").addEventListener("submit", createFamily);
$("joinFamilyForm").addEventListener("submit", joinFamily);
$("createInviteButton").addEventListener("click", createInvite);
$("themeToggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next; localStorage.setItem("lifehub-theme", next);
  $("themeToggle").textContent = next === "dark" ? "☀" : "☾";
});
const savedTheme = localStorage.getItem("lifehub-theme") || "light";
document.documentElement.dataset.theme = savedTheme; $("themeToggle").textContent = savedTheme === "dark" ? "☀" : "☾";
