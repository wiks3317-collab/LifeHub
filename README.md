# LifeHub

獨立的個人與家庭生活管理平台。本專案與 Tools 完全分離，不共用程式碼、資料或部署流程。

## 開發階段

### 第一階段：平台與登入
- 響應式首頁與生活模組入口
- Light / Dark 主題切換
- Firebase Authentication + Google 登入
- Firebase 設定檔與登入狀態確認

### 第二階段：資料庫與安全基礎（本次）
- 建立 Firestore Security Rules 初始版本
- 個人資料採 `users/{uid}` 分區，僅本人可讀寫
- 未完成家庭成員/邀請驗證前，所有其他資料路徑預設拒絕
- 尚未自動寫入個人資料或家庭資料

## GitHub Pages
Repository Settings → Pages → Build and deployment：
1. Source 選擇 Deploy from a branch
2. Branch 選擇 main，資料夾選 / (root)
3. 儲存後使用 https://wiks3317-collab.github.io/LifeHub/

## Firebase 與 Google 登入設定
1. Firebase Console 建立 LifeHub 專案並新增 Web App。
2. Authentication → Sign-in method → Google → Enable。
3. Authentication → Settings → Authorized domains，確認加入 `wiks3317-collab.github.io`。
4. 將 Firebase Web App config 填入 `config/firebase-config.js`。
5. 不需要建立或公開 OAuth Client Secret；不可將 Client Secret、服務帳戶 JSON 或私鑰放進前端或 GitHub。

## 建立 Firestore 與套用安全規則
1. Firebase Console 選擇 LifeHub 專案。
2. 左側 Build → Firestore Database → Create database。
3. 初期可選擇 Production mode，選擇資料庫位置後建立。
4. 開啟 Firestore Database → Rules。
5. 將本專案根目錄 `firestore.rules` 的完整內容貼入 Rules 編輯器，按 Publish。
6. 發布後先確認規則已生效；目前規則只允許登入者存取自己的 `users/{自己的 UID}` 與其子集合，其他路徑全部拒絕。

**重要：** 不要為了讓測試通過而改成全開規則（例如 `allow read, write: if true`）。家庭共享資料、成員角色及邀請流程尚未開放；在後續版本完成並測試專屬規則前，不要將家庭財務或其他敏感資料寫入 Firestore。

詳細步驟與測試方式請看 [docs/SETUP.md](docs/SETUP.md)。

## 安全原則
- Firebase Web config 是前端識別設定，不等於資料庫授權。
- 權限必須由 Firestore Security Rules 強制執行，不能只依賴前端隱藏按鈕。
- 個人資料與家庭共享資料分區；家庭成員權限需由受控的成員文件驗證。
- 目前不會因為登入就自動建立雲端個人資料。
