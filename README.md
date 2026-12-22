# LifeHub

獨立的個人與家庭生活管理平台。本專案與 Tools 完全分離，不共用程式碼、資料或部署流程。

## 第一階段
- 響應式首頁與生活模組入口
- Light / Dark 主題切換
- Firebase Authentication + Google 登入骨架
- Firebase 尚未設定前，不會寫入任何使用者資料

## GitHub Pages
Repository Settings → Pages → Build and deployment：
1. Source 選擇 Deploy from a branch
2. Branch 選擇 main，資料夾選 / (root)
3. 儲存後使用 https://wiks3317-collab.github.io/LifeHub/

## Firebase 與 Google 登入設定
1. 前往 https://console.firebase.google.com/，新增 Firebase 專案，名稱可填 LifeHub。
2. 在專案總覽新增 Web App（</>），名稱填 LifeHub Web。
3. Firebase Console → Authentication → Get started → Sign-in method → Google → Enable，選擇支援電子郵件並儲存。
4. Authentication → Settings → Authorized domains，確認加入 `wiks3317-collab.github.io`。
5. 將 Firebase Web App config 的 `apiKey`、`authDomain`、`projectId`、`storageBucket`、`messagingSenderId`、`appId` 對應填入 `config/firebase-config.js`。
6. 若 Google Cloud 要求 OAuth consent，開啟 https://console.cloud.google.com/，確認同一個 Firebase 專案，至 Google Auth Platform → Branding 填寫應用程式名稱及聯絡信箱。若 Audience 選 External 且尚在測試，加入測試者信箱。
7. 不需要建立或公開 OAuth Client Secret，也不可將 Client Secret、服務帳戶 JSON 或私鑰放進前端或 GitHub。

Firebase 啟用 Google provider 時會協助管理必要 OAuth 設定；依 Console 畫面完成要求即可。

## 測試
部署完成後開啟網站，按 Google 登入。成功後應顯示登入者名稱及已登入狀態；登出後恢復訪客狀態。

## 安全原則
Firebase 前端 config 不是資料存取權限。啟用 Firestore 前，必須先建立並測試 Security Rules。尚未完成規則前，請勿存放家庭財務或敏感資料。後續採個人資料與家庭共享資料分區、家庭成員角色及邀請流程。
