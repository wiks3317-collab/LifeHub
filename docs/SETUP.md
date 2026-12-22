# LifeHub Firebase setup

## A. Google 登入
1. Firebase Console 選擇 LifeHub 專案。
2. Authentication → Sign-in method → Google → Enable。
3. Authentication → Settings → Authorized domains，確認加入 `wiks3317-collab.github.io`。
4. Web App config 填入 `config/firebase-config.js`。
5. 不要把 OAuth Client Secret、服務帳戶 JSON 或私鑰放入前端或 GitHub。

## B. 建立 Firestore
1. Firebase Console → Build → Firestore Database。
2. 按 Create database。
3. 初期建議選 Production mode。
4. 選擇資料庫位置。位置一旦建立後不容易變更，請依主要使用者所在地與延遲需求審慎選擇；若主要在台灣使用，可優先評估 asia-east1（台灣），並確認 Firebase Console 當下提供的選項。
5. 建立完成後，進入 Firestore Database → Rules。
6. 將 GitHub 專案根目錄的 `firestore.rules` 完整內容貼入 Rules 編輯器，按 Publish。

## C. 目前規則的範圍
- `users/{uid}` 文件：只有登入者 UID 與文件 UID 相同時，才能讀取、建立、修改或刪除。
- `users/{uid}` 底下所有子集合：同樣只有該 UID 本人可讀寫。
- 其他所有路徑：一律拒絕。
- 不要把家庭成員角色、管理員身分或邀請核准狀態當成一般個人欄位；未來必須由專用且受規則保護的成員資料驗證。

## D. 發布後的基本檢查
1. Firestore → Rules 確認畫面顯示已發布。
2. 不要使用全開規則來排除錯誤。
3. 目前網站尚未呼叫 Firestore，也不會在 Google 登入時自動寫入個人資料；因此登入成功不代表 Firestore 規則已經完成測試。
4. 下一階段會加入受控的個人資料功能，並以兩個不同 Google 帳號驗證彼此無法讀取對方資料。

GitHub Pages: Repository Settings → Pages → Deploy from a branch → main / (root)。
