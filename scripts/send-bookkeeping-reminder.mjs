// 記帳提醒：排程每 5 分鐘執行，依每台裝置自訂的提醒時間檢查。
// 家庭今天（Asia/Taipei）沒有任何收支紀錄、且現在是該裝置的提醒時間才推播。
// 由 GitHub Actions 排程執行；需要環境變數 FIREBASE_SERVICE_ACCOUNT（服務帳戶 JSON）。
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.error('缺少 FIREBASE_SERVICE_ACCOUNT'); process.exit(1); }
initializeApp({ credential: cert(JSON.parse(raw)) });
const db = getFirestore();
const messaging = getMessaging();

const now = new Date();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now);
const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' })
  .format(new Date(now.getTime() + 86400000));
// 目前台北時間往下取整到 5 分鐘，作為本次提醒時段（容忍排程延遲幾分鐘）
const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false })
  .formatToParts(now);
const hour = parts.find(p => p.type === 'hour').value;
const minute = String(Math.floor(Number(parts.find(p => p.type === 'minute').value) / 5) * 5).padStart(2, '0');
const slot = `${hour}:${minute}`;
const slotMinutes = Number(hour) * 60 + Number(minute);
console.log('檢查日期（台北）:', today, '時段:', slot);
// 提醒時間後 15 分鐘內都算數：GitHub 排程被跳過時，備援觸發補得回來
const dueTimeOf = (t) => {
  const times = t.times?.length ? t.times : ['21:30'];
  return times.find((time) => {
    const [h, m] = time.split(':').map(Number);
    const diff = slotMinutes - (h * 60 + m);
    return diff >= 0 && diff < 15 && t.lastReminded !== `${today} ${time}`;
  });
};

const families = await db.collection('families').get();
for (const family of families.docs) {
  const tokensSnap = await family.ref.collection('pushTokens').get();
  const due = tokensSnap.docs
    .map(d => ({ ref: d.ref, ...d.data() }))
    .map(t => ({ ...t, dueTime: t.token ? dueTimeOf(t) : null }))
    .filter(t => t.dueTime);
  if (!due.length) continue;
  const txSnap = await family.ref.collection('transactions')
    .where('date', '>=', today).where('date', '<', tomorrow).limit(1).get();
  if (!txSnap.empty) { console.log(family.id, '今天已記帳，不提醒'); continue; }
  // 同一 token 只發一次（避免重複訂閱文件造成重複通知）
  const uniqueDue = [...new Map(due.map(t => [t.token, t])).values()];
  // 只用 data 傳送：帶 notification 會讓 FCM 自動顯示一次、SW 又顯示一次
  const result = await messaging.sendEachForMulticast({
    tokens: uniqueDue.map(t => t.token),
    data: { title: '📒 LifeHub 記帳提醒', body: '今天還沒記帳喔，點開補一下吧。', url: './' },
    webpush: { fcmOptions: { link: 'https://wiks3317-collab.github.io/LifeHub/' } }
  });
  console.log(family.id, slot, '推播', result.successCount, '成功 /', result.failureCount, '失敗');
  await Promise.all(result.responses.map((r, i) => {
    if (r.success) return uniqueDue[i].ref.update({ lastReminded: `${today} ${uniqueDue[i].dueTime}`, updatedAt: FieldValue.serverTimestamp() });
    if (/registration-token-not-registered|invalid-registration-token/.test(r.error?.code || ''))
      return uniqueDue[i].ref.delete();
    return null;
  }));
}
console.log('完成');
