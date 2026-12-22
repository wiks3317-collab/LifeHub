# LifeHub Firebase setup

1. 在 Firebase Console 建立 LifeHub 專案。
2. 新增 Web App，將 Firebase Web config 填入 config/firebase-config.js。
3. Authentication → Sign-in method → Google → Enable。
4. Authentication → Settings → Authorized domains 加入 wiks3317-collab.github.io。
5. 如 Google Cloud 要求 OAuth consent，填入應用程式名稱、支援信箱；測試階段將測試者加入名單。
6. 不要建立或公開 OAuth Client Secret，不要把服務帳戶 JSON 或私鑰放入 GitHub。
7. Firestore 尚未建立並測試 Security Rules 前，不要存放家庭財務等敏感資料。

GitHub Pages: Settings → Pages → Deploy from a branch → main / (root)。