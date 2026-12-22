# LifeHub

獨立的個人與家庭生活管理平台。本專案與 Tools 完全分離，不共用程式碼、資料或部署流程。

## 開發階段

### 第一階段：平台與登入
- 響應式首頁、生活模組入口與主題切換
- Firebase Authentication + Google 登入

### 第二階段：Firestore 與安全基礎
- Firestore Security Rules
- 個人資料依 `users/{uid}` 隔離
- 其他路徑預設拒絕

### 第三階段：個人資料
- 登入後讀取自己的個人資料文件
- 使用者可設定 LifeHub 顯示名稱
- 明確按下儲存才寫入 Firestore，不因登入自動建立資料
- 限制個人根文件欄位、名稱長度與建立時間不可被修改
- 登出後隱藏個人資料區塊

## GitHub Pages
Repository Settings → Pages → Build and deployment：
1. Source 選擇 Deploy from a branch
2. Branch 選擇 main，資料夾選 / (root)
3. 網站：https://wiks3317-collab.github.io/LifeHub/

## Firebase 設定
1. Authentication → Sign-in method → Google → Enable。
2. Authentication → Settings → Authorized domains，確認加入 `wiks3317-collab.github.io`。
3. Web App config 填入 `config/firebase-config.js`。
4. Firestore Database 建立後，將根目錄 `firestore.rules` 發布到 Rules 頁面。
5. 不要將 OAuth Client Secret、服務帳戶 JSON 或私鑰放入前端或 GitHub。

## 第三階段發布注意事項
本階段更新了 `firestore.rules`，必須重新將新版規則貼到 Firebase Console → Firestore Database → Rules 並按 Publish。GitHub 上的規則檔不會自動同步到 Firebase。

根文件格式：
- 路徑：`users/{登入者 UID}`
- 欄位：`displayName`、`createdAt`、`updatedAt`
- `createdAt` 由伺服器時間建立，更新時不可更改。
- 個人顯示名稱僅作用於 LifeHub，不會修改 Google 帳號名稱。

家庭共享路徑目前仍全部拒絕存取。未完成成員與邀請權限驗證前，不存放家庭財務等敏感資料。

詳細步驟請看 [docs/SETUP.md](docs/SETUP.md)。
