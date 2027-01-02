import { GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc, getDoc, setDoc, serverTimestamp, collection,
  getDocs, getDocsFromCache, writeBatch, query, where, deleteDoc, updateDoc, runTransaction
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "../../config/firebase-config.js?v=20270102l";
import { auth as sharedAuth, db as sharedDb } from "./firebase-init.js?v=20270102l";
import { initFoodModule } from "./food.js?v=20270102l";
import {
  loadSharedProfile, loadSharedFamilies, loadSharedMembers,
  clearSharedCache, invalidateFamilies, invalidateMembers, updateCachedProfileName,
} from "./shared-data.js?v=20270102l";
import { monthRange, yearRange, nextDay, rangeCovered, mergeById } from "./range-utils.js?v=20270102l";
import { shiftMonth, buildMonthlyReportData, renderMonthlyReportData } from "./monthly-report.js?v=20270102l";
import { isAccountAsset, isCashAccount, isCardLiability, paymentLabel, txTypeLabel } from "./account-link.js?v=20270102l";


const $ = id => document.getElementById(id);

const requiredKeys = ["apiKey", "authDomain", "projectId", "appId"];
const configReady = !!firebaseConfig && requiredKeys.every(key =>
  typeof firebaseConfig[key] === "string" && firebaseConfig[key].trim() && !firebaseConfig[key].includes("YOUR_")
);
let auth = null, db = null, activeUser = null, activeFamilyId = null, activeRole = null, families = [], activeMembers = new Map(), profileDisplayName = "", transactions = [], loadedTxRanges = [], recurringItems = [], currentBudget = null, editingTransactionId = null, editingRecurringId = null, financeAccounts = [];
const foodModule = initFoodModule();
// 本機快取先渲染、背景抓到不同資料時，重新載入家庭與成員顯示
window.addEventListener("lifehub:shared-refreshed", (event) => {
  if (!activeUser) return;
  const kind = event.detail?.kind;
  if (kind === "families") loadFamilies(activeUser);
  else if (kind === "members" && activeFamilyId) selectFamily(activeFamilyId);
});
/* 天氣模組由 index.html 獨立載入，不等 Firebase SDK */
const defaultCategories={income:["薪資","獎金","投資收益","其他收入"],expense:["餐飲","交通","居住","家庭用品","醫療","教育","娛樂","其他支出"]};
let categorySettings={incomeCategories:[...defaultCategories.income],expenseCategories:[...defaultCategories.expense],disabledIncomeCategories:[],disabledExpenseCategories:[]};
let budgetCategories=[...defaultCategories.expense];
const loaderSeq={profile:0,families:0,categories:0,transactions:0,recurring:0,budget:0};
const nextLoaderSeq=key=>++loaderSeq[key];
const isCurrentLoader=(key,seq)=>loaderSeq[key]===seq;
// 建立者／負責人名稱以 uid 對照目前家庭成員的最新名稱顯示，資料裡的 *Name 快照只作
// 成員已離開家庭時的備援；這樣改名後舊資料不用逐筆改寫也會顯示新名稱。
function memberDisplayName(uid,fallback=""){const m=uid?activeMembers.get(uid):null;return (m&&typeof m.displayName==="string"&&m.displayName.trim())?m.displayName:(fallback||"");}
// 把個人資料名稱同步到各家庭的 members/{uid}（成員清單與建立者顯示的來源）。
// 回傳同步失敗的家庭數；已不是成員的家庭（讀不到成員文件）直接略過不算失敗。
async function syncOwnMemberName(user,displayName,familyIds){
  const results=await Promise.allSettled(familyIds.map(async familyId=>{
    const ref=doc(db,"families",familyId,"members",user.uid);
    let snap;
    try{snap=await getDoc(ref);}catch(error){if(error.code==="permission-denied")return;throw error;}
    if(snap.exists()&&snap.data().displayName!==displayName)await updateDoc(ref,{displayName});
  }));
  return results.filter(r=>r.status==="rejected").length;
}

function categoryField(type){return type==="income"?"incomeCategories":"expenseCategories";}
function disabledCategoryField(type){return type==="income"?"disabledIncomeCategories":"disabledExpenseCategories";}
function activeCategories(type){const all=categorySettings[categoryField(type)]||defaultCategories[type];const disabled=new Set(categorySettings[disabledCategoryField(type)]||[]);return all.filter(name=>!disabled.has(name));}
function renderTransactionCategoryOptions(preferred){
 const select=$("transactionCategory");
 if(["cardPayment","transfer"].includes($("transactionType").value)){select.replaceChildren();const option=document.createElement("option");const v=$("transactionType").value==="transfer"?"帳戶轉移":"繳卡費";option.value=v;option.textContent=v;select.append(option);select.value=v;return;}
 const type=$("transactionType").value==="income"?"income":"expense",current=preferred??select.value,available=activeCategories(type);select.replaceChildren();
 available.forEach(name=>{const option=document.createElement("option");option.value=name;option.textContent=name;select.append(option);});
 if(current&&!available.includes(current)){const option=document.createElement("option");option.value=current;option.textContent=current+"（歷史分類／已停用）";select.append(option);select.value=current;}
 else if(current&&available.includes(current))select.value=current;
 if(!select.value&&available.length)select.value=available[0];
}

// ── 帳戶連動：帳戶選單依付款方式篩選，預設帳戶記憶 ──
const accountName=id=>financeAccounts.find(a=>a.id===id)?.name||"";
async function loadFinanceAccounts(){
 if(!activeFamilyId||!activeUser)return;
 try{const snap=await getDocs(collection(db,"families",activeFamilyId,"assets"));financeAccounts=snap.docs.map(d=>({id:d.id,...d.data()}));}
 catch(e){console.warn("載入帳戶清單失敗",e);financeAccounts=[];}
 refreshAccountOptions();
}
function fillAccountSelect(select,assets,preferred,emptyText){
 const current=preferred??select.value;select.replaceChildren();
 const none=document.createElement("option");none.value="";none.textContent=emptyText;select.append(none);
 assets.forEach(a=>{const o=document.createElement("option");o.value=a.id;o.textContent=a.name+"（"+a.category+"）";select.append(o);});
 if(current&&assets.some(a=>a.id===current))select.value=current;
 else if(assets.length===1)select.value=assets[0].id;
}
function refreshAccountOptions(preferred={}){
 const type=$("transactionType").value,pay=$("transactionPaymentMethod").value;
 const accounts=financeAccounts.filter(isAccountAsset),cash=accounts.filter(isCashAccount),cards=financeAccounts.filter(isCardLiability);
 const stocks=financeAccounts.filter(a=>a.kind==="asset"&&a.category==="股票／基金");
 $("transactionPaymentMethodField").hidden=(type==="transfer"||type==="cardPayment");
 $("transactionAccountField").hidden=(type==="transfer");
 $("transactionFromAccountField").hidden=type!=="transfer";
 $("transactionToAccountField").hidden=type!=="transfer";
 $("transactionCardAccountField").hidden=!(type==="cardPayment"||(type!=="transfer"&&pay==="card"));
 const saved=localStorage.getItem("lifehub-default-account")||"";
 if(type==="cardPayment")fillAccountSelect($("transactionAccount"),accounts,preferred.accountId??saved,"不連動（不扣帳戶）");
 else if(pay==="cash")fillAccountSelect($("transactionAccount"),cash,preferred.accountId??localStorage.getItem("lifehub-default-cash")??"","不連動（先在資產新增現金錢包）");
 else if(pay==="card")fillAccountSelect($("transactionAccount"),[],"","信用卡不扣帳戶");
 else fillAccountSelect($("transactionAccount"),accounts,preferred.accountId??saved,"不連動（不扣帳戶）");
 $("transactionAccountField").hidden=(type==="transfer"||pay==="card"&&type!=="cardPayment");
 fillAccountSelect($("transactionCardAccount"),cards,preferred.cardAccountId??(pay==="card"?preferred.accountId:undefined)??localStorage.getItem("lifehub-default-card")??"","不連動（先在資產新增信用卡未繳）");
 fillAccountSelect($("transactionFromAccount"),[...accounts,...stocks],preferred.fromAccountId??saved,"選擇來源帳戶");
 fillAccountSelect($("transactionToAccount"),[...accounts,...stocks,...cards],preferred.toAccountId??"","選擇目的帳戶");
}
// 首次連動某帳戶時，以目前金額為起始餘額、記帳日期為起始日寫回資產
async function ensureOpening(assetId,dateStr){
 const a=financeAccounts.find(x=>x.id===assetId);
 if(!a||a.openingDate)return;
 const openingDate=(dateStr||"").slice(0,10);
 try{await updateDoc(doc(db,"families",activeFamilyId,"assets",assetId),{openingBalance:Number(a.amount)||0,openingDate,updatedBy:activeUser.uid,updatedAt:serverTimestamp()});a.openingBalance=Number(a.amount)||0;a.openingDate=openingDate;}
 catch(e){console.warn("寫入起始餘額失敗（Rules 未發布新版？）",e);}
}
function txAccountFields(){
 const type=$("transactionType").value,pay=$("transactionPaymentMethod").value;
 if(type==="transfer")return{paymentMethod:"transfer",accountId:"",fromAccountId:$("transactionFromAccount").value,toAccountId:$("transactionToAccount").value,cardAccountId:""};
 if(type==="cardPayment")return{paymentMethod:"transfer",accountId:$("transactionAccount").value,fromAccountId:"",toAccountId:"",cardAccountId:$("transactionCardAccount").value};
 if(pay==="card")return{paymentMethod:"card",accountId:$("transactionCardAccount").value,fromAccountId:"",toAccountId:"",cardAccountId:""};
 return{paymentMethod:pay,accountId:$("transactionAccount").value,fromAccountId:"",toAccountId:"",cardAccountId:""};
}
async function loadCategorySettings(familyId){
  const seq=nextLoaderSeq("categories"),user=activeUser;
  const defaults={incomeCategories:[...defaultCategories.income],expenseCategories:[...defaultCategories.expense],disabledIncomeCategories:[],disabledExpenseCategories:[]};
  const ref=doc(db,"families",familyId,"settings","finance");
  try{
    const snap=await getDoc(ref);
    if(!isCurrentLoader("categories",seq)||activeFamilyId!==familyId||activeUser?.uid!==user?.uid)return;
    if(snap.exists()){const data=snap.data();for(const key of Object.keys(defaults))if(Array.isArray(data[key]))defaults[key]=data[key].filter(x=>typeof x==="string").slice(0,30);}
    else if(["owner","admin"].includes(activeRole))await setDoc(ref,{...defaults,updatedBy:activeUser.uid,updatedAt:serverTimestamp()});
  }catch(error){
    if(!isCurrentLoader("categories",seq)||activeFamilyId!==familyId||activeUser?.uid!==user?.uid)return;
    console.error("讀取家庭分類設定失敗",error);$("categoryManagerMessage").textContent="分類設定讀取失敗，暫時使用預設分類："+(error.code||error.message||"未知錯誤");
  }
  if(!isCurrentLoader("categories",seq)||activeFamilyId!==familyId||activeUser?.uid!==user?.uid)return;
  categorySettings=defaults;budgetCategories=[...categorySettings.expenseCategories];
  renderTransactionCategoryOptions();renderBudgetCategoryInputs();renderCategoryManager();
}
async function saveCategorySettings(next){
 if(!activeFamilyId||!activeUser||!["owner","admin"].includes(activeRole))throw new Error("只有家庭建立者或管理員可以修改共用分類。");
 const normalized={};for(const key of ["incomeCategories","expenseCategories","disabledIncomeCategories","disabledExpenseCategories"])normalized[key]=Array.isArray(next[key])?next[key].slice(0,30):[];
 await setDoc(doc(db,"families",activeFamilyId,"settings","finance"),{...normalized,updatedBy:activeUser.uid,updatedAt:serverTimestamp()});
 categorySettings=normalized;budgetCategories=[...categorySettings.expenseCategories];renderTransactionCategoryOptions();renderBudgetCategoryInputs();$("budgetCategoryInputs").querySelectorAll("input").forEach(input=>input.value=currentBudget?.categoryLimits?.[input.dataset.budgetCategory]??"");renderCategoryManager();
}
function renderCategoryManager(){
 const host=$("categoryManagerList");if(!host)return;host.replaceChildren();
 const type=$("categoryManagerType")?.value||"expense",field=categoryField(type),disabledField=disabledCategoryField(type),all=categorySettings[field]||[],disabled=new Set(categorySettings[disabledField]||[]),canManage=["owner","admin"].includes(activeRole);
 $("categoryManagerRole").textContent=canManage?"可管理分類":"唯讀";$("addCategoryButton").disabled=!canManage;
 all.forEach((name,index)=>{const row=document.createElement("div");row.className="category-manager-row";const title=document.createElement("strong");title.textContent=name+(disabled.has(name)?"（已停用）":"");const actions=document.createElement("div");actions.className="category-manager-actions";
 const makeAction=(label,fn,off=false)=>{const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent=label;b.disabled=!canManage||off;b.addEventListener("click",fn);actions.append(b);};
 makeAction("上移",async()=>{const a=[...all];[a[index-1],a[index]]=[a[index],a[index-1]];try{await saveCategorySettings({...categorySettings,[field]:a});}catch(e){$("categoryManagerMessage").textContent="排序更新失敗："+(e.code||e.message);}},index===0);
 makeAction("下移",async()=>{const a=[...all];[a[index+1],a[index]]=[a[index],a[index+1]];try{await saveCategorySettings({...categorySettings,[field]:a});}catch(e){$("categoryManagerMessage").textContent="排序更新失敗："+(e.code||e.message);}},index===all.length-1);
 makeAction(disabled.has(name)?"啟用":"停用",async()=>{try{const a=disabled.has(name)?categorySettings[disabledField].filter(x=>x!==name):[...categorySettings[disabledField],name];await saveCategorySettings({...categorySettings,[disabledField]:a});$("categoryManagerMessage").textContent="分類狀態已更新。";}catch(e){$("categoryManagerMessage").textContent="更新失敗："+(e.code||e.message);}});
 makeAction("改名",()=>{
  const input=document.createElement("input");input.type="text";input.maxLength=20;input.value=name;input.className="category-rename-input";input.setAttribute("aria-label","新分類名稱");
  const save=document.createElement("button");save.type="button";save.className="primary";save.textContent="儲存";
  const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="取消";
  title.replaceWith(input);actions.replaceChildren(save,cancel);input.focus();input.select();
  cancel.addEventListener("click",renderCategoryManager);
  save.addEventListener("click",async()=>{save.disabled=true;cancel.disabled=true;await renameCategory(type,name,input.value.trim());});
  input.addEventListener("keydown",e=>{if(e.key==="Enter")save.click();if(e.key==="Escape")renderCategoryManager();});
 });
 makeAction("移除",()=>removeCategory(type,name),all.length<=1);
 row.append(title,actions);host.append(row);});
 if(!all.length)host.textContent="尚無分類，請新增分類。";
}
async function addCategory(){
 const type=$("categoryManagerType").value,name=$("newCategoryName").value.trim(),field=categoryField(type),all=categorySettings[field]||[];
 if(!["owner","admin"].includes(activeRole))return;
 if(!name||name.length>20){$("categoryManagerMessage").textContent="分類名稱請輸入 1 至 20 個字元。";return;}
 if(all.some(x=>x.toLocaleLowerCase()===name.toLocaleLowerCase())){$("categoryManagerMessage").textContent="此分類已存在。";return;}
 if(all.length>=30){$("categoryManagerMessage").textContent="每種收支類型最多 30 個分類。";return;}
 try{await saveCategorySettings({...categorySettings,[field]:[...all,name]});$("newCategoryName").value="";$("categoryManagerMessage").textContent="已新增「"+name+"」。";}catch(e){$("categoryManagerMessage").textContent="新增失敗："+(e.code||e.message||"未知錯誤")+"。請確認最新版 Firestore Rules 已發布。";}
}


// 分類改名／移除同步策略：先批次更新交易、固定支出、所有月份預算，最後才更新分類設定。
// 中途失敗時舊分類仍在清單中，使用者可直接重按改名/移除重試（已更新的資料不會重複處理）。
async function commitInChunks(ops){
 for(let i=0;i<ops.length;i+=400){const batch=writeBatch(db);ops.slice(i,i+400).forEach(op=>op(batch));await batch.commit();}
}
async function renameCategory(type,oldName,newName){
 const msg=$("categoryManagerMessage"),field=categoryField(type),disabledField=disabledCategoryField(type),all=categorySettings[field]||[];
 if(!["owner","admin"].includes(activeRole)){msg.textContent="只有家庭建立者或管理員可以修改分類。";return;}
 if(!newName||newName.length>20){msg.textContent="分類名稱請輸入 1 至 20 個字元。";return;}
 if(newName===oldName){renderCategoryManager();return;}
 if(all.some(x=>x!==oldName&&x.toLocaleLowerCase()===newName.toLocaleLowerCase())){msg.textContent="此分類已存在，不能改成重複名稱。";return;}
 msg.textContent="正在同步改名（交易／固定支出／預算）…";
 try{
  const familyId=activeFamilyId,ops=[];let txCount=0,recCount=0,budgetCount=0;
  const txSnap=await getDocs(query(collection(db,"families",familyId,"transactions"),where("type","==",type),where("category","==",oldName)));
  txSnap.forEach(d=>{ops.push(b=>b.update(d.ref,{category:newName,updatedAt:serverTimestamp()}));txCount++;});
  const recSnap=await getDocs(query(collection(db,"families",familyId,"recurringItems"),where("category","==",oldName)));
  recSnap.forEach(d=>{if(d.data().type===type){ops.push(b=>b.update(d.ref,{category:newName,updatedAt:serverTimestamp()}));recCount++;}});
  if(type==="expense"){
   const budgetSnap=await getDocs(collection(db,"families",familyId,"budgets"));
   budgetSnap.forEach(d=>{const limits=d.data().categoryLimits||{};if(oldName in limits){const next={...limits};next[newName]=next[oldName];delete next[oldName];ops.push(b=>b.update(d.ref,{categoryLimits:next,updatedBy:activeUser.uid,updatedAt:serverTimestamp()}));budgetCount++;}});
  }
  await commitInChunks(ops);
  // 資料都改完才更新設定（分類清單＋停用清單）
  await saveCategorySettings({...categorySettings,[field]:all.map(x=>x===oldName?newName:x),[disabledField]:(categorySettings[disabledField]||[]).map(x=>x===oldName?newName:x)});
  // 本機狀態同步：交易、固定支出、目前預算、篩選與報表即時反映
  transactions.forEach(t=>{if(t.type===type&&t.category===oldName)t.category=newName;});
  recurringItems.forEach(r=>{if(r.type===type&&r.category===oldName)r.category=newName;});
  if(type==="expense"&&currentBudget?.categoryLimits&&oldName in currentBudget.categoryLimits){currentBudget.categoryLimits[newName]=currentBudget.categoryLimits[oldName];delete currentBudget.categoryLimits[oldName];}
  $("budgetCategoryInputs").querySelectorAll("input").forEach(input=>input.value=currentBudget?.categoryLimits?.[input.dataset.budgetCategory]??"");
  renderTransactions();renderRecurringItems();
  const month=$("financeMonth").value||localMonthValue();
  renderBudget(month,transactions.filter(item=>(item.date||"").startsWith(month)&&item.type==="expense"));
  msg.textContent="已改名為「"+newName+"」，同步交易 "+txCount+" 筆、固定支出 "+recCount+" 筆"+(type==="expense"?"、預算 "+budgetCount+" 個月份":"")+"。";
 }catch(e){
  console.error("分類改名失敗",e);renderCategoryManager();
  msg.textContent="改名未完成："+(e.code||e.message||"未知錯誤")+"。舊分類仍保留，可再按一次改名重試；請確認最新版 Firestore Rules 已發布。";
 }
}
async function removeCategory(type,name){
 const msg=$("categoryManagerMessage"),field=categoryField(type),disabledField=disabledCategoryField(type),all=categorySettings[field]||[];
 if(!["owner","admin"].includes(activeRole)){msg.textContent="只有家庭建立者或管理員可以修改分類。";return;}
 if(all.length<=1){msg.textContent="至少要保留 1 個分類，不能全部移除。";return;}
 const budgetNote=type==="expense"?"家庭月預算中此分類的上限也會一併移除。":"";
 if(!confirm("確定移除分類「"+name+"」？\n移除後記帳選單不再出現；既有交易保留原分類名稱顯示（歷史不改）。"+budgetNote))return;
 msg.textContent="正在移除分類…";
 try{
  let budgetCount=0;
  if(type==="expense"){
   const ops=[];const budgetSnap=await getDocs(collection(db,"families",activeFamilyId,"budgets"));
   budgetSnap.forEach(d=>{const limits=d.data().categoryLimits||{};if(name in limits){const next={...limits};delete next[name];ops.push(b=>b.update(d.ref,{categoryLimits:next,updatedBy:activeUser.uid,updatedAt:serverTimestamp()}));budgetCount++;}});
   await commitInChunks(ops);
  }
  await saveCategorySettings({...categorySettings,[field]:all.filter(x=>x!==name),[disabledField]:(categorySettings[disabledField]||[]).filter(x=>x!==name)});
  if(type==="expense"&&currentBudget?.categoryLimits)delete currentBudget.categoryLimits[name];
  $("budgetCategoryInputs").querySelectorAll("input").forEach(input=>input.value=currentBudget?.categoryLimits?.[input.dataset.budgetCategory]??"");
  renderTransactions();
  const month=$("financeMonth").value||localMonthValue();
  renderBudget(month,transactions.filter(item=>(item.date||"").startsWith(month)&&item.type==="expense"));
  msg.textContent="已移除分類「"+name+"」"+(type==="expense"?"，並清除 "+budgetCount+" 個月份的預算上限":"")+"；既有交易保留原分類名稱。";
 }catch(e){
  console.error("分類移除失敗",e);renderCategoryManager();
  msg.textContent="移除未完成："+(e.code||e.message||"未知錯誤")+"。可再按一次移除重試；請確認最新版 Firestore Rules 已發布。";
 }
}

function message(id, text, error = false) {
  const el = $(id); el.textContent = text; el.classList.toggle("error", error);
}
function setBusy(button, busy, label) {
  button.disabled = busy;
  if (busy) { button.dataset.originalLabel = button.textContent; button.textContent = label; }
  else { button.textContent = button.dataset.originalLabel || button.textContent; }
}
function setProfileMessage(text, error = false) { message("profileMessage", text, error); }
function setFamilyMessage(text, error = false) { message("familyMessage", text, error); }
function makeCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(12); crypto.getRandomValues(bytes);
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
}

function clearSignedOutDom(){
  Object.keys(loaderSeq).forEach(key=>loaderSeq[key]++);
  familySelectionRequest++;
  activeFamilyId=null;activeRole=null;families=[];activeMembers.clear();profileDisplayName="";transactions=[];loadedTxRanges=[];recurringItems=[];currentBudget=null;clearSharedCache();
  editingTransactionId=null;editingRecurringId=null;
  categorySettings={incomeCategories:[...defaultCategories.income],expenseCategories:[...defaultCategories.expense],disabledIncomeCategories:[],disabledExpenseCategories:[]};
  budgetCategories=[...defaultCategories.expense];
  ["accountModal","financeModal","transactionEditModal"].forEach(id=>{$(id).hidden=true;});
  document.body.classList.remove("modal-open");
  $("accountMenuToggle").setAttribute("aria-expanded","false");
  $("profileName").value="";$("profileEmail").textContent="—";$("profileUid").textContent="";$("profileAvatar").textContent="U";
  setProfileMessage("登入後載入個人資料。");
  $("familyList").replaceChildren();$("familyDetail").hidden=true;$("memberList").replaceChildren();
  $("activeFamilyName").textContent="—";$("activeFamilyRole").textContent="—";$("financeFamilyName").textContent="—";
  $("familyNameInput").value="";$("inviteCodeInput").value="";$("inviteResult").replaceChildren();
  setFamilyMessage("登入後可建立或加入家庭。");
  ["homeFinanceIncome","homeFinanceExpense","homeFinanceBalance"].forEach(id=>$(id).textContent="NT$ 0");
  resetTransactionForm();
  $("transactionSearch").value="";$("transactionFilterType").value="all";$("transactionFilterCategory").value="all";
  ["transactionDateFrom","transactionDateTo","transactionAmountMin","transactionAmountMax"].forEach(id=>$(id).value="");
  $("filterResultCount").textContent="";$("transactionCount").textContent="0 筆";
  $("transactionList").innerHTML='<tr><td colspan="6">請先選取家庭。</td></tr>';
  $("recurringList").textContent="尚無固定支出項目。";$("recurringCount").textContent="0 項";
  $("incomeCategoryList").textContent="尚無收入資料。";$("expenseLegend").textContent="尚無支出資料。";
  $("expensePieChart").style.background="var(--line)";$("expensePieChart").style.backgroundImage="none";
  $("expensePieChart").setAttribute("aria-label","尚無支出資料");
  $("monthlyBudgetInput").value="";$("budgetMessage").textContent="";
  $("budgetOverview").innerHTML='<p class="muted">選取家庭後載入預算。</p>';
  $("annualReportSummary").replaceChildren();$("annualReportChart").replaceChildren();
  $("annualReportRatio").replaceChildren();$("annualReportRatioText").textContent="";$("annualReportMonths").replaceChildren();
  renderTransactionCategoryOptions();renderBudgetCategoryInputs();renderCategoryManager();
  foodModule.reset();
}

async function loadProfile(user) {
  const seq=nextLoaderSeq("profile");
  $("accountMenuToggle").hidden = !user;
  $("accountModal").hidden = true;
  $("accountMenu").hidden = false;
  $("accountMenuToggle").setAttribute("aria-expanded","false");
  $("profileSection").hidden = !user;
  $("familySection").hidden = !user;
  $("saveProfileButton").disabled = !user;
  if (!user) { clearSignedOutDom(); return; }
  $("profileName").value = user.displayName || "";
  $("profileEmail").textContent = user.email || "未提供電子郵件";
  $("profileUid").textContent = user.uid;
  $("profileAvatar").textContent = (user.displayName || user.email || "U").trim().charAt(0).toUpperCase();
  message("profileMessage", "正在讀取個人資料…");
  const familiesPromise = loadFamilies(user); // 與個人資料平行，不互相等
  try {
    const profile = await loadSharedProfile(user.uid);
    if (!isCurrentLoader("profile",seq) || activeUser?.uid !== user.uid) return;
    if (profile.exists) {
      profileDisplayName = profile.displayName;
      $("profileName").value = profileDisplayName || (user.displayName || "");
      setProfileMessage("個人資料已從雲端載入。");
    } else { profileDisplayName = ""; setProfileMessage("尚未建立 LifeHub 個人資料。確認名稱後，按「儲存個人資料」即可建立。"); }
  } catch (error) {
    if (!isCurrentLoader("profile",seq) || activeUser?.uid !== user.uid) return;
    console.error("讀取個人資料失敗", error);
    setProfileMessage("讀取失敗：" + (error.code || error.message || "未知錯誤") + "。請確認 Firestore Rules。", true);
  }
  await familiesPromise;
  // 個人資料若比家庭清單晚到，補做一次成員名稱同步
  if (profileDisplayName && families.length && activeUser?.uid === user.uid) {
    await syncOwnMemberName(user, profileDisplayName, families.map(f => f.id));
    invalidateMembers();
  }
}

async function loadFamilies(user, { force = false } = {}) {
  const seq=nextLoaderSeq("families");
  $("familyList").textContent = "正在載入家庭清單…";
  $("familyDetail").hidden = true;
  try {
    families = await loadSharedFamilies(user.uid, { force });
    if (!isCurrentLoader("families",seq) || activeUser?.uid !== user.uid) return;
    renderFamilies();
    // 自我修復：舊版改名只更新個人資料、各家庭成員文件仍是舊名，這裡補同步一次。
    if (profileDisplayName && families.length) await syncOwnMemberName(user, profileDisplayName, families.map(f => f.id));
    invalidateMembers(); // 同步可能改了成員文件，丟棄其他模組先抓的成員快取
    if (!isCurrentLoader("families",seq) || activeUser?.uid !== user.uid) return;
    if (!families.length) { activeFamilyId=null; activeRole=null; activeMembers.clear(); foodModule.reset(); $("familyList").textContent = "目前尚未加入任何家庭。你可以建立家庭，或輸入邀請碼加入。"; $("financeModal").hidden = true; transactions = []; loadedTxRanges = []; recurringItems = []; $("homeFinanceIncome").textContent="NT$ 0"; $("homeFinanceExpense").textContent="NT$ 0"; $("homeFinanceBalance").textContent="NT$ 0"; }
    const preferred = localStorage.getItem("lifehub-active-family");
    const selected = families.find(f => f.id === preferred) || families[0];
    if (selected && isCurrentLoader("families",seq)) await selectFamily(selected.id);
  } catch (error) {
    if (!isCurrentLoader("families",seq) || activeUser?.uid !== user.uid) return;
    console.error("載入家庭清單失敗", error);
    $("familyList").textContent = "家庭清單載入失敗：" + (error.code || error.message || "未知錯誤");
  }
}

function renderFamilies() {
  const host = $("familyList"); host.replaceChildren();
  families.forEach(family => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "family-chip";
    button.textContent = family.name || "未命名家庭";
    button.addEventListener("click", () => selectFamily(family.id));
    host.append(button);
  });
}

let familySelectionRequest=0;
async function selectFamily(familyId) {
  const user = activeUser; if (!user) return;
  const family = families.find(f => f.id === familyId); if (!family) return;
  const requestId=++familySelectionRequest;
  try {
    const members = await loadSharedMembers(familyId);
    if (activeUser?.uid !== user.uid || requestId!==familySelectionRequest) return;
    const ownMember = members.find(m => m.uid === user.uid);
    if (!ownMember) throw new Error("找不到目前帳號的家庭成員權限文件。");
    activeFamilyId = familyId;
    activeRole = ownMember.role || "member";
    activeMembers = new Map(members.map(m => [m.uid, m]));
    transactions=[];loadedTxRanges=[];recurringItems=[];currentBudget=null;
    $("homeFinanceIncome").textContent="NT$ 0";$("homeFinanceExpense").textContent="NT$ 0";$("homeFinanceBalance").textContent="NT$ 0";
    $("transactionList").textContent="正在載入本月收支…";$("recurringList").textContent="開啟記帳後載入固定項目。";$("budgetOverview").innerHTML='<p class="muted">開啟記帳後載入預算。</p>';
    localStorage.setItem("lifehub-active-family", familyId);
    $("familyDetail").hidden = false;
    $("activeFamilyName").textContent = family.name || "家庭空間";
    $("activeFamilyRole").textContent = ({owner:"建立者",admin:"管理員",member:"一般成員"})[activeRole] || "一般成員";
    $("inviteTools").hidden = !["owner","admin"].includes(activeRole);
    $("familyAdminTools").hidden = false;
    $("leaveFamilyButton").hidden = activeRole === "owner";
    $("deleteFamilyButton").hidden = activeRole !== "owner";
    $("inviteResult").textContent = "";
    $("financeFamilyName").textContent = family.name || "家庭空間";
    const list = $("memberList"); list.replaceChildren();
    members.forEach(m => {
      const memberDoc = { id: m.uid };
      const item = document.createElement("div"); item.className = "member-item";
      const identity = document.createElement("div");
      const strong = document.createElement("strong"); strong.textContent = m.displayName || m.email || "LifeHub 成員";
      const small = document.createElement("small"); small.textContent = m.email || m.uid;
      identity.append(strong, small);
      const actions = document.createElement("div"); actions.className = "member-actions";
      const role = document.createElement("span"); role.className = "tag";
      role.textContent = ({owner:"建立者",admin:"管理員",member:"成員"})[m.role] || "成員";
      actions.append(role);
      if (activeRole === "owner" && memberDoc.id !== user.uid) {
        const roleBtn = document.createElement("button");
        roleBtn.type = "button"; roleBtn.className = "text-button";
        roleBtn.textContent = m.role === "admin" ? "改為成員" : "設為管理員";
        roleBtn.addEventListener("click", () => changeMemberRole(memberDoc.id, m.role === "admin" ? "member" : "admin"));
        actions.append(roleBtn);
        const transferBtn = document.createElement("button");
        transferBtn.type = "button"; transferBtn.className = "text-button";
        transferBtn.textContent = "移轉建立者";
        transferBtn.addEventListener("click", () => transferOwnership(memberDoc.id, m.displayName || m.email || "此成員"));
        actions.append(transferBtn);
      }
      if (memberDoc.id !== user.uid && m.role !== "owner" &&
          (activeRole === "owner" || (activeRole === "admin" && m.role === "member"))) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button"; removeBtn.className = "text-button danger-text";
        removeBtn.textContent = "移除";
        removeBtn.addEventListener("click", () => removeMember(memberDoc.id, m.displayName || m.email || "此成員"));
        actions.append(removeBtn);
      }
      item.append(identity, actions); list.append(item);
    });
    await loadRecurringItems(familyId);
    await autoGenerateDueRecurring(familyId);
    await loadTransactions(familyId);
    await loadBudget(familyId);
  } catch (error) {
    console.error("讀取家庭空間失敗", error);
    setFamilyMessage("無法讀取家庭空間：" + (error.code || error.message || "未知錯誤"), true);
  }
}

// 其他成員改名後，重新抓成員清單讓建立者顯示跟上（開記帳模組時呼叫）。
async function refreshActiveMembers() {
  if (!activeUser || !activeFamilyId) return;
  const familyId = activeFamilyId, uid = activeUser.uid;
  try {
    const members = await loadSharedMembers(familyId, { force: true });
    if (activeFamilyId === familyId && activeUser?.uid === uid)
      activeMembers = new Map(members.map(m => [m.uid, m]));
  } catch (error) { console.warn("重新載入家庭成員名稱失敗", error); }
}
async function refreshCurrentFamily() {
  if (!activeUser) return;
  invalidateMembers(activeFamilyId);
  await loadFamilies(activeUser, { force: true });
}

async function changeMemberRole(memberUid, nextRole) {
  if (activeRole !== "owner" || !["admin","member"].includes(nextRole)) return;
  if (!confirm(nextRole === "admin" ? "確定將此成員設為管理員？" : "確定取消此成員的管理員權限？")) return;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "families", activeFamilyId, "members", memberUid), { role: nextRole });
    batch.update(doc(db, "users", memberUid, "familyRefs", activeFamilyId), { role: nextRole });
    await batch.commit();
    setFamilyMessage("成員角色已更新。");
    await refreshCurrentFamily();
  } catch (error) {
    console.error("變更成員角色失敗", error);
    setFamilyMessage("角色更新失敗：" + (error.code || error.message || "未知錯誤"), true);
  }
}

async function removeMember(memberUid, displayName) {
  if (!activeFamilyId || !["owner","admin"].includes(activeRole)) return;
  if (!confirm("確定將「" + displayName + "」移出此家庭？")) return;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "families", activeFamilyId, "members", memberUid));
    batch.delete(doc(db, "users", memberUid, "familyRefs", activeFamilyId));
    await batch.commit();
    setFamilyMessage("已移除此家庭成員。");
    await refreshCurrentFamily();
  } catch (error) {
    console.error("移除成員失敗", error);
    setFamilyMessage("移除失敗：" + (error.code || error.message || "未知錯誤"), true);
  }
}

async function leaveFamily() {
  if (!activeUser || !activeFamilyId || activeRole === "owner") return;
  if (!confirm("退出後將無法再讀取此家庭資料，確定退出？")) return;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "families", activeFamilyId, "members", activeUser.uid));
    batch.delete(doc(db, "users", activeUser.uid, "familyRefs", activeFamilyId));
    await batch.commit();
    localStorage.removeItem("lifehub-active-family");
    activeFamilyId = null; activeRole = null;
    setFamilyMessage("已退出家庭。");
    await refreshCurrentFamily();
  } catch (error) {
    console.error("退出家庭失敗", error);
    setFamilyMessage("退出失敗：" + (error.code || error.message || "未知錯誤"), true);
  }
}

async function transferOwnership(newOwnerUid, newOwnerName) {
  if (!activeUser || activeRole !== "owner" || !activeFamilyId) return;
  if (!confirm("確定將「" + newOwnerName + "」設為新建立者？移轉後你將成為一般成員。")) return;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "families", activeFamilyId), { ownerUid: newOwnerUid, updatedAt: serverTimestamp() });
    batch.update(doc(db, "families", activeFamilyId, "members", activeUser.uid), { role: "member" });
    batch.update(doc(db, "families", activeFamilyId, "members", newOwnerUid), { role: "owner" });
    batch.update(doc(db, "users", activeUser.uid, "familyRefs", activeFamilyId), { role: "member" });
    batch.update(doc(db, "users", newOwnerUid, "familyRefs", activeFamilyId), { role: "owner" });
    await batch.commit();
    setFamilyMessage("建立者已成功移轉。");
    await refreshCurrentFamily();
  } catch (error) {
    console.error("移轉建立者失敗", error);
    setFamilyMessage("移轉失敗：" + (error.code || error.message || "未知錯誤"), true);
  }
}

async function deleteFamily() {
  if (!activeUser || activeRole !== "owner" || !activeFamilyId) return;
  const familyId = activeFamilyId;
  if (!confirm("此操作會刪除家庭、所有成員關聯及邀請碼，無法復原。確定繼續？")) return;
  const button = $("deleteFamilyButton"); setBusy(button, true, "清理中…");
  try {
    const extraNames=["notes","assets","vehicles","vehicleMaintenance","tasks","shoppingItems","savingsGoals"];
    const [membersSnap, invitesSnap, transactionsSnap, recurringSnap, budgetsSnap, settingsSnap, foodPlacesSnap, foodHistorySnap, foodSessionsSnap, ...extraSnaps] = await Promise.all([
      getDocs(collection(db, "families", familyId, "members")),
      getDocs(query(collection(db, "familyInvites"), where("familyId", "==", familyId))),
      getDocs(collection(db, "families", familyId, "transactions")),
      getDocs(collection(db, "families", familyId, "recurringItems")),
      getDocs(collection(db, "families", familyId, "budgets")),
      getDocs(collection(db, "families", familyId, "settings")),
      getDocs(collection(db, "families", familyId, "foodPlaces")),
      getDocs(collection(db, "families", familyId, "foodHistory")),
      getDocs(collection(db, "families", familyId, "foodSessions")),
      ...extraNames.map(name => getDocs(collection(db, "families", familyId, name)))
    ]);
    const foodVoteSnaps = await Promise.all(foodSessionsSnap.docs.map(session =>
      getDocs(collection(db, "families", familyId, "foodSessions", session.id, "votes"))
    ));
    const ownerDoc = membersSnap.docs.find(d => d.id === activeUser.uid);
    if (!ownerDoc || ownerDoc.data().role !== "owner") throw new Error("無法確認建立者權限，已停止刪除。");
    const others = membersSnap.docs.filter(d => d.id !== activeUser.uid);
    const inviteDocs = invitesSnap.docs;
    const transactionDocs = transactionsSnap.docs;
    const recurringDocs = recurringSnap.docs;
    const budgetDocs = budgetsSnap.docs;
    const foodVoteCount=foodVoteSnaps.reduce((sum,snap)=>sum+snap.size,0);
    const extraCount = extraSnaps.reduce((sum,snap)=>sum+snap.size,0);
    const cleanupWriteCount = others.length * 2 + inviteDocs.length + transactionDocs.length + recurringDocs.length + budgetDocs.length + settingsSnap.size + foodPlacesSnap.size + foodHistorySnap.size + foodSessionsSnap.size + foodVoteCount + extraCount;
    if (cleanupWriteCount > 8000) throw new Error("家庭資料量超過安全清理上限，已停止刪除，請先分批整理資料後再試。");
    // Delete child records in bounded batches; retain the owner until the final atomic step.
    const jobs = [];
    for (const invite of inviteDocs) jobs.push({ref:invite.ref});
    for (const transaction of transactionDocs) jobs.push({ref:transaction.ref});
    for (const recurring of recurringDocs) jobs.push({ref:recurring.ref});
    for (const budget of budgetDocs) jobs.push({ref:budget.ref});
    for (const item of foodPlacesSnap.docs) jobs.push({ref:item.ref});
    for (const item of foodHistorySnap.docs) jobs.push({ref:item.ref});
    for (const item of foodSessionsSnap.docs) jobs.push({ref:item.ref});
    for (const snap of foodVoteSnaps) for (const vote of snap.docs) jobs.push({ref:vote.ref});
    for (const setting of settingsSnap.docs) jobs.push({ref:setting.ref});
    for (const snap of extraSnaps) for (const item of snap.docs) jobs.push({ref:item.ref});
    for (const member of others) {
      jobs.push({ref:doc(db,"families",familyId,"members",member.id)});
      jobs.push({ref:doc(db,"users",member.id,"familyRefs",familyId)});
    }
    for (let i = 0; i < jobs.length; i += 400) {
      const batch = writeBatch(db);
      jobs.slice(i, i + 400).forEach(job => batch.delete(job.ref));
      await batch.commit();
    }
    const finalBatch = writeBatch(db);
    finalBatch.delete(doc(db,"families",familyId,"members",activeUser.uid));
    finalBatch.delete(doc(db,"users",activeUser.uid,"familyRefs",familyId));
    finalBatch.delete(doc(db,"families",familyId));
    await finalBatch.commit();
    activeFamilyId = null; activeRole = null; foodModule?.reset();
    localStorage.removeItem("lifehub-active-family");
    setFamilyMessage("家庭及其成員關聯、邀請碼已完成清理。");
    await refreshCurrentFamily();
  } catch (error) {
    console.error("刪除家庭失敗", error);
    setFamilyMessage("刪除未完成：" + (error.code || error.message || "未知錯誤") + "。建立者仍保留權限，可重新整理後再確認。", true);
    await refreshCurrentFamily();
  } finally { setBusy(button, false); }
}

async function createFamily(event) {
  event.preventDefault();
  const user = activeUser, name = $("familyNameInput").value.trim(), button = $("createFamilyButton");
  if (!user || !name || name.length > 40) { setFamilyMessage("請輸入 1 至 40 個字元的家庭名稱。", true); return; }
  setBusy(button, true, "建立中…");
  try {
    const familyRef = doc(collection(db, "families"));
    const memberRef = doc(db, "families", familyRef.id, "members", user.uid);
    const familyRefRef = doc(db, "users", user.uid, "familyRefs", familyRef.id);
    const batch = writeBatch(db);
    batch.set(familyRef, { name, ownerUid: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    batch.set(doc(db,"families",familyRef.id,"settings","finance"),{incomeCategories:[...defaultCategories.income],expenseCategories:[...defaultCategories.expense],disabledIncomeCategories:[],disabledExpenseCategories:[],updatedBy:user.uid,updatedAt:serverTimestamp()});
    batch.set(memberRef, {
      uid: user.uid, displayName: $("profileName").value.trim() || user.displayName || "家庭建立者",
      email: user.email || "", role: "owner", joinedAt: serverTimestamp()
    });
    batch.set(familyRefRef, { name, role: "owner", joinedAt: serverTimestamp() });
    await batch.commit();
    $("familyNameInput").value = "";
    setFamilyMessage("家庭空間建立成功。你目前是建立者。");
    invalidateFamilies();
    await loadFamilies(user, { force: true });
  } catch (error) {
    console.error("建立家庭失敗", error);
    setFamilyMessage("建立失敗：" + (error.code || error.message || "未知錯誤") + "。請確認新版 Firestore Rules 已發布。", true);
  } finally { setBusy(button, false); }
}

async function joinFamily(event) {
  event.preventDefault();
  const user = activeUser, code = $("inviteCodeInput").value.trim().toUpperCase(), button = $("joinFamilyButton");
  if (!user || !/^[A-HJ-NP-Z2-9]{12}$/.test(code)) { setFamilyMessage("邀請碼格式不正確，請輸入 12 位英數字。", true); return; }
  setBusy(button, true, "驗證中…");
  try {
    const inviteRef = doc(db, "familyInvites", code);
    const inviteSnap = await getDoc(inviteRef);
    if (!inviteSnap.exists()) throw new Error("找不到此邀請碼。");
    const invite = inviteSnap.data();
    if (invite.used || !invite.expiresAt || invite.expiresAt.toMillis() <= Date.now()) throw new Error("邀請碼已使用或已逾期。");
    if (invite.createdBy === user.uid) throw new Error("建立者無須使用自己的邀請碼加入。");
    const memberRef = doc(db, "families", invite.familyId, "members", user.uid);
    const userFamilyRef = doc(db, "users", user.uid, "familyRefs", invite.familyId);
    const batch = writeBatch(db);
    batch.set(memberRef, {
      uid: user.uid, displayName: $("profileName").value.trim() || user.displayName || "家庭成員",
      email: user.email || "", role: "member", inviteCode: code, joinedAt: serverTimestamp()
    });
    batch.set(userFamilyRef, { name: invite.familyName, role: "member", joinedAt: serverTimestamp() });
    batch.update(inviteRef, { used: true, usedBy: user.uid, usedAt: serverTimestamp() });
    await batch.commit();
    $("inviteCodeInput").value = "";
    handledInviteCode="";
    const cleanUrl=new URL(location.href);cleanUrl.searchParams.delete("invite");
    history.replaceState(null,"",cleanUrl);
    setFamilyMessage("加入成功，已將家庭加入你的共享清單。");
    invalidateFamilies();
    await loadFamilies(user, { force: true });
  } catch (error) {
    console.error("加入家庭失敗", error);
    setFamilyMessage("加入失敗：" + (error.code || error.message || "未知錯誤"), true);
  } finally { setBusy(button, false); }
}

async function createInvite() {
  const user = activeUser, family = families.find(f => f.id === activeFamilyId), button = $("createInviteButton");
  if (!user || !family || !activeFamilyId) return;
  setBusy(button, true, "產生中…");
  try {
    const code = makeCode(), expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await setDoc(doc(db, "familyInvites", code), {
      familyId: activeFamilyId, familyName: family.name || $("activeFamilyName").textContent,
      role: "member", createdBy: user.uid, createdAt: serverTimestamp(),
      expiresAt, used: false, usedBy: null
    });
    const link = new URL(location.href); link.searchParams.set("invite", code);
    $("inviteResult").replaceChildren();
    const line = document.createElement("p"); line.textContent = "邀請碼（7 天有效、限使用一次）： " + code;
    const copyCode = document.createElement("button"); copyCode.type = "button"; copyCode.className = "text-button"; copyCode.textContent = "複製邀請碼";
    copyCode.addEventListener("click", async () => { await navigator.clipboard.writeText(code); copyCode.textContent = "已複製"; });
    const copyLink = document.createElement("button"); copyLink.type = "button"; copyLink.className = "text-button"; copyLink.textContent = "複製邀請連結";
    copyLink.addEventListener("click", async () => { await navigator.clipboard.writeText(link.toString()); copyLink.textContent = "已複製"; });
    $("inviteResult").append(line, copyCode, copyLink);
  } catch (error) {
    console.error("產生邀請碼失敗", error);
    message("familyMessage", "邀請碼產生失敗：" + (error.code || error.message || "未知錯誤"), true);
  } finally { setBusy(button, false); }
}


function localDateValue(date = new Date()) {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, "0"), d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function localDateTimeValue(date = new Date()) {
  const pad = value => String(value).padStart(2, "0");
  return `${localDateValue(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function localMonthValue(date = new Date()) { return localDateValue(date).slice(0, 7); }
function formatTwd(value) {
  return new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(value || 0);
}
function initTxTimeSelects(){
  const hh=$("transactionHour"),mm=$("transactionMinute"),d=$("transactionDateOnly");
  if(!hh||hh.options.length)return;
  for(let i=0;i<24;i++){const o=document.createElement("option");o.value=String(i).padStart(2,"0");o.textContent=o.value;hh.append(o);}
  for(let i=0;i<60;i+=5){const o=document.createElement("option");o.value=String(i).padStart(2,"0");o.textContent=o.value;mm.append(o);}
  const sync=()=>{$("transactionDate").value=d.value?d.value+"T"+hh.value+":"+mm.value:"";};
  [d,hh,mm].forEach(el=>el.addEventListener("change",sync));
}
function setTxDateTime(v){
  initTxTimeSelects();
  const m=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(v||"");
  if(m){$("transactionDateOnly").value=m[1];$("transactionHour").value=m[2];
    $("transactionMinute").value=String(Math.round(Number(m[3])/5)*5%60).padStart(2,"0");}
  $("transactionDate").value=v||"";
  if(m)$("transactionDate").value=m[1]+"T"+m[2]+":"+$("transactionMinute").value;
}
function setTransactionMessage(text, error = false) { message("transactionMessage", text, error); }
function showToast(text){
  let el=document.getElementById("lifeToast");
  if(!el){el=document.createElement("div");el.id="lifeToast";el.className="life-toast";document.body.append(el);}
  el.textContent=text;el.classList.add("show");
  clearTimeout(el._t);el._t=setTimeout(()=>el.classList.remove("show"),2200);
}

// 交易只抓需要的日期區間（預設當月），抓過的區間快取在記憶體，
// 切月份／年度報表／日期搜尋才補抓該區間，不再每次全撈歷史。
async function ensureTransactionsRange(familyId, start, end) {
  if (rangeCovered(loadedTxRanges, start, end)) return;
  const constraints = [where("date", ">=", start)];
  if (end) constraints.push(where("date", "<", end));
  const q = query(collection(db, "families", familyId, "transactions"), ...constraints);
  // 先用本機快取渲染（幾乎即時），再抓伺服器最新覆蓋
  try {
    const cached = await getDocsFromCache(q);
    if (activeFamilyId === familyId && !cached.empty) {
      transactions = mergeById(transactions, cached.docs.map(item => ({ id: item.id, ...item.data() })));
      renderTransactions();
    }
  } catch (e) {}
  const snapshot = await getDocs(q);
  if (activeFamilyId !== familyId) return;
  transactions = mergeById(transactions, snapshot.docs.map(item => ({ id: item.id, ...item.data() })));
  loadedTxRanges.push({ start, end });
}
function invalidateTransactions() { transactions = []; loadedTxRanges = []; }
async function loadTransactions(familyId) {
  if (!familyId || !activeUser) return;
  const seq=nextLoaderSeq("transactions"),user=activeUser;
  try {
    const month = $("financeMonth").value || localMonthValue();
    const range = monthRange(month);
    await ensureTransactionsRange(familyId, range.start, range.end);
    const dateFrom = $("transactionDateFrom")?.value || "", dateTo = $("transactionDateTo")?.value || "";
    if (dateFrom || dateTo) {
      await ensureTransactionsRange(familyId, dateFrom || "0000-01-01", dateTo ? nextDay(dateTo) : null);
    }
    if (!isCurrentLoader("transactions",seq) || activeFamilyId !== familyId || activeUser?.uid !== user.uid) return;
    renderTransactions();
  } catch (error) {
    if (!isCurrentLoader("transactions",seq) || activeFamilyId !== familyId || activeUser?.uid !== user.uid) return;
    console.error("載入收支明細失敗", error);
    $("transactionList").textContent = "收支明細載入失敗：" + (error.code || error.message || "未知錯誤");
  }
}

function renderTransactions() {
  const month = $("financeMonth").value || localMonthValue();
  const searchText=($("transactionSearch")?.value||"").trim().toLocaleLowerCase();
  const filterType=$("transactionFilterType")?.value||"all";
  const filterCategory=$("transactionFilterCategory")?.value||"all";
  const dateFrom=$("transactionDateFrom")?.value||"";
  const dateTo=$("transactionDateTo")?.value||"";
  const minRaw=$("transactionAmountMin")?.value??"",maxRaw=$("transactionAmountMax")?.value??"";
  const minAmount=minRaw===""?null:Number(minRaw),maxAmount=maxRaw===""?null:Number(maxRaw);
  const monthRows=transactions.filter(item=>(item.date||"").startsWith(month));
  const invalidDateRange=!!(dateFrom&&dateTo&&dateFrom>dateTo);
  const invalidAmountRange=(minAmount!==null&&(!Number.isFinite(minAmount)||minAmount<0))||(maxAmount!==null&&(!Number.isFinite(maxAmount)||maxAmount<0))||(minAmount!==null&&maxAmount!==null&&minAmount>maxAmount);
  const categorySelect=$("transactionFilterCategory"),selectedCategory=categorySelect.value;
  const categoryType=filterType==="income"?"income":"expense";
  const categoryOptions=filterType==="all"?[...new Set([...activeCategories("income"),...activeCategories("expense"),...transactions.map(x=>x.category||"未分類")])]:[...new Set([...activeCategories(categoryType),...transactions.filter(x=>x.type===filterType).map(x=>x.category||"未分類")])];
  categorySelect.replaceChildren();
  const allOption=document.createElement("option");allOption.value="all";allOption.textContent="全部分類";categorySelect.append(allOption);
  categoryOptions.sort((a,b)=>a.localeCompare(b,"zh-Hant")).forEach(name=>{const option=document.createElement("option");option.value=name;option.textContent=name;categorySelect.append(option);});
  categorySelect.value=categoryOptions.includes(selectedCategory)?selectedCategory:"all";
  const rows = transactions.filter(item => {
    const date=(item.date||"").slice(0,10),amount=Number(item.amount)||0;
    if(!dateFrom&&!dateTo&&!date.startsWith(month))return false;
    if(dateFrom&&date<dateFrom)return false;
    if(dateTo&&date>dateTo)return false;
    if(filterType!=="all"&&item.type!==filterType)return false;
    if(categorySelect.value!=="all"&&(item.category||"未分類")!==categorySelect.value)return false;
    if(minAmount!==null&&amount<minAmount)return false;
    if(maxAmount!==null&&amount>maxAmount)return false;
    if(searchText&&!((item.category||"").toLocaleLowerCase().includes(searchText)||(item.note||"").toLocaleLowerCase().includes(searchText)||(memberDisplayName(item.createdBy,item.createdByName)||"").toLocaleLowerCase().includes(searchText)))return false;
    return true;
  });
  if(invalidDateRange||invalidAmountRange)rows.length=0;
  $("filterResultCount").textContent=invalidDateRange?"起始日期不可晚於結束日期":invalidAmountRange?"金額區間不正確，請確認最低與最高金額":"符合條件 "+rows.length+" 筆"+(dateFrom||dateTo?"／日期區間":"／本月 "+monthRows.length+" 筆");
  const income=monthRows.filter(item=>item.type==="income").reduce((sum,item)=>sum+item.amount,0);
  const expenseRows=monthRows.filter(item=>item.type==="expense");
  const expense=expenseRows.reduce((sum,item)=>sum+item.amount,0);
  $("homeFinanceIncome").textContent=formatTwd(income);$("homeFinanceExpense").textContent=formatTwd(expense);$("homeFinanceBalance").textContent=formatTwd(income-expense);
  $("transactionCount").textContent=rows.length+" 筆";
  const host=$("transactionList");host.replaceChildren();
  if(!rows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=8;td.textContent=invalidDateRange?"起始日期不可晚於結束日期。":invalidAmountRange?"請輸入有效的金額區間。":"沒有符合條件的收支記錄。";tr.append(td);host.append(tr);}
  const sk=window._txSortKey||"date",sd=window._txSortDir||-1;
  rows.sort((a,b)=>{
    const va=sk==="type"?(a.type||""):sk==="category"?(a.category||""):sk==="creator"?memberDisplayName(a.createdBy,a.createdByName):(a.date||"");
    const vb=sk==="type"?(b.type||""):sk==="category"?(b.category||""):sk==="creator"?memberDisplayName(b.createdBy,b.createdByName):(b.date||"");
    return String(va).localeCompare(String(vb),"zh-Hant")*sd;
  });
  rows.forEach(item=>{
    const creatorName=memberDisplayName(item.createdBy,item.createdByName);const tr=document.createElement("tr"),values=[(item.date||"").slice(0,16).replace("T"," "),txTypeLabel(item.type),item.category||"未分類",paymentLabel(item.paymentMethod)+(item.type==="transfer"&&accountName(item.fromAccountId)?"："+accountName(item.fromAccountId)+"→"+accountName(item.toAccountId):accountName(item.accountId)?"："+accountName(item.accountId):""),item.note||"",creatorName||""];
    values.forEach(value=>{const td=document.createElement("td");td.textContent=value;tr.append(td);});
    const amount=document.createElement("td");amount.className="numeric "+(item.type==="income"?"income-value":item.type==="cardPayment"?"":"expense-value");amount.textContent=(item.type==="income"?"+":["cardPayment","transfer"].includes(item.type)?"":"−")+formatTwd(item.amount);tr.append(amount);
    const actions=document.createElement("td");actions.className="table-actions";
    const canManage=activeRole==="owner"||activeRole==="admin"||item.createdBy===activeUser?.uid;
    if(canManage){const edit=document.createElement("button");edit.type="button";edit.className="text-button";edit.textContent="編輯";edit.addEventListener("click",()=>beginEditTransaction(item));const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";remove.addEventListener("click",()=>removeTransaction(item));actions.append(edit,remove);}
    tr.append(actions);host.append(tr);
  });
  const incomeTotals=new Map();monthRows.filter(item=>item.type==="income").forEach(item=>incomeTotals.set(item.category||"未分類",(incomeTotals.get(item.category||"未分類")||0)+item.amount));
  const incomeHost=$("incomeCategoryList");incomeHost.replaceChildren();
  if(!incomeTotals.size)incomeHost.textContent="尚無收入資料。";else [...incomeTotals.entries()].sort((a,b)=>b[1]-a[1]).forEach(([name,value])=>{const line=document.createElement("div");line.className="category-summary-item";const label=document.createElement("strong");label.textContent=name;const amount=document.createElement("span");amount.textContent=formatTwd(value);line.append(label,amount);incomeHost.append(line);});
  const totals=new Map();expenseRows.forEach(item=>totals.set(item.category||"未分類",(totals.get(item.category||"未分類")||0)+item.amount));
  const entries=[...totals.entries()].sort((a,b)=>b[1]-a[1]),total=entries.reduce((n,x)=>n+x[1],0),chart=$("expensePieChart"),legend=$("expenseLegend");
  if(!entries.length){chart.style.background="var(--line)";chart.style.backgroundImage="none";legend.textContent="尚無支出資料。";chart.setAttribute("aria-label","尚無支出資料");}
  else{let cursor=0;const colors=["#4776c7","#e28b45","#4d9b78","#9874c7","#d45e70","#65a9b5","#b39a45","#718096","#c17d9b","#829b58"];const slices=entries.map(([name,value],i)=>{const from=cursor;cursor+=value/total*100;return colors[i%colors.length]+" "+from+"% "+cursor+"%";});chart.style.background="conic-gradient("+slices.join(",")+")";chart.setAttribute("aria-label",entries.map(([n,v])=>n+" "+Math.round(v/total*100)+"%").join("、"));legend.replaceChildren();entries.forEach(([name,value],i)=>{const line=document.createElement("div");line.className="expense-legend-item";const swatch=document.createElement("span");swatch.className="expense-swatch";swatch.style.background=colors[i%colors.length];const label=document.createElement("span");label.textContent=name;const amount=document.createElement("strong");amount.textContent=formatTwd(value)+"（"+Math.round(value/total*100)+"%）";line.append(swatch,label,amount);legend.append(line);});}
  renderBudget(month,expenseRows);
  if(!$("financeViewMonthly")?.hidden)renderMonthlyReport();
}

function renderMonthlyReport(){
 const month=$("monthlyReportMonth")?.value||localMonthValue();
 renderMonthlyReportData(buildMonthlyReportData(transactions,month));
}
async function loadMonthlyReport(){
 const month=$("monthlyReportMonth").value||localMonthValue();
 $("monthlyReportMonth").value=month;
 renderMonthlyReport();
 if(!activeFamilyId)return;
 const start=shiftMonth(month,-5)+"-01",end=monthRange(month).end;
 try{
  await ensureTransactionsRange(activeFamilyId,start,end);
  renderMonthlyReport();
 }catch(error){console.error("載入月報表失敗",error);}
}


function renderAnnualReport(){
 const year=Number($("reportYear").value)||new Date().getFullYear();
 const rows=transactions.filter(item=>(item.date||"").startsWith(String(year)+"-"));
 const income=rows.filter(x=>x.type==="income").reduce((n,x)=>n+x.amount,0);
 const expense=rows.filter(x=>x.type==="expense").reduce((n,x)=>n+x.amount,0);
 const balance=income-expense,total=income+expense;
 const summary=$("annualReportSummary");summary.replaceChildren();
 [[ "年度收入",income ],[ "年度支出",expense ],[ "年度結餘",balance ]].forEach(([label,value])=>{
  const card=document.createElement("div");card.className="annual-report-card";
  const name=document.createElement("span");name.textContent=label;
  const amount=document.createElement("strong");amount.textContent=formatTwd(value);
  card.append(name,amount);summary.append(card);
 });
 const chart=$("annualReportChart");chart.replaceChildren();
 const monthlyData=Array.from({length:12},(_,i)=>{
  const key=String(i+1).padStart(2,"0"),data=rows.filter(x=>(x.date||"").startsWith(year+"-"+key));
  return {month:i+1,income:data.filter(x=>x.type==="income").reduce((n,x)=>n+x.amount,0),expense:data.filter(x=>x.type==="expense").reduce((n,x)=>n+x.amount,0)};
 });
 const peak=Math.max(1,...monthlyData.flatMap(x=>[x.income,x.expense]));
 monthlyData.forEach(item=>{
  const line=document.createElement("div");line.className="annual-chart-row";
  const label=document.createElement("span");label.className="annual-chart-month";label.textContent=item.month+"月";
  const bars=document.createElement("div");bars.className="annual-chart-bars";
  [["income",item.income],["expense",item.expense]].forEach(([type,value])=>{const track=document.createElement("div");track.className="annual-chart-track";const bar=document.createElement("div");bar.className="annual-chart-bar "+type;bar.style.width=(value/peak*100)+"%";bar.title=(type==="income"?"收入 ":"支出 ")+formatTwd(value);track.append(bar);bars.append(track);});
  const net=document.createElement("span");net.className="annual-chart-net "+(item.income-item.expense>=0?"income-value":"expense-value");net.textContent=formatTwd(item.income-item.expense);
  line.append(label,bars,net);chart.append(line);
 });
 const ratio=$("annualReportRatio"),ratioText=$("annualReportRatioText");ratio.replaceChildren();
 const incomePart=document.createElement("span");incomePart.className="income-part";incomePart.style.width=(total?income/total*100:0)+"%";
 const expensePart=document.createElement("span");expensePart.className="expense-part";expensePart.style.width=(total?expense/total*100:0)+"%";ratio.append(incomePart,expensePart);
 ratioText.textContent=total?"收入 "+(income/total*100).toFixed(1)+"%　／　支出 "+(expense/total*100).toFixed(1)+"%　／　收支結餘 "+formatTwd(balance):"本年度尚無收支資料。";
 const monthly=$("annualReportMonths");monthly.replaceChildren();
 monthlyData.forEach(item=>{
  const line=document.createElement("div");line.className="annual-month-row";
  const label=document.createElement("strong");label.textContent=item.month+" 月";
  const values=document.createElement("span");values.textContent="收入 "+formatTwd(item.income)+"　支出 "+formatTwd(item.expense)+"　結餘 "+formatTwd(item.income-item.expense);
  line.append(label,values);monthly.append(line);
 });
}
async function exportJsonBackup(){
 if(!activeFamilyId||!activeUser)return;
 const button=$("exportJsonButton");setBusy(button,true,"整理備份中…");
 try{
  const [txSnap,recSnap,budgetSnap]=await Promise.all([
   getDocs(collection(db,"families",activeFamilyId,"transactions")),
   getDocs(collection(db,"families",activeFamilyId,"recurringItems")),
   getDocs(collection(db,"families",activeFamilyId,"budgets"))
  ]);
  const payload={format:"LifeHub-Family-Backup",version:1,exportedAt:new Date().toISOString(),familyName:$("activeFamilyName").textContent,
   categorySettings:{incomeCategories:[...categorySettings.incomeCategories],expenseCategories:[...categorySettings.expenseCategories],disabledIncomeCategories:[...categorySettings.disabledIncomeCategories],disabledExpenseCategories:[...categorySettings.disabledExpenseCategories]},
   transactions:txSnap.docs.map(d=>({id:d.id,...d.data()})),
   recurringItems:recSnap.docs.map(d=>({id:d.id,...d.data()})),
   budgets:budgetSnap.docs.map(d=>({id:d.id,...d.data()}))};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="LifeHub_"+activeFamilyId+"_backup_"+localDateValue()+".json";a.click();URL.revokeObjectURL(url);
  $("backupMessage").textContent="備份檔已產生，請妥善保存；檔案包含家庭財務資料。";
 }catch(error){console.error(error);$("backupMessage").textContent="備份失敗："+(error.code||error.message||"未知錯誤");}
 finally{setBusy(button,false);}
}
async function importJsonBackup(file){
 if(!file||!activeFamilyId||!activeUser)return;
 const messageEl=$("backupMessage");messageEl.textContent="正在檢查備份檔…";
 try{
  if(file.size>15*1024*1024)throw new Error("備份檔不可超過 15 MB。");
  const data=JSON.parse(await file.text());
  if(data.format!=="LifeHub-Family-Backup"||data.version!==1)throw new Error("檔案格式或版本不支援。");
  for(const key of ["transactions","recurringItems","budgets"])if(!Array.isArray(data[key]))throw new Error("備份檔缺少必要資料："+key);
  if(data.transactions.length+data.recurringItems.length+data.budgets.length>5000)throw new Error("單次最多匯入 5,000 筆資料，請分批處理。");
  const familyId=activeFamilyId,displayName=($("profileName").value.trim()||activeUser.displayName||activeUser.email||"家庭成員").slice(0,40);
  let categorySettingsSkipped=false;
  if(data.categorySettings){
   const imported=data.categorySettings,keys=["incomeCategories","expenseCategories","disabledIncomeCategories","disabledExpenseCategories"];
   if(keys.some(key=>!Array.isArray(imported[key])||imported[key].length>30||imported[key].some(name=>typeof name!=="string"||!name.trim()||name.length>20)))throw new Error("備份內的自訂分類格式不正確。");
   if(["owner","admin"].includes(activeRole)){
    const normalized=Object.fromEntries(keys.map(key=>[key,[...new Set(imported[key].map(name=>name.trim()))]]));
    await setDoc(doc(db,"families",familyId,"settings","finance"),{...normalized,updatedBy:activeUser.uid,updatedAt:serverTimestamp()});
    categorySettings=normalized;budgetCategories=[...normalized.expenseCategories];renderTransactionCategoryOptions();renderBudgetCategoryInputs();renderCategoryManager();
   }else categorySettingsSkipped=true;
  }
  let added=0,skipped=0,batch=writeBatch(db),pending=0;
  const commitIfNeeded=async()=>{if(pending){await batch.commit();batch=writeBatch(db);pending=0;}};
  const addDocIfMissing=async(path,id,body)=>{
   if(typeof id!=="string"||!/^[-A-Za-z0-9_]{1,120}$/.test(id))throw new Error("備份內含無效文件 ID。");
   const ref=doc(db,"families",familyId,path,id),existing=await getDoc(ref);
   if(existing.exists()){skipped++;return;}
   batch.set(ref,body);pending++;added++;
   if(pending>=400)await commitIfNeeded();
  };
  for(const item of data.transactions){
   if(!item||!["income","expense","cardPayment","transfer"].includes(item.type)||!Number.isSafeInteger(item.amount)||item.amount<1||item.amount>1000000000||typeof item.date!=="string"||typeof item.category!=="string")throw new Error("收支資料格式不正確，已停止匯入。");
   const sid=v=>typeof v==="string"?v.slice(0,100):"";
   await addDocIfMissing("transactions",item.id,{type:item.type,amount:item.amount,category:item.category,paymentMethod:["cash","card","voucher","transfer"].includes(item.paymentMethod)?item.paymentMethod:"cash",accountId:sid(item.accountId),fromAccountId:sid(item.fromAccountId),toAccountId:sid(item.toAccountId),cardAccountId:sid(item.cardAccountId),loanId:sid(item.loanId),loanKind:["scheduled","prepay"].includes(item.loanKind)?item.loanKind:"",principalPart:Number.isSafeInteger(item.principalPart)?item.principalPart:0,interestPart:Number.isSafeInteger(item.interestPart)?item.interestPart:0,date:item.date,note:typeof item.note==="string"?item.note.slice(0,200):"",createdBy:activeUser.uid,createdByName:displayName,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
  }
  for(const item of data.recurringItems){
   if(!item||item.kind!=="fixed"||item.type!=="expense"||!Number.isSafeInteger(item.amount)||item.amount<1||item.amount>1000000000||!["monthly","quarterly","yearly"].includes(item.cycle)||typeof item.nextDueDate!=="string"||typeof item.name!=="string")throw new Error("固定支出資料格式不正確，已停止匯入。");
   await addDocIfMissing("recurringItems",item.id,{kind:"fixed",type:"expense",name:item.name.slice(0,60),amount:item.amount,category:String(item.category||"其他支出").slice(0,30),paymentMethod:["cash","card","voucher","transfer"].includes(item.paymentMethod)?item.paymentMethod:"cash",accountId:typeof item.accountId==="string"?item.accountId.slice(0,100):"",fromAccountId:"",toAccountId:"",cardAccountId:"",cycle:item.cycle,nextDueDate:item.nextDueDate.slice(0,10),note:typeof item.note==="string"?item.note.slice(0,200):"",active:item.active!==false,createdBy:activeUser.uid,createdByName:displayName,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
  }
  for(const item of data.budgets){
   if(!item||typeof item.month!=="string"||!/^\d{4}-\d{2}$/.test(item.month)||!Number.isSafeInteger(item.totalLimit)||item.totalLimit<0||item.totalLimit>1000000000)throw new Error("預算資料格式不正確，已停止匯入。");
   const limits={};if(item.categoryLimits&&typeof item.categoryLimits==="object")Object.entries(item.categoryLimits).forEach(([k,v])=>{if(budgetCategories.includes(k)&&Number.isSafeInteger(v)&&v>=0&&v<=1000000000)limits[k]=v;});
   await addDocIfMissing("budgets",item.id||item.month,{month:item.month,totalLimit:item.totalLimit,categoryLimits:limits,updatedBy:activeUser.uid,updatedAt:serverTimestamp()});
  }
  await commitIfNeeded();
  invalidateTransactions();
  await Promise.all([loadTransactions(familyId),loadRecurringItems(familyId),loadBudget(familyId)]);
  messageEl.textContent="匯入完成：新增 "+added+" 筆，略過 "+skipped+" 筆（文件 ID 已存在）。"+(categorySettingsSkipped?" 自訂分類設定因目前權限不足而未覆寫。":"");
 }catch(error){console.error("匯入備份失敗",error);messageEl.textContent="匯入未完成："+(error.message||error.code||"未知錯誤")+"。已提交的前段批次不會自動回復，請先重新備份再確認。";}
 finally{$("importJsonInput").value="";}
}

function budgetDocRef(familyId,month){return doc(db,"families",familyId,"budgets",month);}
function renderBudgetCategoryInputs(){
 const host=$("budgetCategoryInputs");host.replaceChildren();
 budgetCategories.forEach(category=>{
  const label=document.createElement("label");label.textContent=category;
  const input=document.createElement("input");input.type="number";input.min="0";input.max="1000000000";input.step="1";input.inputMode="numeric";input.dataset.budgetCategory=category;input.placeholder="不設定";
  label.append(input);host.append(label);
 });
}
async function loadBudget(familyId){
 if(!familyId||!activeUser)return;
 const seq=nextLoaderSeq("budget"),user=activeUser;
 const month=$("financeMonth").value||localMonthValue();
 $("budgetMonthLabel").textContent=month;$("budgetMonthSettingsLabel").textContent=month;
 $("budgetOverview").textContent="正在載入預算…";
 try{
  const snap=await getDoc(budgetDocRef(familyId,month));
  if(!isCurrentLoader("budget",seq)||activeFamilyId!==familyId||activeUser?.uid!==user.uid)return;
  currentBudget=snap.exists()?snap.data():null;
  $("monthlyBudgetInput").value=currentBudget?.totalLimit??"";
  $("budgetCategoryInputs").querySelectorAll("input").forEach(input=>input.value=currentBudget?.categoryLimits?.[input.dataset.budgetCategory]??"");
  renderBudget(month,transactions.filter(item=>(item.date||"").startsWith(month)&&item.type==="expense"));
  $("budgetMessage").textContent=snap.exists()?"已載入本月預算。":"尚未設定本月預算。";
 }catch(error){
  if(!isCurrentLoader("budget",seq)||activeFamilyId!==familyId||activeUser?.uid!==user.uid)return;
  console.error("載入家庭預算失敗",error);$("budgetOverview").textContent="預算載入失敗："+(error.code||error.message||"未知錯誤");
 }
}
function budgetProgress(label,spent,limit){
 const row=document.createElement("div");row.className="budget-progress-row";
 const head=document.createElement("div");head.className="budget-progress-head";
 const name=document.createElement("strong");name.textContent=label;
 const amount=document.createElement("span");amount.textContent=formatTwd(spent)+" / "+(limit>0?formatTwd(limit):"未設定上限");head.append(name,amount);
 const track=document.createElement("div");track.className="budget-progress-track";
 const fill=document.createElement("span");fill.className="budget-progress-fill";
 const ratio=limit>0?spent/limit*100:0;fill.style.width=Math.min(100,ratio)+"%";
 if(limit>0&&spent>limit){fill.classList.add("over");row.classList.add("is-over");}
 else if(limit>0&&ratio>=80){fill.classList.add("near");row.classList.add("is-near");}
 track.append(fill);
 const note=document.createElement("small");note.textContent=limit>0?(spent>limit?"⚠️ 已超出預算 "+formatTwd(spent-limit)+" · "+Math.round(ratio)+"%":ratio>=80?"⚠️ 已使用 "+Math.round(ratio)+"% · 剩餘 "+formatTwd(limit-spent):"剩餘 "+formatTwd(limit-spent)+" · "+Math.round(ratio)+"%"):"尚未設定預算";
 if(limit>0&&spent>limit)note.classList.add("budget-over-text");
 else if(limit>0&&ratio>=80)note.classList.add("budget-near-text");
 row.append(head,track,note);return row;
}
function renderBudget(month,expenseRows){
 const host=$("budgetOverview");if(!host)return;host.replaceChildren();$("budgetMonthLabel").textContent=month;
 const totalSpent=expenseRows.reduce((sum,item)=>sum+item.amount,0);
 const totalLimit=Number(currentBudget?.totalLimit)||0;
 host.append(budgetProgress("整體月預算",totalSpent,totalLimit));
 const categorySpent=new Map();
 expenseRows.forEach(item=>categorySpent.set(item.category||"未分類",(categorySpent.get(item.category||"未分類")||0)+item.amount));
 const limits=currentBudget?.categoryLimits||{};
 const categories=[...new Set([...budgetCategories,...categorySpent.keys(),...Object.keys(limits)])];
 const categoryHost=document.createElement("div");categoryHost.className="budget-category-progress";
 categories.filter(name=>(Number(limits[name])||0)>0||(categorySpent.get(name)||0)>0).sort((a,b)=>(categorySpent.get(b)||0)-(categorySpent.get(a)||0)).forEach(name=>categoryHost.append(budgetProgress(name,categorySpent.get(name)||0,Number(limits[name])||0)));
 if(!categoryHost.children.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="尚無分類支出或分類預算。";categoryHost.append(empty);}
 host.append(categoryHost);
 const usage=$("homeBudgetUsage"),todayBudget=$("todayBudget"),todayChip=$("todayBudgetChip");
 if(usage&&todayBudget){
  if(totalLimit>0){const pct=Math.round(totalSpent/totalLimit*100);
   usage.textContent=pct+"%"+(totalSpent>totalLimit?"（超 "+formatTwd(totalSpent-totalLimit)+"）":"（剩 "+formatTwd(totalLimit-totalSpent)+"）");
   todayBudget.textContent=(totalSpent>totalLimit?"⚠️ 超支 ":pct>=80?"⚠️ ":"")+formatTwd(totalSpent)+"/"+formatTwd(totalLimit);const pctEl=$("todayBudgetPct");if(pctEl)pctEl.textContent=pct+"%";
  }else{usage.textContent="未設定";todayBudget.textContent="本月支出 "+formatTwd(totalSpent);const pctEl2=$("todayBudgetPct");if(pctEl2)pctEl2.textContent="未設預算";}
  [usage,todayChip].forEach(el=>{if(!el)return;el.classList.toggle("budget-over-text",totalLimit>0&&totalSpent>totalLimit);el.classList.toggle("budget-near-text",totalLimit>0&&totalSpent<=totalLimit&&totalSpent/totalLimit>=0.8);});
 }
}
async function saveBudget(event){
 event.preventDefault();
 if(!activeUser||!activeFamilyId){$("budgetMessage").textContent="請先選取家庭。";return;}
 const totalRaw=$("monthlyBudgetInput").value.trim();
 const totalLimit=totalRaw===""?0:Number(totalRaw);
 if(!Number.isSafeInteger(totalLimit)||totalLimit<0||totalLimit>1000000000){$("budgetMessage").textContent="總預算請輸入 0 至 1,000,000,000 的整數，留白代表不設定。";return;}
 const categoryLimits={};
 for(const input of $("budgetCategoryInputs").querySelectorAll("input")){
  const raw=input.value.trim();if(raw==="")continue;const value=Number(raw);
  if(!Number.isSafeInteger(value)||value<0||value>1000000000){$("budgetMessage").textContent=input.dataset.budgetCategory+" 預算格式不正確。";return;}
  if(value>0)categoryLimits[input.dataset.budgetCategory]=value;
 }
 const month=$("financeMonth").value||localMonthValue(),button=$("saveBudgetButton");setBusy(button,true,"儲存中…");$("budgetMessage").textContent="正在儲存…";
 try{
  await setDoc(budgetDocRef(activeFamilyId,month),{month,totalLimit,categoryLimits,updatedBy:activeUser.uid,updatedAt:serverTimestamp()});
  currentBudget={month,totalLimit,categoryLimits};renderBudget(month,transactions.filter(item=>(item.date||"").startsWith(month)&&item.type==="expense"));
  $("budgetMessage").textContent="本月預算已儲存。";
 }catch(error){console.error("儲存家庭預算失敗",error);$("budgetMessage").textContent="儲存失敗："+(error.code||error.message||"未知錯誤")+"。請確認 Phase 8 Firestore Rules 已發布。";}
 finally{setBusy(button,false);}
}

function beginEditTransaction(item) {
  editingTransactionId = item.id;
  $("transactionType").value = ["income","cardPayment","transfer"].includes(item.type) ? item.type : "expense"; $("recurringInlineFields").hidden = true;
  $("transactionPaymentMethod").value = ["card","transfer"].includes(item.paymentMethod) ? item.paymentMethod : "cash";
  refreshAccountOptions({accountId:item.accountId,fromAccountId:item.fromAccountId,toAccountId:item.toAccountId,cardAccountId:item.cardAccountId});
  $("transactionAmount").value = item.amount;
  renderTransactionCategoryOptions(item.category);
  setTxDateTime(item.date?.length === 10 ? item.date + "T00:00" : (item.date || localDateTimeValue()).slice(0,16));
  $("transactionNote").value = item.note || "";
  $("transactionFormTitle").textContent = "編輯收支記錄";
  $("saveTransactionButton").textContent = "儲存修改";
  $("cancelEditTransactionButton").hidden = false;
  setTransactionMessage("正在編輯既有記錄。");
  openTransactionEditModal("修改收支資料");
}
function openTransactionEditModal(title="修改收支資料"){
  $("transactionEditHeading").textContent=title;
  $("transactionEditModalBody").append($("transactionForm"));
  $("transactionEditModal").hidden=false;
  $("closeTransactionEditButton").focus();
}
function closeTransactionEditModal(){
  const home=$("transactionFormHome");
  if(home&&$("transactionForm").parentElement!==home)home.append($("transactionForm"));
  $("transactionEditModal").hidden=true;
}
function resetTransactionForm() {
  closeTransactionEditModal();
  editingTransactionId = null;
  editingRecurringId = null;
  $("transactionForm").reset();
  setTxDateTime(localDateTimeValue());
  $("transactionType").value = "expense"; $("recurringInlineFields").hidden = true; refreshAccountOptions();
  $("transactionFormTitle").textContent = "新增一筆收支";
  $("saveTransactionButton").textContent = "新增記錄";
  $("cancelEditTransactionButton").hidden = true;
  setTransactionMessage("");
}
async function saveTransaction(event) {
  event.preventDefault();
  if (!activeUser || !activeFamilyId) { setTransactionMessage("請先登入並選取家庭。", true); return; }
  const amount = Number($("transactionAmount").value);
  const date = $("transactionDate").value;
  const note = $("transactionNote").value.trim();
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) {
    setTransactionMessage("金額請輸入 1 至 1,000,000,000 的整數。", true); return;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date)) { setTransactionMessage("請選擇有效日期與時間。", true); return; }
  const isFixed = $("transactionType").value === "fixed";
  if(isFixed){
    const name=$("recurringName").value.trim(),cycle=$("recurringCycle").value,nextDueDate=$("recurringNextDate").value;
    if(!name){setTransactionMessage("請輸入固定支出項目名稱。",true);return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)){setTransactionMessage("請選擇下次到期日。",true);return;}
    const button=$("saveTransactionButton");setBusy(button,true,editingRecurringId?"更新中…":"儲存中…");
    try{
      const af=txAccountFields();const payload={kind:"fixed",type:"expense",name,amount,category:$("transactionCategory").value,paymentMethod:af.paymentMethod,accountId:af.accountId,fromAccountId:"",toAccountId:"",cardAccountId:"",cycle,nextDueDate,note,updatedAt:serverTimestamp()};
      if(editingRecurringId){
        await updateDoc(doc(db,"families",activeFamilyId,"recurringItems",editingRecurringId),payload);
        setTransactionMessage("固定支出項目已更新。");
      }else{
        await setDoc(doc(collection(db,"families",activeFamilyId,"recurringItems")),{...payload,active:true,createdBy:activeUser.uid,createdByName:($("profileName").value.trim()||activeUser.displayName||activeUser.email||"家庭成員").slice(0,40),createdAt:serverTimestamp()});
        setTransactionMessage("固定支出項目已新增。");
      }
      resetTransactionForm();await loadRecurringItems(activeFamilyId);await autoGenerateDueRecurring(activeFamilyId);await loadTransactions(activeFamilyId);
    }catch(error){console.error(error);setTransactionMessage("固定支出儲存失敗："+(error.code||error.message||"未知錯誤"),true);}
    finally{setBusy(button,false);if(!editingRecurringId)button.textContent="新增記錄";}
    return;
  }
  const af=txAccountFields();
  if($("transactionType").value==="transfer"&&(!af.fromAccountId||!af.toAccountId||af.fromAccountId===af.toAccountId)){setTransactionMessage("帳戶轉移請選不同的來源與目的帳戶。",true);return;}
  const payload = {
    type: $("transactionType").value,
    amount,
    category: $("transactionCategory").value,
    paymentMethod: af.paymentMethod,
    accountId: af.accountId, fromAccountId: af.fromAccountId, toAccountId: af.toAccountId, cardAccountId: af.cardAccountId,
    date,
    note,
    updatedAt: serverTimestamp()
  };
  if(af.accountId&&af.paymentMethod==="transfer")localStorage.setItem("lifehub-default-account",af.accountId);
  if(af.accountId&&af.paymentMethod==="cash")localStorage.setItem("lifehub-default-cash",af.accountId);
  if(af.paymentMethod==="card"&&af.accountId)localStorage.setItem("lifehub-default-card",af.accountId);
  if(af.cardAccountId)localStorage.setItem("lifehub-default-card",af.cardAccountId);
  await Promise.all([af.accountId,af.fromAccountId,af.toAccountId,af.cardAccountId].filter(Boolean).map(id=>ensureOpening(id,date)));
  const button = $("saveTransactionButton"); setBusy(button, true, "儲存中…");
  try {
    const write = editingTransactionId
      ? updateDoc(doc(db, "families", activeFamilyId, "transactions", editingTransactionId), payload)
      : setDoc(doc(collection(db, "families", activeFamilyId, "transactions")), {
          ...payload,
          createdBy: activeUser.uid,
          createdByName: ($("profileName").value.trim() || activeUser.displayName || activeUser.email || "家庭成員").slice(0, 40),
          createdAt: serverTimestamp()
        });
    if (!navigator.onLine) {
      // 離線：Firestore 會排隊同步，不等伺服器確認，畫面不卡住
      write.catch(error => console.error("離線暫存同步失敗", error));
      document.dispatchEvent(new CustomEvent("lifehub-offline-write"));
      setTransactionMessage("已暫存，連上網路自動同步。");showToast("📴 已暫存，連線後同步");
    } else {
      await write;
      setTransactionMessage(editingTransactionId ? "收支記錄已更新。" : "收支記錄已新增。");
      showToast(editingTransactionId ? "✅ 更新成功" : "✅ 新增成功");
    }
    resetTransactionForm();
    invalidateTransactions();
    await loadTransactions(activeFamilyId);
  } catch (error) {
    console.error("儲存收支記錄失敗", error);
    setTransactionMessage("儲存失敗：" + (error.code || error.message || "未知錯誤") + "。請確認第六階段 Firestore Rules 已發布。", true);
  } finally {
    setBusy(button, false);
    if (!editingTransactionId) button.textContent = "新增記錄";
  }
}
async function removeTransaction(item) {
  if (!activeUser || !activeFamilyId) return;
  if (!confirm(`確定刪除「${item.category || "這筆記錄"}」${formatTwd(item.amount)}？此操作無法復原。`)) return;
  try {
    await deleteDoc(doc(db, "families", activeFamilyId, "transactions", item.id));
    if (editingTransactionId === item.id) resetTransactionForm();
    setTransactionMessage("收支記錄已刪除。");
    invalidateTransactions();
    await loadTransactions(activeFamilyId);
  } catch (error) {
    console.error("刪除收支記錄失敗", error);
    setTransactionMessage("刪除失敗：" + (error.code || error.message || "未知錯誤"), true);
  }
}
function showFinanceView(view="add") {
  const views={add:"financeViewAdd",details:"financeViewDetails",monthly:"financeViewMonthly",report:"financeViewReport",backup:"financeViewBackup",analysis:"financeViewAnalysis",recurring:"financeViewRecurring",budget:"financeViewBudget"};
  if(!views[view])view="add";
  Object.entries(views).forEach(([key,id])=>{ $(id).hidden=key!==view; });
  $("financeViewSelect").value=view;
  $("financeToolbar").hidden=!["details","analysis","budget"].includes(view);
  if(view==="report"){
    const year=Number($("reportYear").value)||new Date().getFullYear(),range=yearRange(year);
    ensureTransactionsRange(activeFamilyId,range.start,range.end).then(renderAnnualReport)
      .catch(error=>console.error("載入年度報表失敗",error));
  }
  if(view==="monthly")loadMonthlyReport();
  if(view==="analysis")renderTransactions();
  if(view==="recurring")renderRecurringItems();
  if(view==="budget")renderBudget($("financeMonth").value||localMonthValue(),transactions.filter(item=>(item.date||"").startsWith($("financeMonth").value||localMonthValue())&&item.type==="expense"));
}
async function openFinanceModule(view="add") {
  if (!activeUser || !activeFamilyId) { $("accountModal").hidden = false; $("accountMenuToggle").setAttribute("aria-expanded","true"); setFamilyMessage("請先建立或選擇家庭，再使用家庭記帳。",true); return; }
  $("financeModal").hidden = false;
  showFinanceView(view);
  $("accountModal").hidden = true; $("accountMenuToggle").setAttribute("aria-expanded","false");
  $("transactionType").value = "expense"; $("recurringInlineFields").hidden = true;
  $("financeFamilyName").textContent = $("activeFamilyName").textContent;
  $("financeMonth").value ||= localMonthValue();
  if(!editingTransactionId&&!editingRecurringId)setTxDateTime(localDateTimeValue());
  $("closeFinanceButton").focus();
  await Promise.all([
    refreshActiveMembers(),
    loadCategorySettings(activeFamilyId),
    loadTransactions(activeFamilyId),
    loadRecurringItems(activeFamilyId),
    loadBudget(activeFamilyId),
    loadFinanceAccounts(),
  ]);
  renderTransactions();
}


function addRecurringCycle(dateValue,cycle){
 const [year,month,day]=dateValue.split("-").map(Number),increment=cycle==="quarterly"?3:cycle==="yearly"?12:1;
 const total=year*12+month-1+increment,nextYear=Math.floor(total/12),nextMonth=total%12+1,lastDay=new Date(Date.UTC(nextYear,nextMonth,0)).getUTCDate();
 return nextYear+"-"+String(nextMonth).padStart(2,"0")+"-"+String(Math.min(day,lastDay)).padStart(2,"0");
}
function recurringMessage(text,error=false){message("transactionMessage",text,error);}
async function loadRecurringItems(familyId){
 if(!familyId||!activeUser)return;const seq=nextLoaderSeq("recurring"),user=activeUser;$("recurringList").textContent="正在載入固定項目…";
 try{const snap=await getDocs(collection(db,"families",familyId,"recurringItems"));if(!isCurrentLoader("recurring",seq)||activeFamilyId!==familyId||activeUser?.uid!==user.uid)return;recurringItems=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.nextDueDate||"").localeCompare(b.nextDueDate||""));renderRecurringItems();}
 catch(error){if(!isCurrentLoader("recurring",seq)||activeFamilyId!==familyId||activeUser?.uid!==user.uid)return;console.error("載入固定項目失敗",error);$("recurringList").textContent="固定項目載入失敗："+(error.code||error.message||"未知錯誤");}
}
function renderRecurringItems(){
 updateTodayRecurring();
 const host=$("recurringList");host.replaceChildren();$("recurringCount").textContent=recurringItems.length+" 項";
 if(!recurringItems.length){host.textContent="尚無固定支出項目。";return;}
 const today=localDateValue();
 recurringItems.forEach(item=>{
  const row=document.createElement("article");row.className="recurring-item";const main=document.createElement("div");main.className="recurring-main";
  const title=document.createElement("strong");title.textContent=(item.name||"未命名項目")+" · "+formatTwd(item.amount);
  const status=document.createElement("span");status.className="recurring-status"+(item.active?"":" paused");status.textContent=item.active?"啟用中":"已暫停";title.append(status);
  const small=document.createElement("small");small.textContent=("固定支出")+" · "+(item.type==="income"?"收入":"支出")+" · "+paymentLabel(item.paymentMethod)+(accountName(item.accountId)?"："+accountName(item.accountId):"")+" · "+({monthly:"每月",quarterly:"每季",yearly:"每年"}[item.cycle]||"週期未設定")+" · 下次到期："+(item.nextDueDate||"未設定")+(item.note?" · "+item.note:"");main.append(title,small);
  const actions=document.createElement("div");actions.className="recurring-actions";
  const canManage=activeRole==="owner"||activeRole==="admin"||item.createdBy===activeUser?.uid;
  const toggle=document.createElement("button");toggle.type="button";toggle.textContent=item.active?"暫停":"恢復";toggle.addEventListener("click",()=>toggleRecurring(item));
  const remove=document.createElement("button");remove.type="button";remove.textContent="刪除";remove.addEventListener("click",()=>removeRecurring(item));
  const edit=document.createElement("button");edit.type="button";edit.textContent="編輯";edit.disabled=!canManage;edit.addEventListener("click",()=>beginEditRecurring(item));
  [toggle,remove].forEach(b=>b.disabled=!canManage);actions.append(edit,toggle,remove);row.append(main,actions);host.append(row);
 });
}
function beginEditRecurring(item){
 if(!(activeRole==="owner"||activeRole==="admin"||item.createdBy===activeUser?.uid))return;
 editingRecurringId=item.id;editingTransactionId=null;
 $("transactionType").value="fixed";$("recurringInlineFields").hidden=false;
 $("transactionAmount").value=item.amount??"";
 renderTransactionCategoryOptions(item.category||"其他支出");
 $("transactionDate").value=(item.nextDueDate||localDateValue())+"T00:00";
 $("transactionNote").value=item.note||"";
 $("transactionPaymentMethod").value=["card","transfer"].includes(item.paymentMethod)?item.paymentMethod:"cash";
 refreshAccountOptions({accountId:item.accountId});
 $("recurringName").value=item.name||"";
 $("recurringCycle").value=item.cycle||"monthly";
 $("recurringNextDate").value=item.nextDueDate||localDateValue();
 $("transactionFormTitle").textContent="編輯固定支出項目";
 $("saveTransactionButton").textContent="儲存固定支出修改";
 $("cancelEditTransactionButton").hidden=false;
 setTransactionMessage("正在編輯固定支出項目。");
 openTransactionEditModal("修改固定支出");
}
async function toggleRecurring(item){
 if(!(activeRole==="owner"||activeRole==="admin"||item.createdBy===activeUser?.uid))return;
 try{await updateDoc(doc(db,"families",activeFamilyId,"recurringItems",item.id),{active:!item.active,updatedAt:serverTimestamp()});await loadRecurringItems(activeFamilyId);if(!item.active){await autoGenerateDueRecurring(activeFamilyId);await loadTransactions(activeFamilyId);}}catch(error){recurringMessage("狀態更新失敗："+(error.code||error.message||"未知錯誤"),true);}
}
async function removeRecurring(item){
 if(!(activeRole==="owner"||activeRole==="admin"||item.createdBy===activeUser?.uid))return;if(!confirm("確定刪除「"+item.name+"」？已產生的歷史收支紀錄不會一併刪除。"))return;
 try{await deleteDoc(doc(db,"families",activeFamilyId,"recurringItems",item.id));if(editingRecurringId===item.id)resetTransactionForm();recurringMessage("固定項目已刪除；既有收支紀錄保留。");await loadRecurringItems(activeFamilyId);}catch(error){recurringMessage("刪除失敗："+(error.code||error.message||"未知錯誤"),true);}
}
async function generateRecurringTransactions(item,{auto=false}={}){
 if(!activeUser||!activeFamilyId||!item.active||item.nextDueDate>localDateValue())return 0;const familyId=activeFamilyId,today=localDateValue();let created=0,advanced=0;
 try{for(let i=0;i<24;i++){const recurringRef=doc(db,"families",familyId,"recurringItems",item.id);
  const result=await runTransaction(db,async tx=>{const snap=await tx.get(recurringRef);if(!snap.exists())return {advanced:false,created:false};const current=snap.data();
   if(!current.active||!current.nextDueDate||current.nextDueDate>today)return {advanced:false,created:false};
   const dueDate=current.nextDueDate,transactionId="rec_"+item.id+"_"+dueDate.replace(/-/g,""),transactionRef=doc(db,"families",familyId,"transactions",transactionId),existing=await tx.get(transactionRef);
   if(!existing.exists()){const displayName=($("profileName").value.trim()||activeUser.displayName||activeUser.email||"家庭成員").slice(0,40);
    tx.set(transactionRef,{type:current.type,amount:current.amount,category:current.category,paymentMethod:["card","transfer"].includes(current.paymentMethod)?current.paymentMethod:"cash",accountId:current.accountId||"",fromAccountId:"",toAccountId:"",cardAccountId:"",date:dueDate,note:current.note||"",createdBy:activeUser.uid,createdByName:displayName,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});}
   tx.update(recurringRef,{nextDueDate:addRecurringCycle(dueDate,current.cycle),updatedAt:serverTimestamp()});return {advanced:true,created:!existing.exists()};});
  if(!result.advanced)break;advanced++;if(result.created)created++;}
  if(!auto){invalidateTransactions();await Promise.all([loadRecurringItems(familyId),loadTransactions(familyId)]);recurringMessage("已處理 "+advanced+" 個到期週期，新增 "+created+" 筆帳目；重複操作不會重複入帳。");}
  return created;
 }catch(error){console.error("產生週期帳目失敗",error);if(!auto)recurringMessage("產生帳目失敗："+(error.code||error.message||"未知錯誤")+"。請確認第七階段 Firestore Rules 已發布。",true);return 0;}
}
let autoRecurringRunning=false;
async function autoGenerateDueRecurring(familyId){
 if(!activeUser||!familyId||autoRecurringRunning)return;
 const today=localDateValue();
 const due=recurringItems.filter(item=>item.active&&item.nextDueDate&&item.nextDueDate<=today&&(activeRole==="owner"||activeRole==="admin"||item.createdBy===activeUser.uid));
 updateTodayRecurring();
 if(!due.length)return;
 autoRecurringRunning=true;let created=0;
 try{for(const item of due)created+=await generateRecurringTransactions(item,{auto:true});}
 finally{autoRecurringRunning=false;}
 if(created>0){invalidateTransactions();showToast("✅ 已自動產生 "+created+" 筆固定支出");}
 await loadRecurringItems(familyId);
}
function updateTodayRecurring(){
 const el=$("todayRecurring");if(!el)return;
 const next=recurringItems.filter(i=>i.active&&i.nextDueDate).sort((a,b)=>a.nextDueDate.localeCompare(b.nextDueDate))[0];
 el.textContent=next?(next.nextDueDate.slice(5).replace("-","/")+" "+(next.name||"固定支出")+" "+formatTwd(next.amount)):"尚無啟用中的固定支出";
}

let handledInviteCode="";
function openInviteFromUrl(){
  const invite=(new URLSearchParams(location.search).get("invite")||"").trim().toUpperCase();
  if(!invite||invite===handledInviteCode)return;
  handledInviteCode=invite;
  $("inviteCodeInput").value=invite;
  $("accountModal").hidden=false;
  $("accountMenuToggle").setAttribute("aria-expanded","true");
  setFamilyMessage("已帶入邀請碼，確認後按「驗證並加入」。");
  requestAnimationFrame(()=>{
    $("joinFamilyForm").scrollIntoView({behavior:"smooth",block:"center"});
    $("joinFamilyButton").focus({preventScroll:true});
  });
}

if (configReady) {
  try {
    auth = sharedAuth; db = sharedDb;
    if($("authStatus")) $("authStatus").textContent = "連線初始化中";
    if($("accountHint")) $("accountHint").textContent = "Firebase 設定已載入，正在確認登入狀態。";
    onAuthStateChanged(auth, async user => {
      activeUser = user; activeFamilyId = null; activeRole = null; families = []; activeMembers.clear(); profileDisplayName = ""; transactions = []; loadedTxRanges = []; currentBudget = null; clearSharedCache(); if(!user)foodModule?.reset();
      if($("accountTitle")) $("accountTitle").textContent = user ? (user.displayName || user.email || "已登入") : "尚未登入";
      if($("accountHint")) $("accountHint").textContent = user ? "Google 帳號已驗證，可管理個人資料及家庭空間。" : "Firebase 已完成初始化；請使用 Google 帳號登入。";
      if($("authStatus")) $("authStatus").textContent = user ? "已登入" : "Firebase 已連線";
      $("loginButton").textContent = user ? "登出" : "Google 登入";
      await loadProfile(user);
      if (user && activeUser?.uid === user.uid) openInviteFromUrl();
    }, error => {
      console.error("Firebase Auth 狀態監聽失敗", error);
      if($("authStatus")) $("authStatus").textContent = "登入服務異常";
      if($("accountHint")) $("accountHint").textContent = "登入狀態讀取失敗：" + (error.message || error.code || "未知錯誤");
    });
  } catch (err) {
    console.error("Firebase 初始化失敗", err);
    if($("authStatus")) $("authStatus").textContent = "初始化失敗";
    if($("accountHint")) $("accountHint").textContent = "Firebase 初始化失敗：" + (err.message || err.code || "未知錯誤");
  }
} else {
  if($("accountHint")) $("accountHint").textContent = "Firebase 設定檔仍有必要欄位未填寫，請確認 config/firebase-config.js。";
  if($("authStatus")) $("authStatus").textContent = "設定未完成";
}

$("loginButton").addEventListener("click", async () => {
  if (!auth) { alert("Firebase 尚未完成初始化，請確認 config/firebase-config.js。"); return; }
  try { if (auth.currentUser) await signOut(auth); else await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (err) { console.error("Google 登入／登出失敗", err); alert("登入／登出未完成：" + (err.code || err.message || err)); }
});
$("profileForm").addEventListener("submit", async event => {
  event.preventDefault();
  const user = activeUser, displayName = $("profileName").value.trim(), button = $("saveProfileButton");
  if (!user || !db || !displayName || displayName.length > 40) { setProfileMessage("名稱請輸入 1 至 40 個字元，並確認已登入。", true); return; }
  setBusy(button, true, "儲存中…"); setProfileMessage("正在安全地儲存至個人資料空間…");
  try {
    const ref = doc(db, "users", user.uid), snapshot = await getDoc(ref);
    const payload = { displayName, updatedAt: serverTimestamp() };
    if (!snapshot.exists()) payload.createdAt = serverTimestamp();
    await setDoc(ref, payload, { merge: true });
    profileDisplayName = displayName;
    updateCachedProfileName(user.uid, displayName);
    // 改名要同步到每個家庭的成員文件，成員清單與各筆資料的建立者顯示才會跟著變。
    let familyIds = families.map(f => f.id);
    if (!familyIds.length) {
      familyIds = (await loadSharedFamilies(user.uid)).map(f => f.id);
    }
    const failed = await syncOwnMemberName(user, displayName, familyIds);
    if (activeUser?.uid === user.uid) {
      const own = activeMembers.get(user.uid);
      if (own) activeMembers.set(user.uid, { ...own, displayName });
      window.dispatchEvent(new CustomEvent("lifehub:profile-name", { detail: { uid: user.uid, displayName } }));
      if($("accountTitle")) $("accountTitle").textContent = displayName; $("profileAvatar").textContent = displayName.charAt(0).toUpperCase();
      await refreshCurrentFamily();
      setProfileMessage(failed
        ? "個人資料已儲存，但有 " + failed + " 個家庭的成員名稱未能同步；請確認最新版 Firestore Rules 已發布，再按一次儲存。"
        : "儲存成功，家庭成員名稱與各筆資料的建立者顯示已同步為新名稱。", !!failed);
    }
  } catch (error) {
    console.error("儲存個人資料失敗", error);
    setProfileMessage("儲存失敗：" + (error.code || error.message || "未知錯誤") + "。請確認 Firestore Rules。", true);
  } finally { setBusy(button, false); }
});
$("createFamilyForm").addEventListener("submit", createFamily);
$("joinFamilyForm").addEventListener("submit", joinFamily);
$("createInviteButton").addEventListener("click", createInvite);
$("leaveFamilyButton").addEventListener("click", leaveFamily);
$("deleteFamilyButton").addEventListener("click", deleteFamily);
document.querySelectorAll("[data-open-finance]").forEach(button=>button.addEventListener("click",()=>openFinanceModule(button.dataset.openFinance)));
$("openFoodButton").addEventListener("click",()=>{
  foodModule.open();
});

$("closeFinanceButton").addEventListener("click", () => { if(!$("transactionEditModal").hidden)resetTransactionForm(); $("financeModal").hidden = true; });
$("closeTransactionEditButton").addEventListener("click",resetTransactionForm);
$("transactionEditModal").addEventListener("click",event=>{if(event.target.matches("[data-close-transaction-edit]"))resetTransactionForm();});
$("financeModal").addEventListener("click", event => { if(event.target.matches("[data-close-finance]")) $("financeModal").hidden=true; });
document.addEventListener("keydown", event => { if(event.key==="Escape" && !$("transactionEditModal").hidden){resetTransactionForm();} else if(event.key==="Escape" && !$("financeModal").hidden) $("financeModal").hidden=true; else if(event.key==="Escape" && !$("accountModal").hidden){$("accountModal").hidden=true;$("accountMenuToggle").setAttribute("aria-expanded","false");} });
$("accountMenuToggle").addEventListener("click", () => { $("accountModal").hidden=false; $("accountMenuToggle").setAttribute("aria-expanded","true"); $("closeAccountButton").focus(); });
$("closeAccountButton").addEventListener("click",()=>{ $("accountModal").hidden=true; $("accountMenuToggle").setAttribute("aria-expanded","false"); });
$("accountModal").addEventListener("click",event=>{if(event.target.matches("[data-close-account]")){$("accountModal").hidden=true;$("accountMenuToggle").setAttribute("aria-expanded","false");}});

$("transactionType").addEventListener("change",event=>{const fixed=event.target.value==="fixed";if(!fixed)editingRecurringId=null;$("recurringInlineFields").hidden=!fixed;renderTransactionCategoryOptions();refreshAccountOptions();if(fixed&&!editingRecurringId){$("recurringNextDate").value=($("transactionDate").value||localDateTimeValue()).slice(0,10);$("recurringName").value=$("transactionNote").value.trim();$("transactionFormTitle").textContent="新增一筆收支";$("saveTransactionButton").textContent="新增記錄";}});
$("transactionForm").addEventListener("submit", saveTransaction);
$("cancelEditTransactionButton").addEventListener("click", resetTransactionForm);
$("financeMonth").addEventListener("change", () => { loadTransactions(activeFamilyId); loadBudget(activeFamilyId); });
$("transactionPaymentMethod").addEventListener("change",()=>refreshAccountOptions());
$("financeRefreshButton").addEventListener("click", async () => { invalidateTransactions(); refreshActiveMembers(); await loadRecurringItems(activeFamilyId); await autoGenerateDueRecurring(activeFamilyId); loadTransactions(activeFamilyId); loadBudget(activeFamilyId); });
$("budgetForm").addEventListener("submit",saveBudget);
renderBudgetCategoryInputs();
$("categoryManagerType").addEventListener("change",renderCategoryManager);
$("addCategoryButton").addEventListener("click",addCategory);
$("newCategoryName").addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();addCategory();}});
renderTransactionCategoryOptions();
$("financeViewSelect").addEventListener("change",event=>showFinanceView(event.target.value));
$("monthlyReportMonth").value=localMonthValue();
$("monthlyReportMonth").addEventListener("change",loadMonthlyReport);
$("monthlyPrevButton").addEventListener("click",()=>{$("monthlyReportMonth").value=shiftMonth($("monthlyReportMonth").value||localMonthValue(),-1);loadMonthlyReport();});
$("monthlyNextButton").addEventListener("click",()=>{$("monthlyReportMonth").value=shiftMonth($("monthlyReportMonth").value||localMonthValue(),1);loadMonthlyReport();});
let transactionSearchTimer=0;
$("transactionSearch").addEventListener("input",()=>{
  clearTimeout(transactionSearchTimer);
  transactionSearchTimer=setTimeout(renderTransactions,180);
});
["transactionFilterType","transactionFilterCategory","transactionAmountMin","transactionAmountMax"].forEach(id=>$(id).addEventListener("input",renderTransactions));
["transactionDateFrom","transactionDateTo"].forEach(id=>$(id).addEventListener("input",()=>loadTransactions(activeFamilyId)));
$("clearTransactionFilters").addEventListener("click",()=>{clearTimeout(transactionSearchTimer);$("transactionSearch").value="";$("transactionFilterType").value="all";$("transactionFilterCategory").value="all";$("transactionDateFrom").value="";$("transactionDateTo").value="";$("transactionAmountMin").value="";$("transactionAmountMax").value="";renderTransactions();});
$("reportYear").innerHTML=Array.from({length:6},(_,i)=>{const y=new Date().getFullYear()-i;return '<option value="'+y+'">'+y+'</option>';}).join("");
$("reportYear").addEventListener("change",()=>{
  const year=Number($("reportYear").value)||new Date().getFullYear(),range=yearRange(year);
  ensureTransactionsRange(activeFamilyId,range.start,range.end).then(renderAnnualReport)
    .catch(error=>console.error("載入年度報表失敗",error));
});
$("exportJsonButton").addEventListener("click",exportJsonBackup);
$("importJsonInput").addEventListener("change",event=>importJsonBackup(event.target.files?.[0]));
let xlsxPromise=null;
function loadXlsx(){
  if(window.XLSX)return Promise.resolve(window.XLSX);
  if(!xlsxPromise)xlsxPromise=new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    script.onload=()=>window.XLSX?resolve(window.XLSX):reject(new Error("XLSX 未載入"));
    script.onerror=()=>{xlsxPromise=null;reject(new Error("XLSX 載入失敗"));};
    document.head.append(script);
  });
  return xlsxPromise;
}
$("exportXlsxButton").addEventListener("click", async () => {
  const button=$("exportXlsxButton");setBusy(button,true,"匯出中…");
  try{
    const XLSX=await loadXlsx();
    const month=$("financeMonth").value||localMonthValue(),range=monthRange(month);
    await ensureTransactionsRange(activeFamilyId,range.start,range.end);
    await loadFinanceAccounts();const rows=transactions.filter(x=>(x.date||"").startsWith(month)).map(x=>({"日期":x.date,"收支類型":txTypeLabel(x.type),"分類":x.category||"未分類","付款方式":paymentLabel(x.paymentMethod),"帳戶":x.type==="transfer"?accountName(x.fromAccountId)+"→"+accountName(x.toAccountId):accountName(x.accountId),"金額":x.amount,"備註":x.note||"","建立者":memberDisplayName(x.createdBy,x.createdByName)}));
    const sheet=XLSX.utils.json_to_sheet(rows);const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,"收支明細");XLSX.writeFile(book,"LifeHub_家庭收支_"+month+".xlsx");
  }catch(error){console.error(error);setTransactionMessage("Excel 匯出失敗，請確認網路後再試。",true);}
  finally{setBusy(button,false);}
});
$("recurringNextDate").value = localDateValue();
$("recurringInlineFields").hidden = true;
setTxDateTime(localDateTimeValue());
addEventListener("online", async () => {
  try { const { waitForPendingWrites } = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js"); await waitForPendingWrites(db); } catch {}
  document.dispatchEvent(new CustomEvent("lifehub-writes-synced"));
  if (activeFamilyId) { invalidateTransactions(); loadTransactions(activeFamilyId); }
});
refreshAccountOptions();
showFinanceView("add");
$("financeMonth").value = localMonthValue();
$("themeToggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next; localStorage.setItem("lifehub-theme", next);
  $("themeToggle").textContent = next === "dark" ? "☀" : "☾";
});
const savedTheme = localStorage.getItem("lifehub-theme") || "light";
document.documentElement.dataset.theme = savedTheme; $("themeToggle").textContent = savedTheme === "dark" ? "☀" : "☾";

// Style switcher: 6 styles x light/dark, persisted, anti-flash in head.
const STYLE_NAMES={cute:"可愛風",tech:"科技風",literary:"文青風",industrial:"工業風",minimal:"極簡風",retro:"復古風"};
const STYLE_THEME_COLOR={cute:"#fff7f3",tech:"#0a0f1c",literary:"#f7f2e7",industrial:"#d8d8d4",minimal:"#f6f5f4",retro:"#fdf3d8"};
function applyStyle(style){
  if(!STYLE_NAMES[style])style="cute";
  document.documentElement.dataset.style=style;
  localStorage.setItem("lifehub-style",style);
  document.querySelectorAll("[data-style-option]").forEach(b=>b.setAttribute("aria-checked",String(b.dataset.styleOption===style)));
  const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute("content",STYLE_THEME_COLOR[style]);
}
applyStyle(localStorage.getItem("lifehub-style")||"cute");
$("styleToggle").addEventListener("click",e=>{
  e.stopPropagation();
  const menu=$("styleMenu");const open=menu.hidden;
  menu.hidden=!open;$("styleToggle").setAttribute("aria-expanded",String(open));
});
document.querySelectorAll("[data-style-option]").forEach(b=>b.addEventListener("click",()=>{
  applyStyle(b.dataset.styleOption);
  $("styleMenu").hidden=true;$("styleToggle").setAttribute("aria-expanded","false");
}));
document.addEventListener("click",e=>{
  if(!$("styleMenu").hidden&&!e.target.closest(".style-switcher")){
    $("styleMenu").hidden=true;$("styleToggle").setAttribute("aria-expanded","false");
  }
});
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!$("styleMenu").hidden){
    $("styleMenu").hidden=true;$("styleToggle").setAttribute("aria-expanded","false");$("styleToggle").focus();
  }
});

document.querySelectorAll(".sort-btn").forEach(btn=>btn.addEventListener("click",()=>{
  const k=btn.dataset.sort;
  if(window._txSortKey===k)window._txSortDir=-(window._txSortDir||-1);
  else{window._txSortKey=k;window._txSortDir=k==="date"?-1:1;}
  if(typeof renderTransactions==="function")renderTransactions();
}));
initTxTimeSelects();
const _wc=document.getElementById("weatherCollapseButton");
if(_wc){const apply=()=>{const c=localStorage.getItem("weatherCollapsed")==="1";
  document.querySelector(".weather-dashboard")?.classList.toggle("weather-collapsed",c);
  _wc.textContent=c?"▸":"▾";};
  _wc.addEventListener("click",()=>{localStorage.setItem("weatherCollapsed",localStorage.getItem("weatherCollapsed")==="1"?"0":"1");apply();});
  apply();}
