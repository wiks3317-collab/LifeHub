// 記帳提醒推播訂閱：取得 FCM token 並存到目前家庭的 pushTokens。
import { app, auth, db } from "./firebase-init.js?v=20261230p";
import { vapidKey } from "../../config/push-config.js?v=20261230p";
import { getMessaging, getToken, deleteToken, onMessage, isSupported } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js";
import { doc, setDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

const $ = id => document.getElementById(id);
const TOKEN_KEY = "lifehub-push-token";
const TIMES_KEY = "lifehub-push-times";
function loadTimes(){try{const t=JSON.parse(localStorage.getItem(TIMES_KEY)||"[]");if(Array.isArray(t)&&t.length)return t.slice(0,6);}catch{}return ["21:30"];}
let pushTimes=loadTimes();
let messaging = null;

function setStatus(text, buttonText) {
  const status = $("pushStatus"), button = $("pushToggleButton");
  if (status) status.textContent = text;
  if (button && buttonText) button.textContent = buttonText;
}
function isStandalone() {
  return navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
}
function tokenDocId(uid, token) {
  let hash = 0;
  for (let i = 0; i < token.length; i++) hash = (hash * 31 + token.charCodeAt(i)) >>> 0;
  return uid + "_" + hash.toString(36);
}
function renderTimes(){
  const host=$("pushTimesList");if(!host)return;host.replaceChildren();
  pushTimes.forEach((time,index)=>{
    const row=document.createElement("div");row.className="push-time-row";
    const input=document.createElement("input");input.type="time";input.step="1800";input.value=time;input.setAttribute("aria-label","提醒時間");
    input.addEventListener("change",async()=>{
      let [h,m]=input.value.split(":").map(Number);
      if(Number.isNaN(h))return;
      m=m<15?0:m<45?30:0;if(m===0&&Number(input.value.split(":")[1])>=45)h=(h+1)%24;
      pushTimes[index]=String(h).padStart(2,"0")+":"+String(m).padStart(2,"0");
      pushTimes=[...new Set(pushTimes)].sort();
      await saveTimes();renderTimes();
    });
    const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";
    remove.disabled=pushTimes.length<=1;
    remove.addEventListener("click",async()=>{pushTimes.splice(index,1);await saveTimes();renderTimes();});
    row.append(input,remove);host.append(row);
  });
  $("pushAddTimeButton").disabled=pushTimes.length>=6;
}
async function saveTimes(){
  localStorage.setItem(TIMES_KEY,JSON.stringify(pushTimes));
  const user=auth.currentUser,familyId=localStorage.getItem("lifehub-active-family"),token=localStorage.getItem(TOKEN_KEY);
  if(user&&familyId&&token){
    try{await setDoc(doc(db,"families",familyId,"pushTokens",tokenDocId(user.uid,token)),{token,uid:user.uid,times:pushTimes,updatedAt:serverTimestamp()});setStatus("提醒時間已更新："+pushTimes.join("、"));}
    catch(e){setStatus("更新提醒時間失敗："+(e.code||e.message));}
  }
}
async function refreshState() {
  const button = $("pushToggleButton");
  if (!button) return;
  if (!vapidKey) { setStatus("尚未設定推播金鑰（VAPID），設定完成後即可開啟。", "開啟記帳提醒"); button.disabled = true; return; }
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !(await isSupported().catch(() => false))) {
    setStatus(isStandalone() ? "這台裝置不支援網頁推播。" : "iPhone 請先把 LifeHub 加入主畫面，再從主畫面開啟。", "開啟記帳提醒");
    button.disabled = true; return;
  }
  button.disabled = false;
  if (Notification.permission === "denied") setStatus("通知權限已被封鎖，請到系統設定允許 LifeHub 通知。", "開啟記帳提醒");
  else if (localStorage.getItem(TOKEN_KEY) && Notification.permission === "granted") setStatus("記帳提醒已開啟（"+pushTimes.join("、")+" 檢查）。", "關閉記帳提醒");
  else setStatus("", "開啟記帳提醒");
}
async function enablePush() {
  const user = auth.currentUser;
  const familyId = localStorage.getItem("lifehub-active-family");
  if (!user) return setStatus("請先登入。");
  if (!familyId) return setStatus("請先建立或加入家庭空間。");
  setStatus("開啟中…");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") { await refreshState(); return setStatus("沒有取得通知權限，提醒未開啟。"); }
  const registration = await navigator.serviceWorker.register("firebase-messaging-sw.js", { scope: "firebase-cloud-messaging-push-scope" });
  messaging = messaging || getMessaging(app);
  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
  if (!token) return setStatus("取得推播 token 失敗，請稍後再試。");
  await setDoc(doc(db, "families", familyId, "pushTokens", tokenDocId(user.uid, token)), {
    token, uid: user.uid, times: pushTimes, updatedAt: serverTimestamp()
  });
  localStorage.setItem(TOKEN_KEY, token);
  onMessage(messaging, payload => {
    registration.showNotification(payload.notification?.title || "LifeHub 記帳提醒", {
      body: payload.notification?.body || "今天還沒記帳喔，點開補一下吧。",
      icon: "icon-192.png", tag: "lifehub-bookkeeping"
    });
  });
  await refreshState();
  setStatus("記帳提醒已開啟（"+pushTimes.join("、")+" 檢查）。", "關閉記帳提醒");
}
async function disablePush() {
  const user = auth.currentUser;
  const familyId = localStorage.getItem("lifehub-active-family");
  const token = localStorage.getItem(TOKEN_KEY);
  try {
    messaging = messaging || getMessaging(app);
    await deleteToken(messaging).catch(() => {});
    if (user && familyId && token) await deleteDoc(doc(db, "families", familyId, "pushTokens", tokenDocId(user.uid, token)));
  } finally {
    localStorage.removeItem(TOKEN_KEY);
    await refreshState();
    setStatus("記帳提醒已關閉。", "開啟記帳提醒");
  }
}
$("pushToggleButton")?.addEventListener("click", async () => {
  try {
    if (localStorage.getItem(TOKEN_KEY) && Notification.permission === "granted") await disablePush();
    else await enablePush();
  } catch (error) {
    console.error(error);
    setStatus("操作失敗：" + (error.code || error.message));
  }
});
$("pushAddTimeButton")?.addEventListener("click",async()=>{
  if(pushTimes.length>=6)return;
  pushTimes.push("12:30");pushTimes=[...new Set(pushTimes)].sort();
  await saveTimes();renderTimes();
});
renderTimes();
onAuthStateChanged(auth, () => refreshState());
refreshState();
