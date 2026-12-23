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

### 第四階段：家庭共享空間
- 登入者可建立家庭，建立動作以 Firestore batch 同時建立家庭與建立者成員文件
- 家庭建立者可產生 7 天有效、限使用一次的邀請碼
- 其他登入者可使用邀請碼加入家庭
- 家庭成員清單僅允許該家庭成員讀取
- 個人帳號下建立私有 familyRefs 索引，僅本人可讀取
- 家庭根文件、成員文件及邀請碼均由 Firestore Rules 驗證
- 家庭成員角色目前為 owner / member；管理員細分權限及退出/移轉流程留待後續階段
- 家庭財務等敏感資料尚未開放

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

## 第四階段規則發布（必要）
每次修改 GitHub 上的 `firestore.rules`，都必須手動同步到 Firebase Console：
1. Firebase Console → LifeHub 專案 → Firestore Database → Rules。
2. 開啟 GitHub 根目錄的 `firestore.rules`，複製完整內容。
3. 貼入 Rules 編輯器並按 Publish。
4. 等待發布完成後再測試家庭建立及邀請。

GitHub 上的規則檔不會自動同步至 Firebase。

## 資料結構
- `users/{uid}`：本人個人資料。
- `users/{uid}/familyRefs/{familyId}`：本人可見的家庭索引。
- `families/{familyId}`：家庭名稱、建立者及時間。
- `families/{familyId}/members/{uid}`：家庭成員及角色。
- `familyInvites/{code}`：限時、一次性邀請碼。
- `families/{familyId}/transactions/{transactionId}`：家庭收入與支出明細。
- `families/{familyId}/recurringItems/{itemId}`：固定支出週期項目。
- `families/{familyId}/budgets/{YYYY-MM}`：家庭每月總預算與分類預算。

邀請加入時，成員文件與邀請碼核銷透過同一個 batch 提交，Rules 以 `getAfter()` 驗證兩者必須同時成立。邀請碼不應公開張貼；建議只傳送給預定加入的家庭成員。

## 隱私與安全原則
- 個人資料僅本人可存取。
- 家庭資料必須先成為該家庭成員才能讀取。
- 一般成員不能自行建立 owner 身分或替他人加入家庭。
- 邀請碼需登入後才能讀取，且逾期或使用過即不可再次兌換。
- 所有未明確開放的集合預設拒絕存取。


### 第五階段：家庭成員與權限管理
- 家庭角色擴充為 owner / admin / member。
- 建立者可指定或取消管理員、移轉建立者身分。
- 管理員可建立邀請及移除一般成員；不能管理建立者或其他管理員。
- 一般成員及管理員可自行退出；建立者須先移轉身分。
- 建立者可刪除家庭；前端分批清理邀請、成員及個人家庭索引，最後才刪除家庭根文件。
- Firestore Rules 同步限制角色異動、移轉、移除、退出及家庭資料存取。
- 家庭刪除為多批次清理；若中途網路中斷，建立者文件會保留以便重新整理後重試。


### 第六階段：家庭財務（第一版）
- 家庭成員可新增收入與支出記錄，包含金額、分類、日期及備註。
- 依目前選取的家庭隔離收支資料。
- 提供月份篩選、本月收入／支出／結餘摘要。
- 記錄建立者可編輯及刪除自己的記錄；家庭建立者及管理員可管理所有記錄。
- Firestore Rules 驗證成員身分、欄位、金額範圍及建立者欄位，未授權者不可讀寫。
- 第一版不串接銀行、不匯入金融帳戶，也不提供投資建議。


### 第七階段：固定支出管理
- 新增固定支出項目，可設定名稱、金額、分類、月／季／年週期、下次到期日及備註。
- 支援暫停、恢復及刪除；刪除週期項目不會刪除已產生的歷史收支。
- 到期後由家庭成員手動按「產生到期帳目」入帳；一次最多補入 24 個到期週期。
- 使用固定交易文件 ID 與 Firestore transaction 原子更新週期日期，避免重複入帳及並行操作重複建立。
- 週期帳目保留來源項目 ID 與原到期日；一般收支編輯不允許修改來源資訊。
- 家庭刪除時一併清理固定項目。GitHub Pages 為靜態網站，不提供離線背景排程或自動推播；需登入後手動產生到期帳目。


### 第八階段：家庭預算與財務分析（第一版）
- 每個家庭可依月份設定整體月預算及各支出分類預算。
- 預算文件存放於 `families/{familyId}/budgets/{YYYY-MM}`，不同家庭與月份彼此隔離。
- 預算頁顯示當月實際支出、預算上限、剩餘額度及使用比例；達 80% 顯示提醒色，超出預算顯示警示色。
- 分類預算可個別設定；留白或 0 代表不設該分類上限。
- 預算統計只計算已建立於收支明細的支出；固定支出尚未手動產生到期帳目之前，不會重複計入。
- 家庭刪除流程一併清理預算文件。
- Firestore Rules 限制只有家庭成員可讀寫預算，並驗證月份、金額、分類預算欄位及更新者。
- 發布新版 Rules 後，需以不同家庭成員帳號測試讀寫權限及資料隔離。


### 第九階段：財務報表、篩選與備份（第一版）
- 收支明細增加關鍵字、收支類型及日期區間篩選；篩選僅影響畫面顯示，不會修改雲端原始資料。
- 增加年度收入、支出、結餘及逐月彙整報表。
- 支援目前家庭的 JSON 備份，包含收支、固定支出與各月份預算。
- 支援 JSON 還原；匯入前檢查格式、資料欄位及數量上限，已存在的文件 ID 會略過以降低重複匯入風險。
- 還原資料會以執行匯入的登入者作為新建立者，避免將備份內其他使用者的 UID 寫回造成 Firestore Rules 拒絕。
- 備份檔包含家庭財務資訊，應妥善保存，不應公開分享。
- 年度報表依目前已載入的家庭收支明細計算；不會將尚未手動產生入帳的固定支出預先計入。


### 第九階段後續：家庭自訂收支分類
- 每個家庭獨立保存收入／支出分類，支援新增、停用／啟用與排序。
- 停用分類不會刪除既有帳目；編輯歷史帳目時仍可辨識原分類。
- 分類設定存放於 `families/{familyId}/settings/finance`，只有家庭建立者及管理員可修改，家庭成員可讀取。
- 預算分類上限依該家庭的支出分類設定驗證。
- 按鈕、選單及輸入控制項統一使用 LifeHub 主題色與深淺色變數。
- 更新 `firestore.rules` 後，必須手動複製至 Firebase Console 發布。
