// Firebase Cloud Messaging 背景推播（記帳提醒）
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");
firebase.initializeApp({
  apiKey: "AIzaSyAGNFlwy07N24m5kyFaFNnMClOJ5hRzbDU",
  authDomain: "lifehub-16a7e.firebaseapp.com",
  projectId: "lifehub-16a7e",
  storageBucket: "lifehub-16a7e.firebasestorage.app",
  messagingSenderId: "377378675707",
  appId: "1:377378675707:web:e70e81c9f4daff172f895e"
});
const messaging = firebase.messaging();
messaging.onBackgroundMessage(payload => {
  const title = payload.data?.title || payload.notification?.title || "LifeHub 記帳提醒";
  self.registration.showNotification(title, {
    body: payload.data?.body || payload.notification?.body || "今天還沒記帳喔，點開補一下吧。",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: "lifehub-bookkeeping",
    data: { url: payload.data?.url || "./" }
  });
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "./", self.registration.scope).href;
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const client of list) { if ("focus" in client) { client.navigate(url); return client.focus(); } }
    return clients.openWindow(url);
  }));
});
