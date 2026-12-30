// 每晚記帳提醒：家庭今天（Asia/Taipei）沒有任何收支紀錄才推播。
// 由 GitHub Actions 排程執行；需要環境變數 FIREBASE_SERVICE_ACCOUNT（服務帳戶 JSON）。
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.error('缺少 FIREBASE_SERVICE_ACCOUNT'); process.exit(1); }
initializeApp({ credential: cert(JSON.parse(raw)) });
const db = getFirestore();
const messaging = getMessaging();

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' })
  .format(new Date(Date.now() + 86400000));
console.log('檢查日期（台北）:', today);

const families = await db.collection('families').get();
for (const family of families.docs) {
  const tokensSnap = await family.ref.collection('pushTokens').get();
  if (tokensSnap.empty) continue;
  const txSnap = await family.ref.collection('transactions')
    .where('date', '>=', today).where('date', '<', tomorrow).limit(1).get();
  if (!txSnap.empty) { console.log(family.id, '今天已記帳，不提醒'); continue; }
  const tokens = tokensSnap.docs.map(d => ({ ref: d.ref, token: d.data().token })).filter(t => t.token);
  if (!tokens.length) continue;
  const result = await messaging.sendEachForMulticast({
    tokens: tokens.map(t => t.token),
    notification: { title: '📒 LifeHub 記帳提醒', body: '今天還沒記帳喔，點開補一下吧。' },
    data: { url: './' },
    webpush: { fcmOptions: { link: 'https://wiks3317-collab.github.io/LifeHub/' } }
  });
  console.log(family.id, '推播', result.successCount, '成功 /', result.failureCount, '失敗');
  await Promise.all(result.responses.map((r, i) =>
    !r.success && /registration-token-not-registered|invalid-registration-token/.test(r.error?.code || '')
      ? tokens[i].ref.delete() : null));
}
console.log('完成');
