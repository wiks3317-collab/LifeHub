# LifeHub Firebase setup

## Google 登入
1. Firebase Console 選擇 LifeHub 專案。
2. Authentication → Sign-in method → Google → Enable。
3. Authentication → Settings → Authorized domains，確認加入 `wiks3317-collab.github.io`。
4. Web App config 填入 `config/firebase-config.js`。
5. 不要把 OAuth Client Secret、服務帳戶 JSON 或私鑰放入前端或 GitHub。

## Firestore 建立與規則發布
1. Firebase Console → Build → Firestore Database → Create database。
2. 初期選 Production mode。
3. 若尚未建立資料庫，選擇位置前請確認長期需求；主要在台灣使用可評估 asia-east1（台灣），以 Console 實際提供選項為準。
4. Firestore Database → Rules。
5. 將 GitHub 根目錄的 `firestore.rules` 完整內容貼入並按 Publish。

## 第三階段：個人資料
本階段已加入個人資料讀取及顯示名稱儲存。請務必將新版 `firestore.rules` 重新發布，否則新增的欄位驗證規則可能造成儲存失敗。

資料路徑：`users/{登入者 UID}`

根文件僅接受：
- `displayName`：1 至 40 字元的 LifeHub 顯示名稱。
- `createdAt`：首次建立時的伺服器時間，更新時不可變更。
- `updatedAt`：每次儲存時更新的伺服器時間。

操作方式：
1. 登入 LifeHub。
2. 在「個人資料」輸入 LifeHub 顯示名稱。
3. 按「儲存個人資料」才會寫入 Firestore。
4. 登出後個人資料面板會隱藏。

注意：登入本身不會自動建立 Firestore 文件。Google 帳號名稱也不會被此功能修改。家庭共享與其他路徑仍預設拒絕，待後續完成家庭成員/邀請權限驗證後再開放。
