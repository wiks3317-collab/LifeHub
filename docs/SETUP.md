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
資料路徑：`users/{登入者 UID}`

根文件僅接受：
- `displayName)：1 至 40 字元的 LifeHub 顯示名稱。
- `createdAt`：首次建立時的伺服器時間，更新時不可變更。
- `updatedAt`：每次儲存時更新的伺服器時間。

登入 LifeHub 後，在個人資料區塊設定顯示名稱並儲存。登入本身不會自動建立 Firestore 文件。

## 第四階段：家庭共享空間
**必須先發布新版 Rules，否則家庭功能會因權限拒絕而無法運作。**

1. 開啟 GitHub 根目錄的 [firestore.rules](../firestore.rules)。
2. 複製完整內容。
3. 貼到 Firebase Console → Firestore Database → Rules。
4. 按 Publish，等待發布完成。

### 建立家庭
1. 使用 Google 帳號登入 LifeHub。
2. 在「家庭共享空間」輸入家庭名稱。
3. 按「建立家庭空間」。
4. 建立成功後，家庭會出現在家庭清單，建立者角色顯示為「建立者」。

### 邀請家庭成員
1. 選取自己建立的家庭。
2. 按「產生 7 天有效邀請碼」。
3. 複製邀請碼或邀請連結，傳給預定加入者。
4. 邀請碼限使用一次，過期或使用後不能再次兌換。

### 加入家庭
1. 受邀者先使用自己的 Google 帳號登入 LifeHub。
2. 在「使用邀請碼加入」輸入邀請碼；也可開啟邀請連結，系統會預先填入邀請碼。
3. 按「驗證並加入」。
4. 加入成功後，家庭會出現在家庭清單，角色顯示為「一般成員」。

### 權限及資料隔離
- 家庭成員可讀取該家庭的基本資料及成員清單。
- 只有家庭建立者可產生邀請碼。
- 一般成員不能自行提升為建立者，也不能邀請其他人。
- 邀請碼以單次 batch 同時建立成員文件及標記已使用，避免重複兌換。
- 目前尚未開放家庭財務等敏感資料，也尚未實作管理員角色、成員移除、退出家庭與建立者移轉。

## 建議測試順序
1. 建立者登入後，建立一個測試家庭。
2. 確認家庭清單出現新家庭，且角色為建立者。
3. 產生邀請碼，確認可顯示並複製。
4. 使用另一個 Google 帳號登入（建議使用無痕視窗），輸入邀請碼加入。
5. 確認第二個帳號看得到該家庭及成員清單，角色為一般成員。
6. 回到建立者帳號，重新整理後確認成員清單包含兩人。
7. 再次使用同一邀請碼，應顯示已使用或無效。
8. 使用第三個未受邀帳號登入，不應能讀取該家庭或成員資料。

若出現 `permission-denied`，先確認 Firebase Console 已發布最新 `firestore.rules`。不要為了排除錯誤而暫時改成公開讀寫。


## 第五階段：成員與權限管理
發布第五階段規則前，先備份目前 Firestore Rules，再將 GitHub 根目錄新版 `firestore.rules` 完整貼入 Firebase Console 並 Publish。此階段擴充角色為 owner / admin / member。

### 建議測試
1. 建立者將一名成員設為管理員，確認角色更新。
2. 管理員產生邀請碼，並確認可邀請新成員。
3. 管理員移除一般成員；確認該成員的家庭索引同步刪除。
4. 一般成員自行退出家庭；建立者仍可正常讀取家庭。
5. 建立者將建立者身分移轉給另一名成員，確認新舊角色互換。
6. 新建立者可管理家庭；舊建立者不再具有建立者權限。
7. 新建立者刪除測試家庭，確認成員關聯與邀請碼一併清理。
8. Rules Playground 分別模擬一般成員、管理員、非成員對家庭及成員文件的讀寫，確認越權操作遭拒。

注意：家庭刪除採多批次清理，遇到中斷時不要手動刪除家庭根文件；重新登入建立者帳號並重新執行刪除即可清理剩餘資料。
