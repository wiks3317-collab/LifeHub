import {onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {collection,doc,getDoc,getDocs,addDoc,setDoc,updateDoc,deleteDoc,serverTimestamp,query,where,orderBy,limit,startAfter,getCountFromServer,getAggregateFromServer,sum,deleteField} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import {auth,db} from "./firebase-init.js?v=20270102s";
import {loadSharedProfile,loadSharedFamilies,loadSharedMembers,clearSharedCache} from "./shared-data.js?v=20270102s";
import {computeBalances,assetValue,isLinkedAsset,isAccountAsset} from "./account-link.js?v=20270102s";
import {isLoanAsset,hasLoanTerms,monthlyPayment,nextSplit,remainingPeriods,addMonthsClamped,firstDueDate,loanState} from "./loan.js?v=20270102s";
const $=id=>document.getElementById(id);
let user=null,profileName="",families=[],familyId="",members=[],notes=[],assets=[],vehicles=[],vehicleServices=[],fuelLogs=[],shoppingItems=[],savingsGoals=[],pocketPlaces=[],editIds={note:"",asset:"",vehicle:"",savings:""};
// 延遲載入狀態：首頁只載摘要（count/彙總/最近一筆），完整清單點開模組才抓，
// 記事與保養紀錄分頁 30 筆一頁。
const PAGE_SIZE=30;
let notesCursor=null,notesHasMore=false,notesLoaded=false;
let notesSummary={count:0,pinned:0,latestTitle:""};
let assetsLoaded=false;let linkedTxs=[],assetBalances=new Map(),loanStates=new Map(),editingLoanOriginal=null,loanGenerating=false;
let servicesCursor=null,servicesHasMore=false,servicesLoaded=false,serviceCount=0;
function resetPaging(){notesCursor=null;notesHasMore=false;notesLoaded=false;assetsLoaded=false;servicesCursor=null;servicesHasMore=false;servicesLoaded=false;}
const loaderSeq={families:0,members:0,notes:0,assets:0,vehicles:0,shopping:0,savings:0,pocket:0};
const nextLoaderSeq=key=>++loaderSeq[key];
const isCurrentLoader=(key,seq)=>loaderSeq[key]===seq;
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=n=>new Intl.NumberFormat("zh-TW",{style:"currency",currency:"TWD",maximumFractionDigits:0}).format(Number(n)||0);
const say=(id,msg,bad=false)=>{const el=$(id);el.textContent=msg;el.classList.toggle("error",bad);};
const familyCol=name=>collection(db,"families",familyId,name);
// 記事更新者名稱以 uid 對照目前成員最新名稱，updatedByName 快照只作已離開成員的備援。
const memberDisplayName=(uid,fallback="")=>{const m=uid?members.find(x=>x.uid===uid):null;return (m&&typeof m.displayName==="string"&&m.displayName.trim())?m.displayName:(fallback||"");};

function populateAssetOwners(selectedUid=""){
 const sel=$("assetOwner");if(!sel)return;
 const cur=selectedUid||sel.value||user?.uid||"";
 const list=members.length?members:(user?[{uid:user.uid,displayName:profileName||user.displayName||"我"}]:[]);
 sel.replaceChildren(...list.map(m=>new Option(memberDisplayName(m.uid,m.displayName)||"家庭成員",m.uid)));
 if(cur&&list.some(m=>m.uid===cur))sel.value=cur;
 else if(user)sel.value=user.uid;
}
const assetOwnerName=x=>memberDisplayName(x.ownerUid,x.ownerName)||memberDisplayName(x.createdBy,x.createdByName)||"家庭成員";
async function loadMembers(force=false){
 const seq=nextLoaderSeq("members"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){members=[];return;}
 try{
  const list=await loadSharedMembers(targetFamilyId,{force});
  if(!isCurrentLoader("members",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
  members=list;populateAssetOwners();
 }catch(e){console.warn("載入家庭成員名稱失敗",e);}
}
function setFamilyOptions(){const name=families.find(f=>f.id===familyId)?.name||"—";["noteFamilyName","assetFamilyName","vehicleFamilyName"].forEach(id=>{$(id).textContent=name;});}
async function loadFamilies(){
 const seq=nextLoaderSeq("families"),uid=user.uid;
 families=await loadSharedFamilies(uid);
 if(!isCurrentLoader("families",seq)||user?.uid!==uid)return;
 familyId=families[0]?.id||"";setFamilyOptions();resetPaging();
 notes=[];assets=[];vehicles=[];vehicleServices=[];fuelLogs=[];
 await loadMembers();
 ["openNotesButton","openAssetsButton","openVehiclesButton"].forEach(id=>$(id).disabled=!familyId);
 const hint=$("lifeModulesFamilyHint");hint.hidden=!!familyId;
 await loadHomeSummaries();
}
const SUMMARY_SNAPSHOT_KEY="lifehub-home-summaries";
function renderSummarySnapshot(){
 try{
  const s=JSON.parse(localStorage.getItem(SUMMARY_SNAPSHOT_KEY)||"null");
  if(!s||s.familyId!==familyId)return;
  notesSummary=s.notesSummary||notesSummary;serviceCount=s.serviceCount||0;
  updateNotesHomeSummary();
  updateAssetsHomeSummary(s.assetsTotal||0,s.liabilitiesTotal||0);
  $("vehiclesHomeCount").textContent=(s.vehicleCount||0)+" 輛車輛";
  $("vehiclesHomeDeadlines").textContent=(s.dueSoon||0)+" 項期限需留意";
  $("vehiclesHomeServices").textContent="保養／維修紀錄 "+serviceCount+" 筆";
 }catch(e){}
}
function saveSummarySnapshot(){
 try{
  const today=new Date();today.setHours(0,0,0,0);
  const dueSoon=vehicles.reduce((count,v)=>count+[v.insurance,v.inspection,v.licenseTax,v.fuelTax].filter(value=>{
   if(!value)return false;const date=new Date(value+"T00:00:00");return Math.ceil((date-today)/86400000)<=30;
  }).length,0);
  localStorage.setItem(SUMMARY_SNAPSHOT_KEY,JSON.stringify({
   familyId,notesSummary,serviceCount,vehicleCount:vehicles.length,dueSoon,
   assetsTotal:Number(($("assetsHomeTotal").textContent||"").replace(/[^0-9.-]/g,""))||0,
   liabilitiesTotal:Number(($("assetsHomeLiability").textContent||"").replace(/[^0-9.-]/g,""))||0,
  }));
 }catch(e){}
}
async function loadHomeSummaries(){
 if(!familyId){notesSummary={count:0,pinned:0,latestTitle:""};serviceCount=0;updateNotesHomeSummary();updateAssetsHomeSummary(0,0);updateVehiclesHomeSummary();return;}
 renderSummarySnapshot(); // 先顯示上次摘要，背景抓最新後覆蓋
 await Promise.allSettled([loadNotesSummary(),loadAssetsSummary(),loadVehiclesSummary(),loadShoppingCount(),loadSavingsGoals(),loadPocketPlaces()]);
 saveSummarySnapshot();
}
window.addEventListener("lifehub:shared-refreshed",event=>{
 if(!user)return;
 if(event.detail?.kind==="families")loadFamilies();
 else if(event.detail?.kind==="members")loadMembers();
});
function chooseFamily(id){
 familyId=id;setFamilyOptions();resetPaging();
 notes=[];assets=[];vehicles=[];vehicleServices=[];fuelLogs=[];shoppingItems=[];savingsGoals=[];pocketPlaces=[];
 return (async()=>{await loadMembers();await loadHomeSummaries();})();
}
async function loadShoppingCount(){
 const targetFamilyId=familyId,uid=user?.uid;
 try{
  const snap=await getCountFromServer(query(collection(db,"families",targetFamilyId,"shoppingItems"),where("done","==",false)));
  if(user?.uid!==uid||familyId!==targetFamilyId)return;
  updateShoppingHomeCount(snap.data().count);
 }catch(e){ /* Rules 未發布新版時先顯示 —，不擋其他摘要 */ if(user?.uid===uid&&familyId===targetFamilyId)$("shoppingHomeCount").textContent="🛒 待買 — 項"; }
}
function updateShoppingHomeCount(openCount){
 $("shoppingHomeCount").textContent="🛒 待買 "+openCount+" 項";
 $("shoppingTabCount").textContent=openCount?"（"+openCount+"）":"";
}
function updateNotesHomeSummary(){
 $("notesHomeCount").textContent=notesSummary.count+" 則記事";
 $("notesHomePinned").textContent=notesSummary.pinned+" 則置頂";
 $("notesHomeLatest").textContent=notesSummary.count?"最近："+(notesSummary.latestTitle||"未命名記事"):"最近更新：尚無記事";
}
async function loadNotesSummary(){
 const targetFamilyId=familyId,uid=user?.uid;
 const col=collection(db,"families",targetFamilyId,"notes");
 const [countSnap,pinnedSnap,latestSnap]=await Promise.all([
  getCountFromServer(col),
  getCountFromServer(query(col,where("pinned","==",true))),
  getDocs(query(col,orderBy("updatedAt","desc"),limit(1))),
 ]);
 if(user?.uid!==uid||familyId!==targetFamilyId)return;
 notesSummary={count:countSnap.data().count,pinned:pinnedSnap.data().count,latestTitle:latestSnap.docs[0]?.data().title||""};
 updateNotesHomeSummary();
}
async function loadAssetsSummary(){await loadAssets();}
async function loadVehiclesSummary(){
 const targetFamilyId=familyId,uid=user?.uid;
 const [vehicleSnap,countSnap]=await Promise.all([
  getDocs(query(collection(db,"families",targetFamilyId,"vehicles"),orderBy("updatedAt","desc"))),
  getCountFromServer(collection(db,"families",targetFamilyId,"vehicleMaintenance")),
 ]);
 if(user?.uid!==uid||familyId!==targetFamilyId)return;
 vehicles=vehicleSnap.docs.map(d=>({id:d.id,...d.data()}));
 serviceCount=countSnap.data().count;
 updateVehiclesHomeSummary();
}
function updateAssetsHomeSummary(totalAssets,totalLiabilities){
 $("assetsHomeTotal").textContent=money(totalAssets);
 $("assetsHomeLiability").textContent=money(totalLiabilities);
 $("assetsHomeNet").textContent=money(totalAssets-totalLiabilities);
}
function updateVehiclesHomeSummary(){
 const today=new Date();today.setHours(0,0,0,0);
 const dueSoon=vehicles.reduce((count,v)=>count+[v.insurance,v.inspection,v.licenseTax,v.fuelTax].filter(value=>{
  if(!value)return false;const date=new Date(value+"T00:00:00");return Math.ceil((date-today)/86400000)<=30;
 }).length,0);
 $("vehiclesHomeCount").textContent=vehicles.length+" 輛車輛";
 $("vehiclesHomeDeadlines").textContent=dueSoon+" 項期限需留意";
 $("vehiclesHomeServices").textContent="保養／維修紀錄 "+serviceCount+" 筆";
 const todayVehicle=$("todayVehicle");if(todayVehicle){todayVehicle.textContent=vehicles.length?(dueSoon?"30 天內 "+dueSoon+" 項期限需留意":"30 天內無到期期限"):"尚無車輛";$("todayVehicleChip")?.classList.toggle("budget-near-text",dueSoon>0);}
}
async function loadNotes(reset=false){
 const seq=nextLoaderSeq("notes"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){notes=[];return renderNotes();}
 if(reset){notes=[];notesCursor=null;notesHasMore=false;}
 const constraints=[orderBy("updatedAt","desc"),limit(PAGE_SIZE+1)];
 if(notesCursor)constraints.push(startAfter(notesCursor));
 const s=await getDocs(query(collection(db,"families",targetFamilyId,"notes"),...constraints));
 if(!isCurrentLoader("notes",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 notesHasMore=s.docs.length>PAGE_SIZE;
 const page=s.docs.slice(0,PAGE_SIZE);
 notesCursor=page.length?page[page.length-1]:notesCursor;
 const known=new Set(notes.map(n=>n.id));
 notes=[...notes,...page.filter(d=>!known.has(d.id)).map(d=>({id:d.id,...d.data()}))];
 notesLoaded=true;
 renderNotes();
}
function renderNotes(){
 const host=$("notesList");host.replaceChildren();
 if(!notes.length){host.innerHTML='<p class="life-empty">'+(notesLoaded?"目前沒有記事，新增第一則家庭記事吧。":"開啟記事本後載入。")+'</p>';return;}
 notes.forEach(n=>{const card=document.createElement("article");card.className="life-record";const head=document.createElement("div");head.className="life-record-head";const title=document.createElement("strong");title.textContent=(n.pinned?"📌 ":"")+n.title;const meta=document.createElement("small");meta.textContent=(memberDisplayName(n.updatedBy,n.updatedByName)||"家庭成員")+"・"+(n.updatedAt?.toDate?n.updatedAt.toDate().toLocaleString("zh-TW"):"剛剛");head.append(title,meta);const body=document.createElement("p");body.textContent=n.content;const actions=recordActions(()=>editNote(n),()=>removeRecord("notes",n.id,"記事"));card.append(head,body,actions);host.append(card);});
 if(notesHasMore){const more=document.createElement("button");more.type="button";more.className="secondary";more.textContent="載入更多記事";more.addEventListener("click",async()=>{more.disabled=true;try{await loadNotes();}catch(e){say("notesMessage","載入失敗："+(e.code||e.message),true);}});host.append(more);}
}
const SHOPPING_COMMON=["衛生紙","貓砂","飼料","牛奶","雞蛋","洗衣精","垃圾袋","洗髮精"];
function renderShoppingCommon(){
 const host=$("shoppingCommonChips");host.replaceChildren();
 SHOPPING_COMMON.forEach(name=>{const b=document.createElement("button");b.type="button";b.className="shopping-chip";b.textContent="＋"+name;b.addEventListener("click",()=>addShoppingItem(name,""));host.append(b);});
}
async function loadShopping(){
 const seq=nextLoaderSeq("shopping"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){shoppingItems=[];return renderShopping();}
 const s=await getDocs(query(collection(db,"families",targetFamilyId,"shoppingItems"),orderBy("createdAt","desc"),limit(200)));
 if(!isCurrentLoader("shopping",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 shoppingItems=s.docs.map(d=>({id:d.id,...d.data()}));
 renderShopping();
}
function renderShopping(){
 const host=$("shoppingList");host.replaceChildren();
 const open=shoppingItems.filter(i=>!i.done),done=shoppingItems.filter(i=>i.done);
 updateShoppingHomeCount(open.length);
 $("shoppingCount").textContent="待買 "+open.length+" 項"+(done.length?"・已買 "+done.length+" 項":"");
 $("shoppingClearDone").disabled=!done.length;
 if(!shoppingItems.length){host.innerHTML='<p class="life-empty">清單是空的，想到要買什麼就加進來吧。</p>';return;}
 [...open,...done].forEach(item=>{
  const row=document.createElement("article");row.className="shopping-row"+(item.done?" is-done":"");
  const check=document.createElement("input");check.type="checkbox";check.checked=!!item.done;check.setAttribute("aria-label","買好了 "+item.name);
  check.addEventListener("change",()=>toggleShoppingItem(item));
  const main=document.createElement("div");main.className="shopping-row-main";
  const title=document.createElement("strong");title.textContent=item.name+(item.qty?"（"+item.qty+"）":"");
  const meta=document.createElement("small");meta.textContent=(memberDisplayName(item.createdBy,item.createdByName)||"家庭成員")+" 加入"+(item.done&&item.updatedByName?"・"+(memberDisplayName(item.updatedBy,item.updatedByName)||"")+" 買好了":"");
  main.append(title,meta);
  const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";
  remove.addEventListener("click",()=>removeShoppingItem(item));
  row.append(check,main,remove);host.append(row);
 });
}
function shoppingError(e){say("shoppingMessage",e.code==="permission-denied"?"權限不足：請先把新版 Firestore Rules 發布到 Firebase Console，購物清單才能使用。":"操作失敗："+(e.code||e.message),true);}
async function addShoppingItem(name,qty){
 if(!familyId)return say("shoppingMessage","請先建立或加入家庭空間。",true);
 name=(name||"").trim();if(!name)return;
 if(shoppingItems.some(i=>!i.done&&i.name===name))return say("shoppingMessage","「"+name+"」已經在待買清單裡了。");
 try{
  await addDoc(familyCol("shoppingItems"),{name,qty:(qty||"").trim(),done:false,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",updatedBy:user.uid,updatedByName:profileName||user.displayName||"家庭成員",createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
  await loadShopping();say("shoppingMessage","已加入「"+name+"」。");
 }catch(e){shoppingError(e);}
}
async function toggleShoppingItem(item){
 try{await updateDoc(doc(db,"families",familyId,"shoppingItems",item.id),{done:!item.done,updatedBy:user.uid,updatedByName:profileName||user.displayName||"家庭成員",updatedAt:serverTimestamp()});await loadShopping();}
 catch(e){shoppingError(e);renderShopping();}
}
async function removeShoppingItem(item){
 try{await deleteDoc(doc(db,"families",familyId,"shoppingItems",item.id));await loadShopping();}
 catch(e){shoppingError(e);}
}
async function clearDoneShopping(){
 const done=shoppingItems.filter(i=>i.done);if(!done.length)return;
 if(!confirm("確定清除 "+done.length+" 項已買的物品？"))return;
 try{await Promise.all(done.map(i=>deleteDoc(doc(db,"families",familyId,"shoppingItems",i.id))));await loadShopping();say("shoppingMessage","已清除已買物品。");}
 catch(e){shoppingError(e);}
}
function showNotesTab(tab){
 [["notes","notesView","notesTabNotes"],["shopping","shoppingView","notesTabShopping"],["tasks","tasksView","notesTabTasks"]].forEach(([key,view,btn])=>{
  $(view).hidden=tab!==key;$(btn).classList.toggle("is-active",tab===key);$(btn).setAttribute("aria-selected",String(tab===key));
 });
 if(tab==="shopping")loadShopping().catch(shoppingError);
 if(tab==="tasks")window.dispatchEvent(new CustomEvent("lifehub:tasks-tab"));
}
function recordActions(edit,remove){const box=document.createElement("div");box.className="life-record-actions";for(const [label,fn,cls] of [["編輯",edit,""],["刪除",remove,"danger-text"]].filter(([,fn])=>fn)){const b=document.createElement("button");b.type="button";b.className="text-button "+cls;b.textContent=label;b.addEventListener("click",fn);box.append(b);}return box;}
function editNote(n){editIds.note=n.id;$("noteTitle").value=n.title;$("noteContent").value=n.content;$("notePinned").checked=!!n.pinned;$("noteSaveButton").textContent="儲存修改";$("noteCancelButton").hidden=false;}
async function saveNote(e){e.preventDefault();if(!familyId)return say("notesMessage","請先建立或加入家庭空間。",true);const payload={title:$("noteTitle").value.trim(),content:$("noteContent").value.trim(),pinned:$("notePinned").checked,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",updatedBy:user.uid,updatedByName:profileName||user.displayName||"家庭成員",updatedAt:serverTimestamp()};if(!payload.title||!payload.content)return;
 try{if(editIds.note){const old=notes.find(n=>n.id===editIds.note);await updateDoc(doc(db,"families",familyId,"notes",editIds.note),{...payload,createdBy:old.createdBy,createdByName:old.createdByName,createdAt:old.createdAt});}else await addDoc(familyCol("notes"),{...payload,createdAt:serverTimestamp()});resetNote();await loadNotes(true);await loadNotesSummary();say("notesMessage","記事已儲存。");}catch(err){say("notesMessage","儲存失敗："+(err.code||err.message),true);}}
function resetNote(){editIds.note="";$("noteForm").reset();$("noteSaveButton").textContent="新增記事";$("noteCancelButton").hidden=true;}
// ── 股票／基金現價（用戶 stock repo data 分支，開啟時抓＋每60秒刷新）──
const STOCK_DATA_BASE="https://raw.githubusercontent.com/wiks3317-collab/stock/data/";
let quoteMap=null,usdTwd=null,fxMap=new Map(),quoteFetchedAt=0,assetPriceTimer=null,formPriceManual=false,formPriceMeta={source:"",updatedAt:0},formRateManual=false,formRateMeta={source:"",updatedAt:0},formBuyRateManual=false,formForeignBuySource="";
const FOREIGN_CURRENCIES=["USD","EUR","JPY","GBP","AUD","CAD","NZD","CHF","CNY","HKD","KRW","SGD","THB","MYR","PHP","IDR","VND","INR","MOP"];
const isForeignAsset=x=>x&&x.category==="外幣"&&x.currency;
const fmtRate=n=>Number(n).toLocaleString("zh-TW",{maximumFractionDigits:6});
const isStockAsset=x=>x&&x.category==="股票／基金"&&x.symbol;
const BUY_CURRENCIES=["TWD",...FOREIGN_CURRENCIES];
const stockCurrency=x=>BUY_CURRENCIES.includes(x.buyCurrency)?x.buyCurrency:(x.market==="US"?"USD":"TWD");
const currencyFx=cur=>cur==="TWD"?1:(fxMap.get(cur)?.rate||0);
const assetFx=x=>{const cur=stockCurrency(x);if(cur==="TWD")return 1;return currencyFx(cur)||Number(x.currentExchangeRate)||(cur==="USD"?(usdTwd||33):0)||Number(x.buyExchangeRate)||1;};
const stockBuyFx=x=>stockCurrency(x)==="TWD"?1:(Number(x.buyExchangeRate)||assetFx(x));
const stockBuyTotal=x=>Number(x.buyTotal)>0?Number(x.buyTotal):(Number(x.shares)||0)*(Number(x.buyPrice)||0);
const stockCostTwd=x=>stockBuyTotal(x)*stockBuyFx(x);
function foreignProfit(x){const cost=Number(x.foreignBuyCostTWD);if(!(cost>0)||!isForeignAsset(x))return null;const val=assetValueTwd(x);const raw=val-cost;const amount=Math.round(x.kind==="liability"?-raw:raw);return{cost:Math.round(cost),value:val,amount,pct:cost>0?(x.kind==="liability"?-raw:raw)/cost*100:0,buyRate:Number(x.foreignAmount)>0?cost/Number(x.foreignAmount):0};}
function assetValueTwd(x){if(isForeignAsset(x)&&Number(x.foreignAmount)>0&&Number(x.exchangeRate)>0)return Math.round(Number(x.foreignAmount)*Number(x.exchangeRate));if(isStockAsset(x)&&Number(x.shares)>0&&Number(x.currentPrice)>0)return Math.round(Number(x.shares)*Number(x.currentPrice)*assetFx(x));return Number(x.amount)||0;}
function assetProfit(x){const sh=Number(x.shares),cur=Number(x.currentPrice),cost=stockCostTwd(x);if(!(sh>0&&cur>0&&cost>0))return null;const amount=Math.round(assetValueTwd(x)-cost);return{amount,pct:amount/cost*100,costTwd:Math.round(cost)};}
const fmtPrice=(n,curOrMarket)=>{const cur=BUY_CURRENCIES.includes(curOrMarket)?curOrMarket:(curOrMarket==="US"?"USD":"TWD");const prefix=cur==="TWD"?"NT$":cur==="USD"?"US$":cur+" ";return prefix+Number(n).toLocaleString("zh-TW",{maximumFractionDigits:4});};
async function fetchQuotes(force=false){
 if(quoteMap&&!force&&Date.now()-quoteFetchedAt<55000)return quoteMap;
 const bust="?t="+Math.floor(Date.now()/60000);
 const get=async f=>{try{const r=await fetch(STOCK_DATA_BASE+f+bust);return r.ok?await r.json():null;}catch{return null;}};
 const [live,uni,mkt]=await Promise.all([get("live.json"),get("universe.json"),get("markets.json")]);
 const map=new Map();
 const uniData=uni?.data||uni||{};
 for(const m of ["TW","US"]){const arr=uniData[m];if(Array.isArray(arr))for(const x of arr){if(Array.isArray(x)&&x[0]&&Number(x[7])>0)map.set(m+String(x[0]).toUpperCase(),{price:Number(x[7]),name:x[1]||"",source:"收盤快照",updatedAt:Date.parse(x[10]||"")||0});}}
 const liveData=live?.data||live?.quotes||live||{};
 for(const [k,v] of Object.entries(liveData)){if(v&&Number(v.p)>0){const key=k.toUpperCase(),t=Date.parse(String(v.ft||"").replace(" ","T"))||Number(v.ft)||0,old=map.get(key);if(!old||t>=old.updatedAt)map.set(key,{price:Number(v.p),name:v.n||v.name||old?.name||"",source:"盤中即時",updatedAt:t||Date.now()});}}
 const fxItems=mkt?.data?.items||[];
 for(const i of fxItems){const m=Array.isArray(i)&&String(i[0]).match(/^([A-Z]{3})TWD=X$/);if(m&&Number(i[4])>0)fxMap.set(m[1],{rate:Number(i[4]),name:i[1]||m[1],source:"市場匯率",updatedAt:Date.now()});}
 if(fxMap.has("USD"))usdTwd=fxMap.get("USD").rate;
 if(map.size){quoteMap=map;quoteFetchedAt=Date.now();}
 return quoteMap;
}
function lookupQuote(market,symbol){if(!quoteMap||market==="FUND"||!symbol)return null;return quoteMap.get(market+String(symbol).trim().toUpperCase())||null;}
// 基金淨值：TDCC OpenAPI（境外基金，ISIN 查最新淨值）；全表約4.8MB，快取6小時且只存查過的ISIN結果
const TDCC_NAV_URL="https://openapi-t.tdcc.com.tw/v1/opendata/3-4",TDCC_CACHE_KEY="lifehub-tdcc-nav-v1",TDCC_CACHE_MS=6*60*60*1000;
const isIsin=v=>/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(String(v||"").trim().toUpperCase());
let tdccMemCache=null;
function tdccCache(){if(tdccMemCache)return tdccMemCache;try{tdccMemCache=JSON.parse(localStorage.getItem(TDCC_CACHE_KEY)||"{}");}catch{tdccMemCache={};}return tdccMemCache;}
async function fetchFundNavs(isins){
 const wanted=[...new Set(isins.map(v=>String(v).trim().toUpperCase()).filter(isIsin))];
 const cache=tdccCache(),now=Date.now(),result=new Map();
 const missing=wanted.filter(code=>{const hit=cache[code];if(hit&&now-hit.fetchedAt<TDCC_CACHE_MS){if(hit.price>0)result.set(code,hit);return false;}return true;});
 if(missing.length){
  try{const r=await fetch(TDCC_NAV_URL);if(r.ok){const rows=await r.json();const wantSet=new Set(missing);const best=new Map();
   if(Array.isArray(rows))for(const row of rows){const code=String(row?.ISINCODE||"").trim().toUpperCase();if(!wantSet.has(code))continue;
    const date=String(row["日期"]||""),price=Number(row["基金淨值(金額)"]);if(!(price>0))continue;
    const old=best.get(code);if(!old||date>old.date)best.set(code,{price,currency:String(row["計價幣別"]||"").trim().toUpperCase(),name:String(row["基金名稱"]||"").trim(),date,fetchedAt:now});}
   for(const code of missing){const hit=best.get(code)||{price:0,fetchedAt:now};cache[code]=hit;if(hit.price>0)result.set(code,hit);}
   try{localStorage.setItem(TDCC_CACHE_KEY,JSON.stringify(cache));}catch{}
  }}catch{/* 查不到保留手動淨值 */}
 }
 return result;
}
const tdccSourceText=hit=>"TDCC 淨值 "+(hit.date?hit.date.slice(0,4)+"/"+hit.date.slice(4,6)+"/"+hit.date.slice(6,8):"");
const tdccDateMs=hit=>hit.date?Date.parse(hit.date.slice(0,4)+"-"+hit.date.slice(4,6)+"-"+hit.date.slice(6,8)+"T00:00:00+08:00"):Date.now();
async function refreshAssetPrices(persist=true){
 try{await fetchQuotes(true);}catch{/* 保留上次現價 */}
 let changed=false;
 for(const x of assets){if(!isStockAsset(x)||x.priceSource==="手動")continue;const q=lookupQuote(x.market,x.symbol);if(!q)continue;
  if(Math.abs((Number(x.currentPrice)||0)-q.price)>1e-9||x.priceSource!==q.source){x.currentPrice=q.price;x.priceSource=q.source;x.priceUpdatedAt=q.updatedAt||Date.now();x.amount=assetValueTwd(x);changed=true;
   if(persist&&familyId&&x.id)updateDoc(doc(db,"families",familyId,"assets",x.id),{currentPrice:x.currentPrice,priceSource:x.priceSource,priceUpdatedAt:x.priceUpdatedAt,amount:x.amount,updatedBy:user.uid,updatedAt:serverTimestamp()}).catch(()=>{});}}
 const fundNavs=await fetchFundNavs(assets.filter(x=>isStockAsset(x)&&x.market==="FUND"&&x.priceSource!=="手動").map(x=>x.symbol));
 for(const x of assets){if(!isStockAsset(x)||x.market!=="FUND"||x.priceSource==="手動")continue;const hit=fundNavs.get(String(x.symbol).trim().toUpperCase());if(!hit)continue;
  const src=tdccSourceText(hit);let dirty=false;
  if(Math.abs((Number(x.currentPrice)||0)-hit.price)>1e-9||x.priceSource!==src){x.currentPrice=hit.price;x.priceSource=src;x.priceUpdatedAt=tdccDateMs(hit);dirty=true;}
  if(BUY_CURRENCIES.includes(hit.currency)&&stockCurrency(x)!==hit.currency){x.buyCurrency=hit.currency;dirty=true;}
  if(dirty){x.currentExchangeRate=assetFx(x);x.amount=assetValueTwd(x);changed=true;
   if(persist&&familyId&&x.id)updateDoc(doc(db,"families",familyId,"assets",x.id),{currentPrice:x.currentPrice,priceSource:x.priceSource,priceUpdatedAt:x.priceUpdatedAt,buyCurrency:stockCurrency(x),currentExchangeRate:x.currentExchangeRate,amount:x.amount,updatedBy:user.uid,updatedAt:serverTimestamp()}).catch(()=>{});}}
 for(const x of assets){if(!isStockAsset(x))continue;const cur=stockCurrency(x);if(cur==="TWD")continue;const q=fxMap.get(cur);if(!q)continue;
  if(Math.abs((Number(x.currentExchangeRate)||0)-q.rate)>1e-9){x.currentExchangeRate=q.rate;x.amount=assetValueTwd(x);changed=true;
   if(persist&&familyId&&x.id)updateDoc(doc(db,"families",familyId,"assets",x.id),{currentExchangeRate:x.currentExchangeRate,amount:x.amount,updatedBy:user.uid,updatedAt:serverTimestamp()}).catch(()=>{});}}
 for(const x of assets){if(!isForeignAsset(x)||x.rateSource==="手動")continue;const q=fxMap.get(x.currency);if(!q)continue;
  if(Math.abs((Number(x.exchangeRate)||0)-q.rate)>1e-9||x.rateSource!==q.source){x.exchangeRate=q.rate;x.rateSource=q.source;x.rateUpdatedAt=q.updatedAt;x.amount=assetValueTwd(x);changed=true;
   if(persist&&familyId&&x.id)updateDoc(doc(db,"families",familyId,"assets",x.id),{exchangeRate:x.exchangeRate,rateSource:x.rateSource,rateUpdatedAt:x.rateUpdatedAt,amount:x.amount,updatedBy:user.uid,updatedAt:serverTimestamp()}).catch(()=>{});}}
 if(changed||quoteMap)renderAssets();
 updateStockFormFromQuote(false);updateForeignFormFromRate(false);
}
function startAssetPriceTimer(){stopAssetPriceTimer();refreshAssetPrices();assetPriceTimer=setInterval(()=>{if(!document.hidden&&!$("assetsModal").hidden)refreshAssetPrices();},60000);}
function stopAssetPriceTimer(){if(assetPriceTimer){clearInterval(assetPriceTimer);assetPriceTimer=null;}}
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&assetPriceTimer&&!$("assetsModal").hidden)refreshAssetPrices();});
function populateLoanAccounts(selected=""){
 const sel=$("loanAccount");if(!sel)return;
 const accounts=assets.filter(isAccountAsset);
 sel.replaceChildren(new Option("不連動（不扣帳戶）",""),...accounts.map(a=>new Option(a.name+"（"+a.category+"）",a.id)));
 sel.value=accounts.some(a=>a.id===selected)?selected:(sel.value||"");
}
function loanFormPayment(){
 const manual=Math.round(Number($("loanMonthlyPaymentInput")?.value)||0);if(manual>0)return manual;
 const principal=Number($("loanPrincipal").value),rate=Number($("loanRate").value),term=Math.round(Number($("loanTermMonths").value)),balance=Number($("loanBalance").value),paid=Math.round(Number($("loanPaidPeriods").value)||0);
 const orig=editingLoanOriginal;
 if(orig&&Number(orig.loanMonthlyPayment)>0&&principal===Number(orig.loanPrincipal)&&term===Number(orig.loanTermMonths)){
  if(rate===Number(orig.loanRate))return Number(orig.loanMonthlyPayment);
  return monthlyPayment(balance||principal,rate,Math.max(1,term-paid)); // 浮動利率：以剩餘本金+剩餘期數重算，歷史不回溯
 }
 return monthlyPayment(principal,rate,term);
}
function updateLoanPreview(){
 const principal=Number($("loanPrincipal").value),rate=Number($("loanRate").value),term=Math.round(Number($("loanTermMonths").value));
 const balance=Number($("loanBalance").value)||principal,payDay=Math.round(Number($("loanPayDay").value)),start=$("loanStartDate").value;
 const info=$("loanPreview");if(!info)return;
 if(principal>0&&term>0&&balance>=0){
  const payment=loanFormPayment(),split=nextSplit(balance,rate,payment),left=remainingPeriods(balance,rate,payment);
  const nextDue=firstDueDate(start,payDay);
  $("assetAmount").value=Math.round(balance);
  info.textContent="月付金 "+money(payment)+"・下一期 "+(nextDue||"—")+"（本金 "+money(split.principalPart)+"＋利息 "+money(split.interestPart)+"）・剩餘約 "+left+" 期・預計還清 "+(nextDue?addMonthsClamped(nextDue,Math.max(0,left-1),payDay):"—")+"。到還款日開啟 LifeHub 自動產生還款，利息計支出、本金扣負債。";
 }else info.textContent="本息攤還：到還款日開啟 LifeHub 自動產生還款紀錄，利息計支出、本金扣負債、扣款帳戶扣全額。";
}
function syncBuyRateField(){const cur=$("assetBuyCurrency").value,rateEl=$("assetBuyExchangeRate");rateEl.disabled=cur==="TWD";if(cur==="TWD")rateEl.value=1;else if(!formBuyRateManual&&currencyFx(cur)>0)rateEl.value=currencyFx(cur);}
function toggleStockFields(){const on=$("assetCategory").value==="股票／基金";$("assetStockFields").hidden=!on;if(on){syncBuyRateField();updateStockPreview();}
 const foreignOn=$("assetCategory").value==="外幣";
 $("assetForeignFields").hidden=!foreignOn;if(foreignOn)updateForeignPreview();
 const loanOn=$("assetKind").value==="liability"&&$("assetCategory").value==="貸款";
 $("assetLoanFields").hidden=!loanOn;
 if(loanOn){populateLoanAccounts($("loanAccount").value);if(!$("loanStartDate").value)$("loanStartDate").value=new Date().toLocaleDateString("sv-SE");if(!$("loanPayDay").value)$("loanPayDay").value=new Date().getDate();updateLoanPreview();}
 const linked=($("assetKind").value==="asset"&&["銀行存款","現金"].includes($("assetCategory").value))||($("assetKind").value==="liability"&&$("assetCategory").value==="信用卡未繳");
 $("assetOpeningFields").hidden=!linked;
 if(linked&&!$("assetOpeningDate").value)$("assetOpeningDate").value=new Date().toLocaleDateString("sv-SE");
 if(linked&&$("assetOpeningBalance").value==="")$("assetOpeningBalance").value=$("assetAmount").value||"";}
function stockFormValues(){
 const market=$("assetMarket").value,sh=Number($("assetShares").value),mode=$("assetBuyPriceMode").value,input=Number($("assetBuyPrice").value),curPrice=Number($("assetCurrentPrice").value);
 const buyCurrency=$("assetBuyCurrency").value;
 const buyTotal=mode==="total"?input:(sh>0?input*sh:0);
 const buyPrice=mode==="total"?(sh>0?input/sh:0):input;
 const buyFx=buyCurrency==="TWD"?1:(Number($("assetBuyExchangeRate").value)||currencyFx(buyCurrency)||0);
 const curFx=buyCurrency==="TWD"?1:(currencyFx(buyCurrency)||buyFx||0);
 return {market,sh,mode,input,curPrice,buyCurrency,buyTotal,buyPrice,buyFx,curFx};
}
function updateStockPreview(){
 const v=stockFormValues(),info=$("assetStockInfo");
 $("assetBuyPriceLabel").textContent=v.mode==="total"?"購買總計價格（"+v.buyCurrency+"）":"購買價格（每股／每單位，"+v.buyCurrency+"）";
 if(v.sh>0&&v.curPrice>0&&v.curFx>0){const mv=Math.round(v.sh*v.curPrice*v.curFx);$("assetAmount").value=mv;
  let txt="市值 "+money(mv)+"（現價 "+fmtPrice(v.curPrice,v.buyCurrency)+" × "+v.sh+" 單位"+(v.buyCurrency!=="TWD"?" × 目前匯率 "+fmtRate(v.curFx):"")+"）";
  if(v.buyTotal>0&&v.buyFx>0){const cost=Math.round(v.buyTotal*v.buyFx),pf=mv-cost,pct=cost>0?pf/cost*100:0;
   txt+="・購入總計 "+fmtPrice(v.buyTotal,v.buyCurrency)+(v.buyCurrency!=="TWD"?"（購入匯率 "+fmtRate(v.buyFx)+"）":"")+"・成本 "+money(cost)+"・損益 "+(pf>=0?"+":"−")+money(Math.abs(pf))+"（"+(pct>=0?"+":"")+pct.toFixed(2)+"%）";}
  if(formPriceMeta.source)txt+="・現價來源："+formPriceMeta.source+(formPriceMeta.updatedAt?"・"+new Date(formPriceMeta.updatedAt).toLocaleString("zh-TW",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"");
  info.textContent=txt;
 }else info.textContent=v.market==="FUND"?"基金代號填 ISIN（例 LU0056508442）自動抓 TDCC 淨值與計價幣別；境內基金無 ISIN 請手動填淨值。":"輸入代號後自動抓現價；抓不到可手動填。市值會自動帶入金額。";
}
async function updateStockFormFromQuote(forceFetch=true){
 if($("assetCategory").value!=="股票／基金")return;
 const market=$("assetMarket").value,symbol=$("assetSymbol").value.trim();
 if(market==="FUND"){if(forceFetch){try{await fetchQuotes(true);}catch{}}
  if(isIsin(symbol)&&!formPriceManual){const hit=(await fetchFundNavs([symbol])).get(symbol.trim().toUpperCase());
   if(hit){$("assetCurrentPrice").value=hit.price;formPriceMeta={source:tdccSourceText(hit),updatedAt:tdccDateMs(hit)};
    if(BUY_CURRENCIES.includes(hit.currency)&&$("assetBuyCurrency").value!==hit.currency){$("assetBuyCurrency").value=hit.currency;formBuyRateManual=false;}
    if(hit.name&&!$("assetName").value.trim())$("assetName").value=hit.name;}
   else $("assetStockInfo").textContent="TDCC 查不到 ISIN "+symbol.trim().toUpperCase()+" 的淨值，請確認代號或手動填淨值。";}
  else if(symbol&&!isIsin(symbol))$("assetStockInfo").textContent="境內基金無 ISIN 無法自動抓淨值，請手動填淨值；境外基金請填 ISIN（例 LU0056508442）。";
  syncBuyRateField();updateStockPreview();return;}
 if(!symbol){syncBuyRateField();updateStockPreview();return;}
 if(forceFetch){try{await fetchQuotes(true);}catch{}}
 const q=lookupQuote(market,symbol);
 if(q&&!formPriceManual){$("assetCurrentPrice").value=q.price;formPriceMeta={source:q.source,updatedAt:q.updatedAt||Date.now()};
  if(q.name&&!$("assetName").value.trim())$("assetName").value=q.name;}
 else if(!q&&!formPriceManual)$("assetStockInfo").textContent="查不到代號 "+symbol+" 的自動現價，請確認代號或手動填現價。";
 syncBuyRateField();updateStockPreview();
}
function syncForeignBuyFields(source){
 const amt=Number($("assetForeignAmount").value),costEl=$("assetForeignBuyCost"),rateEl=$("assetForeignBuyRate");
 if(source==="cost"){formForeignBuySource="cost";const cost=Number(costEl.value);rateEl.value=amt>0&&cost>0?Number((cost/amt).toFixed(6)):"";}
 else if(source==="rate"){formForeignBuySource="rate";const rate=Number(rateEl.value);costEl.value=amt>0&&rate>0?Math.round(amt*rate):"";}
 else if(formForeignBuySource==="rate"){const rate=Number(rateEl.value);if(amt>0&&rate>0)costEl.value=Math.round(amt*rate);}
 else{const cost=Number(costEl.value);if(amt>0&&cost>0)rateEl.value=Number((cost/amt).toFixed(6));}
}
function updateForeignPreview(){
 const cur=$("assetCurrency").value,amt=Number($("assetForeignAmount").value),rate=Number($("assetExchangeRate").value);
 const cost=Number($("assetForeignBuyCost").value),info=$("assetForeignInfo");
 if(amt>0&&rate>0){const twd=Math.round(amt*rate);$("assetAmount").value=twd;
  let txt=cur+" "+amt.toLocaleString("zh-TW",{maximumFractionDigits:2})+" × 匯率 "+fmtRate(rate)+" ＝ 台幣價值 "+money(twd);
  if(cost>0){const pf=twd-cost,pct=pf/cost*100;txt+="・購入成本 "+money(cost)+"（購入匯率 "+fmtRate(cost/amt)+"）・匯兌損益 "+(pf>=0?"+":"−")+money(Math.abs(pf))+"（"+(pct>=0?"+":"")+pct.toFixed(2)+"%）";}
  if(formRateMeta.source)txt+="・匯率來源："+formRateMeta.source+(formRateMeta.updatedAt?"・"+new Date(formRateMeta.updatedAt).toLocaleString("zh-TW",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"");
  info.textContent=txt;
 }else info.textContent="輸入外幣金額後自動抓匯率換算台幣價值；填購入總成本（台幣）或購入匯率可算匯兌損益。";
}
async function updateForeignFormFromRate(forceFetch=true){
 if($("assetCategory").value!=="外幣")return;
 const cur=$("assetCurrency").value;
 if(forceFetch){try{await fetchQuotes(true);}catch{}}
 const q=fxMap.get(cur);
 if(q&&!formRateManual){$("assetExchangeRate").value=q.rate;formRateMeta={source:q.source,updatedAt:q.updatedAt};}
 else if(!q&&!formRateManual)$("assetForeignInfo").textContent="查不到 "+cur+" 自動匯率，請手動填匯率。";
 updateForeignPreview();
}
async function loadAssets(){const seq=nextLoaderSeq("assets"),uid=user?.uid,targetFamilyId=familyId;if(!targetFamilyId){assets=[];linkedTxs=[];assetBalances=new Map();return renderAssets();}
 const s=await getDocs(query(collection(db,"families",targetFamilyId,"assets"),orderBy("updatedAt","desc")));
 if(!isCurrentLoader("assets",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 assets=s.docs.map(d=>({id:d.id,...d.data()}));assetsLoaded=true;
 const openings=assets.filter(a=>isLinkedAsset(a)&&a.openingDate).map(a=>a.openingDate);
 const loanDates=assets.filter(hasLoanTerms).map(a=>a.loanBalanceDate||a.loanStartDate).filter(Boolean);
 const fromDate=[...openings,...loanDates].sort()[0];
 if(fromDate){try{const ts=await getDocs(query(collection(db,"families",targetFamilyId,"transactions"),where("date",">=",fromDate)));linkedTxs=ts.docs.map(d=>({id:d.id,...d.data()}));}catch(e){console.warn("載入連動記帳失敗",e);linkedTxs=[];}}
 else linkedTxs=[];
 if(!isCurrentLoader("assets",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 const created=await generateDueLoanPayments(targetFamilyId);
 if(created>0&&fromDate){try{const ts=await getDocs(query(collection(db,"families",targetFamilyId,"transactions"),where("date",">=",fromDate)));linkedTxs=ts.docs.map(d=>({id:d.id,...d.data()}));}catch{}}
 if(!isCurrentLoader("assets",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 assetBalances=computeBalances(assets,linkedTxs);
 loanStates=new Map(assets.filter(hasLoanTerms).map(a=>[a.id,loanState(a,linkedTxs)]));
 renderAssets();}
// 貸款到期自動還款：利息一筆 expense（分類貸款利息）、本金一筆 transfer，
// 確定性 ID loan_{id}_{日期}_i/_p 防重複；只產生到期未產生期數，並推進 loanNextDueDate。
async function generateDueLoanPayments(targetFamilyId){
 if(loanGenerating||!user)return 0;
 const today=new Date().toLocaleDateString("sv-SE");
 const dueLoans=assets.filter(a=>hasLoanTerms(a)&&a.loanNextDueDate&&a.loanNextDueDate<=today&&(a.createdBy===user.uid||a.ownerUid===user.uid));
 if(!dueLoans.length)return 0;
 loanGenerating=true;let created=0;
 try{
  // 「貸款利息」分類不存在時自動加入支出分類（需管理員權限，失敗不擋還款，月報表仍以交易分類顯示）
  try{const setRef=doc(db,"families",targetFamilyId,"settings","finance");const setSnap=await getDoc(setRef);
   if(setSnap.exists()){const data=setSnap.data();const cats=Array.isArray(data.expenseCategories)?data.expenseCategories:[];
    if(!cats.includes("貸款利息")&&cats.length<30)await updateDoc(setRef,{expenseCategories:[...cats,"貸款利息"],updatedBy:user.uid,updatedAt:serverTimestamp()});}}catch(e){console.warn("貸款利息分類自動加入失敗",e);}
  for(const loan of dueLoans){
   let guard=0;
   while(guard++<60){
    const state=loanState(loan,linkedTxs);
    if(state.balance<=0||!loan.loanNextDueDate||loan.loanNextDueDate>today)break;
    const dueDate=loan.loanNextDueDate,split=nextSplit(state.balance,loan.loanRate,state.payment);
    const base={loanId:loan.id,loanKind:"scheduled",date:dueDate,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
    const intRef=doc(db,"families",targetFamilyId,"transactions","loan_"+loan.id+"_"+dueDate.replace(/-/g,"")+"_i");
    const prinRef=doc(db,"families",targetFamilyId,"transactions","loan_"+loan.id+"_"+dueDate.replace(/-/g,"")+"_p");
    const [intSnap,prinSnap]=await Promise.all([getDoc(intRef),getDoc(prinRef)]);
    if(split.interestPart>0&&!intSnap.exists()){await setDoc(intRef,{...base,type:"expense",amount:split.interestPart,category:"貸款利息",paymentMethod:"transfer",accountId:loan.loanAccountId||"",fromAccountId:"",toAccountId:"",cardAccountId:"",principalPart:0,interestPart:split.interestPart,note:loan.name+" 第"+(state.paidPeriods+1)+"期利息"});created++;}
    if(split.principalPart>0&&!prinSnap.exists()){await setDoc(prinRef,{...base,type:"transfer",amount:split.principalPart,category:"貸款還款",paymentMethod:"transfer",accountId:"",fromAccountId:loan.loanAccountId||"",toAccountId:loan.id,cardAccountId:"",principalPart:split.principalPart,interestPart:0,note:loan.name+" 第"+(state.paidPeriods+1)+"期本金"});created++;}
    // 本機先補上剛產生的紀錄，讓下一期拆分正確
    if(split.interestPart>0&&!linkedTxs.some(t=>t.id===intRef.id))linkedTxs.push({id:intRef.id,...base,type:"expense",amount:split.interestPart,category:"貸款利息",paymentMethod:"transfer",accountId:loan.loanAccountId||"",principalPart:0,interestPart:split.interestPart});
    if(split.principalPart>0&&!linkedTxs.some(t=>t.id===prinRef.id))linkedTxs.push({id:prinRef.id,...base,type:"transfer",amount:split.principalPart,category:"貸款還款",paymentMethod:"transfer",fromAccountId:loan.loanAccountId||"",toAccountId:loan.id,principalPart:split.principalPart,interestPart:0});
    const nextDue=split.balanceAfter>0?addMonthsClamped(dueDate,1,loan.loanPayDay):"";
    loan.loanNextDueDate=nextDue;
    await updateDoc(doc(db,"families",targetFamilyId,"assets",loan.id),{loanNextDueDate:nextDue,amount:split.balanceAfter,updatedBy:user.uid,updatedAt:serverTimestamp()}).catch(e=>console.warn("貸款下期日期更新失敗",e));
    if(split.balanceAfter<=0)break;
   }
  }
 }catch(e){console.warn("貸款自動還款失敗",e);}
 finally{loanGenerating=false;}
 if(created>0){let el=document.getElementById("lifeToast");if(!el){el=document.createElement("div");el.id="lifeToast";el.className="life-toast";document.body.append(el);}el.textContent="✅ 已自動產生貸款還款紀錄";el.classList.add("show");clearTimeout(el._t);el._t=setTimeout(()=>el.classList.remove("show"),2200);}
 return created;
}
async function prepayLoan(loan){
 const state=loanStates.get(loan.id)||loanState(loan,linkedTxs);
 if(state.balance<=0)return;
 const amountText=prompt("提前還款金額（剩餘本金 "+money(state.balance)+"，月付不變、期數縮短）",String(Math.min(state.balance,state.payment||state.balance)));
 if(amountText===null)return;
 const amount=Math.round(Number(amountText));
 if(!(amount>0)||amount>state.balance)return say("assetsMessage","提前還款金額需介於 1 與剩餘本金之間。",true);
 const date=prompt("提前還款日期（YYYY-MM-DD）",new Date().toLocaleDateString("sv-SE"));
 if(date===null)return;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return say("assetsMessage","日期格式不正確。",true);
 const accounts=assets.filter(isAccountAsset);
 let accountId=loan.loanAccountId||"";
 if(accounts.length>1){const pick=prompt("扣款帳戶編號：\n"+accounts.map((a,i)=>(i+1)+". "+a.name).join("\n"),String(Math.max(1,accounts.findIndex(a=>a.id===accountId)+1)));if(pick===null)return;accountId=accounts[Math.round(Number(pick))-1]?.id||accountId;}
 else if(accounts.length===1)accountId=accounts[0].id;
 try{
  await addDoc(familyCol("transactions"),{type:"transfer",amount,category:"貸款還款",paymentMethod:"transfer",accountId:"",fromAccountId:accountId||"",toAccountId:loan.id,cardAccountId:"",loanId:loan.id,loanKind:"prepay",principalPart:amount,interestPart:0,date,note:loan.name+" 提前還款",createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
  await loadAssets();say("assetsMessage","提前還款已記錄，剩餘本金已扣除、期數縮短。");
 }catch(err){say("assetsMessage","提前還款失敗："+(err.code||err.message),true);}
}

// ── 資產分頁／篩選排序／報表 ──
const ASSET_TABS={details:"assetViewDetails",add:"assetViewAdd",savings:"assetViewSavings",report:"assetViewReport"};
function showAssetTab(name){
 for(const [key,viewId] of Object.entries(ASSET_TABS)){const view=$(viewId);if(view)view.hidden=key!==name;}
 const sel=$("assetViewSelect");if(sel&&sel.value!==name)sel.value=name;
 if(name==="report")renderAssetReport();
}
const ASSET_FILTER_KEY="lifehub-asset-filter-v2";
function assetFilterState(){
 let saved={};try{saved=JSON.parse(localStorage.getItem(ASSET_FILTER_KEY)||"{}");}catch{}
 return {view:$("assetGroupView")?.value||saved.view||"category-institution",kind:$("assetFilterKind")?.value||saved.kind||"all",category:$("assetFilterCategory")?.value||saved.category||"all",owner:$("assetFilterOwner")?.value||saved.owner||"all",sort:$("assetSort")?.value||saved.sort||"amount-desc"};
}
function restoreAssetFilter(){
 let saved={};try{saved=JSON.parse(localStorage.getItem(ASSET_FILTER_KEY)||"{}");}catch{}
 if(["category-institution","institution","detail"].includes(saved.view))$("assetGroupView").value=saved.view;
 if(saved.kind)$("assetFilterKind").value=saved.kind;
 if(saved.category)$("assetFilterCategory").value=saved.category;
 if(saved.sort)$("assetSort").value=saved.sort;
}
const assetOwnerKey=x=>x.ownerUid||x.createdBy||"";
const assetDisplayValue=x=>hasLoanTerms(x)?(loanStates.get(x.id)?.balance??loanState(x,linkedTxs).balance):isLinkedAsset(x)?assetValue(x,assetBalances):assetValueTwd(x);
const assetUpdatedMs=x=>{const t=x.updatedAt;if(!t)return 0;if(typeof t.toMillis==="function")return t.toMillis();if(t.seconds)return t.seconds*1000;return Date.parse(t)||0;};
function populateAssetOwnerFilter(selected){
 const sel=$("assetFilterOwner");if(!sel)return;
 const map=new Map();
 assets.forEach(x=>{const k=assetOwnerKey(x);if(k&&!map.has(k))map.set(k,assetOwnerName(x));});
 members.forEach(m=>{if(m.uid&&!map.has(m.uid))map.set(m.uid,memberDisplayName(m.uid,m.displayName)||"家庭成員");});
 sel.replaceChildren(new Option("全部擁有者","all"),...[...map.entries()].map(([uid,name])=>new Option(name,uid)));
 sel.value=[...map.keys()].includes(selected)?selected:"all";
}
const expandedStockGroups=new Set();
const expandedInstitutionGroups=new Set();
const expandedCategoryGroups=new Set();
const institutionName=x=>String(x.institution||"").trim()||"未填機構";
const assetOwnerNames=items=>[...new Set(items.map(assetOwnerName))].join("、"); // 合併列涵蓋的擁有者名單（跨成員合併）
const stockGroupKey=x=>(x.market||"TW")+"|"+String(x.symbol||"").trim().toUpperCase()+"|"+stockCurrency(x); // 跨擁有者合併；不同計價幣別分開，避免加權買價混幣
function stockGroupStats(items){
 const shares=items.reduce((sum,x)=>sum+(Number(x.shares)||0),0);
 const costShares=items.filter(x=>Number(x.shares)>0&&stockBuyTotal(x)>0);
 const costShareQty=costShares.reduce((sum,x)=>sum+Number(x.shares),0);
 const avgBuy=costShareQty?costShares.reduce((sum,x)=>sum+stockBuyTotal(x),0)/costShareQty:0;
 const costTwd=costShares.reduce((sum,x)=>sum+stockCostTwd(x),0);
 const value=items.reduce((sum,x)=>sum+assetDisplayValue(x),0);
 const profits=items.map(assetProfit).filter(Boolean);
 const profitAmount=profits.length?profits.reduce((sum,pf)=>sum+pf.amount,0):null;
 const latest=[...items].sort((a,b)=>(b.priceUpdatedAt||0)-(a.priceUpdatedAt||0))[0]||items[0];
 return {shares,avgBuy,costTwd:Math.round(costTwd),buyTotal:costShares.reduce((sum,x)=>sum+stockBuyTotal(x),0),currency:stockCurrency(items[0]),value,profitAmount,profitPct:profitAmount!==null&&costTwd>0?profitAmount/costTwd*100:null,currentPrice:Number(latest?.currentPrice)||0,priceSource:latest?.priceSource||"",priceUpdatedAt:latest?.priceUpdatedAt||0};
}
function buildDetailRows(list,keyPrefix=""){
 const rows=[],groups=new Map();
 for(const x of list){
  if(isStockAsset(x)&&x.kind!=="liability"){
   const key=keyPrefix+stockGroupKey(x);
   if(!groups.has(key)){const row={group:true,key,items:[],name:x.name,symbol:String(x.symbol).trim().toUpperCase(),market:x.market||"TW"};groups.set(key,row);rows.push(row);}
   groups.get(key).items.push(x);
  }else rows.push({group:false,key:x.id,items:[x],name:x.name});
 }
 rows.forEach(row=>{
  row.value=row.items.reduce((sum,x)=>sum+assetDisplayValue(x),0);
  row.updated=Math.max(...row.items.map(assetUpdatedMs));
  row.stats=row.group?stockGroupStats(row.items):null;
  row.profit=row.group?(row.stats.profitAmount===null?null:{amount:row.stats.profitAmount,pct:row.stats.profitPct}):assetProfit(row.items[0]);
  if(row.group&&row.items.length>1)row.name=row.symbol+" "+(row.items[0].name||"");
 });
 return rows;
}
function sortAssetRows(rows,sort){
 const by={
  "amount-desc":(a,b)=>b.value-a.value,
  "amount-asc":(a,b)=>a.value-b.value,
  "name":(a,b)=>String(a.name||"").localeCompare(String(b.name||""),"zh-TW"),
  "updated":(a,b)=>b.updated-a.updated,
  "profit":(a,b)=>{if(a.profit&&b.profit)return b.profit.amount-a.profit.amount;if(a.profit)return -1;if(b.profit)return 1;return b.value-a.value;}
 };
 return rows.sort(by[sort]||by["amount-desc"]);
}
function filteredAssetRows(){
 const f=assetFilterState();
 const list=assets.filter(x=>(f.kind==="all"||x.kind===f.kind)&&(f.category==="all"||(x.category||"其他")===f.category)&&(f.owner==="all"||assetOwnerKey(x)===f.owner));
 if(f.view==="category-institution"){
  const sections=[
   ["asset","銀行存款","銀行存款"],["asset","現金","現金"],["asset","外幣","外幣"],["asset","股票／基金","股票／基金"],
   ["asset","房屋","房屋"],["asset","汽車","汽車"],["asset","其他","其他資產"],
   ["liability","貸款","貸款（負債）"],["liability","信用卡未繳","信用卡未繳"],["liability","外幣","外幣負債"],["liability","其他","其他負債"]];
  const sectionOf=x=>{const kind=x.kind==="liability"?"liability":"asset",cat=x.category||"其他";
   const hit=sections.find(([k,c])=>k===kind&&c===cat);
   return hit?{key:kind+"|"+cat,title:hit[2],order:sections.indexOf(hit)}:{key:kind+"|"+cat,title:cat+(kind==="liability"?"（負債）":""),order:sections.length};};
  const groups=new Map(),rows=[];
  for(const x of list){
   const sec=sectionOf(x),inst=institutionName(x),key=sec.key+"|"+inst; // 跨成員合併：同分類同機構一列
   if(!groups.has(key)){const row={categoryGroup:true,key,items:[],name:inst,institution:inst,ownerName:assetOwnerName(x),category:x.category||"其他",kind:x.kind==="liability"?"liability":"asset",sectionKey:sec.key,sectionTitle:sec.title,sectionOrder:sec.order};groups.set(key,row);rows.push(row);}
   groups.get(key).items.push(x);
  }
  rows.forEach(row=>{
   row.value=row.items.reduce((sum,x)=>sum+assetDisplayValue(x),0);
   row.updated=Math.max(...row.items.map(assetUpdatedMs));
   const profits=row.category==="股票／基金"?row.items.map(assetProfit).filter(Boolean):row.category==="外幣"?row.items.map(foreignProfit).filter(Boolean):[];
   if(profits.length){const amount=profits.reduce((sum,pf)=>sum+pf.amount,0);
    const cost=row.category==="股票／基金"?profits.reduce((sum,pf)=>sum+(pf.costTwd||0),0):profits.reduce((sum,pf)=>sum+(pf.cost||0),0);
    row.profit={amount,pct:cost>0?amount/cost*100:null};}
   else row.profit=null;
  });
  const bySection=new Map();
  rows.forEach(row=>{if(!bySection.has(row.sectionKey))bySection.set(row.sectionKey,[]);bySection.get(row.sectionKey).push(row);});
  const ordered=[...bySection.values()].sort((a,b)=>a[0].sectionOrder-b[0].sectionOrder||a[0].sectionTitle.localeCompare(b[0].sectionTitle,"zh-TW"))
   .flatMap(secRows=>sortAssetRows(secRows,f.sort));
  return {rows:ordered,itemCount:list.length,view:f.view};
 }
 if(f.view==="institution"){
  const groups=new Map(),rows=[];
  for(const x of list){
   const inst=institutionName(x),key=inst; // 跨成員合併：同機構一列
   if(!groups.has(key)){const row={institutionGroup:true,key,items:[],name:inst,institution:inst,ownerName:assetOwnerName(x)};groups.set(key,row);rows.push(row);}
   groups.get(key).items.push(x);
  }
  rows.forEach(row=>{
   row.assetSubtotal=row.items.filter(x=>x.kind!=="liability").reduce((sum,x)=>sum+assetDisplayValue(x),0);
   row.liabilitySubtotal=row.items.filter(x=>x.kind==="liability").reduce((sum,x)=>sum+assetDisplayValue(x),0);
   row.net=row.assetSubtotal-row.liabilitySubtotal;
   row.value=row.net;
   row.updated=Math.max(...row.items.map(assetUpdatedMs));
   const profits=row.items.map(assetProfit).filter(Boolean);
   row.profit=profits.length?{amount:profits.reduce((sum,pf)=>sum+pf.amount,0)}:null;
  });
  return {rows:sortAssetRows(rows,f.sort),itemCount:list.length,view:f.view};
 }
 return {rows:sortAssetRows(buildDetailRows(list),f.sort),itemCount:list.length,view:f.view};
}
const ASSET_REPORT_COLORS=["#4776c7","#e28b45","#4d9b78","#9874c7","#d45e70","#65a9b5","#b39a45","#718096","#c17d9b","#829b58"];
function renderDonut(chartId,legendId,entries,emptyText,extraDenominator=0){
 const chart=$(chartId),legend=$(legendId);if(!chart||!legend)return;
 chart.replaceChildren();legend.replaceChildren();
 const data=entries.filter(e=>e.value>0).sort((a,b)=>b.value-a.value);
 const total=data.reduce((a,e)=>a+e.value,0);
 if(!total){chart.innerHTML='<p class="life-empty">'+emptyText+'</p>';legend.textContent=emptyText;chart.setAttribute("aria-label",emptyText);return;}
 const NS="http://www.w3.org/2000/svg",r=46,c=2*Math.PI*r;
 const svg=document.createElementNS(NS,"svg");svg.setAttribute("viewBox","0 0 120 120");svg.setAttribute("aria-hidden","true");
 let offset=0;
 data.forEach((e,i)=>{
  const frac=e.value/total,seg=document.createElementNS(NS,"circle");
  seg.setAttribute("cx",60);seg.setAttribute("cy",60);seg.setAttribute("r",r);seg.setAttribute("fill","none");
  seg.setAttribute("stroke",ASSET_REPORT_COLORS[i%ASSET_REPORT_COLORS.length]);seg.setAttribute("stroke-width",18);
  seg.setAttribute("stroke-dasharray",(frac*c)+" "+c);seg.setAttribute("stroke-dashoffset",-offset*c);
  seg.setAttribute("transform","rotate(-90 60 60)");
  svg.append(seg);offset+=frac;
  const item=document.createElement("div");item.className="expense-legend-item";
  const sw=document.createElement("span");sw.className="expense-swatch";sw.style.background=ASSET_REPORT_COLORS[i%ASSET_REPORT_COLORS.length];
  const label=document.createElement("span");label.textContent=e.name+" "+(frac*100).toFixed(1)+"%"+(extraDenominator>0?"（佔總資產 "+(e.value/extraDenominator*100).toFixed(1)+"%）":"");
  const amt=document.createElement("strong");amt.textContent=money(e.value);
  item.append(sw,label,amt);legend.append(item);
 });
 const center=document.createElementNS(NS,"text");center.setAttribute("x",60);center.setAttribute("y",57);center.setAttribute("text-anchor","middle");center.setAttribute("class","donut-center-label");center.textContent="合計";
 const centerVal=document.createElementNS(NS,"text");centerVal.setAttribute("x",60);centerVal.setAttribute("y",72);centerVal.setAttribute("text-anchor","middle");centerVal.setAttribute("class","donut-center-value");centerVal.textContent=money(total).replace("NT$","$");
 svg.append(center,centerVal);chart.append(svg);
 chart.setAttribute("aria-label",data.map(e=>e.name+" "+Math.round(e.value/total*100)+"%").join("、"));
}
function renderAssetReport(){
 const group=(list,keyFn)=>{const m=new Map();list.forEach(x=>{const k=keyFn(x);m.set(k,(m.get(k)||0)+Math.max(0,assetDisplayValue(x)));});return [...m.entries()].map(([name,value])=>({name,value}));};
 const assetList=assets.filter(x=>x.kind!=="liability"),liabList=assets.filter(x=>x.kind==="liability");
 renderDonut("assetReportCategoryChart","assetReportCategoryLegend",group(assetList,x=>x.category||"其他"),"尚無資產資料。");
 const currencyMap=new Map();
 assetList.filter(isForeignAsset).forEach(x=>{const cur=currencyMap.get(x.currency)||{name:x.currency,value:0};cur.value+=Math.max(0,assetDisplayValue(x));currencyMap.set(x.currency,cur);});
 renderDonut("assetReportCurrencyChart","assetReportCurrencyLegend",[...currencyMap.values()],"尚無外幣資料。",assetList.reduce((sum,x)=>sum+Math.max(0,assetDisplayValue(x)),0));
 const fxProfits=assetList.map(foreignProfit).filter(Boolean);const fxSumEl=$("assetReportCurrencyProfit");
 if(fxSumEl){if(fxProfits.length){const tc=fxProfits.reduce((a,p)=>a+p.cost,0),tv=fxProfits.reduce((a,p)=>a+p.value,0),tp=fxProfits.reduce((a,p)=>a+p.amount,0);
   fxSumEl.textContent="外幣匯兌損益合計（已填購入成本 "+fxProfits.length+" 筆）：成本 "+money(tc)+"・目前價值 "+money(tv)+"・損益 "+(tp>=0?"+":"−")+money(Math.abs(tp))+"（"+(tp>=0?"+":"")+(tc>0?tp/tc*100:0).toFixed(2)+"%）";
   fxSumEl.style.color=tp>=0?"#d64545":"#2e9e5b";fxSumEl.style.fontWeight="700";}
  else{fxSumEl.textContent="外幣填購入總成本（台幣）後，這裡顯示匯兌損益合計。";fxSumEl.style.color="";fxSumEl.style.fontWeight="";}}
 renderDonut("assetReportOwnerChart","assetReportOwnerLegend",group(assetList,x=>assetOwnerName(x)),"尚無資產資料。");
 renderDonut("assetReportInstitutionChart","assetReportInstitutionLegend",group(assetList,x=>institutionName(x)),"尚無資產資料。");
 const stockMap=new Map();
 assetList.filter(isStockAsset).forEach(x=>{const key=(x.market||"TW")+"|"+String(x.symbol).trim().toUpperCase()+"|"+stockCurrency(x);const cur=stockMap.get(key)||{name:String(x.symbol).trim().toUpperCase()+" "+(x.name||"")+"（"+stockCurrency(x)+"）",value:0};cur.value+=Math.max(0,assetDisplayValue(x));stockMap.set(key,cur);});
 renderDonut("assetReportStockChart","assetReportStockLegend",[...stockMap.values()],"尚無股票／基金資料。",assetList.reduce((sum,x)=>sum+Math.max(0,assetDisplayValue(x)),0));
 const loanHost=$("assetReportLoan");
 if(loanHost){loanHost.replaceChildren();const loans=liabList.filter(hasLoanTerms);
  if(!loans.length)loanHost.innerHTML='<p class="life-empty">尚無貸款資料。</p>';
  else{let totalBalance=0,totalMonthly=0,totalInterestPaid=0,totalInterestLeft=0;
   loans.forEach(x=>{const st=loanStates.get(x.id)||loanState(x,linkedTxs);totalBalance+=st.balance;totalMonthly+=st.balance>0?st.payment:0;totalInterestPaid+=st.interestPaid;totalInterestLeft+=st.interestLeft;
    const row=document.createElement("div");row.className="loan-report-row";
    const head=document.createElement("div");head.className="budget-progress-head";
    const nm=document.createElement("strong");nm.textContent=x.name;const amt=document.createElement("span");amt.textContent="剩餘 "+money(st.balance)+"・月付 "+money(st.payment);
    head.append(nm,amt);
    const track=document.createElement("div");track.className="budget-progress-track";const fill=document.createElement("span");fill.className="budget-progress-fill";fill.style.width=st.progressPct.toFixed(1)+"%";track.append(fill);
    const sm=document.createElement("small");sm.textContent="已還本金 "+st.progressPct.toFixed(1)+"%・下一期 "+(st.nextDue||"—")+"・預計還清 "+(st.payoffDate||"—")+"・已繳利息 "+money(st.interestPaid)+"・剩餘利息估 "+money(st.interestLeft);
    row.append(head,track,sm);loanHost.append(row);});
   const sum=document.createElement("p");sum.className="field-hint";sum.textContent="貸款合計：剩餘本金 "+money(totalBalance)+"・每月還款 "+money(totalMonthly)+"・已繳利息 "+money(totalInterestPaid)+"・剩餘利息估 "+money(totalInterestLeft);
   loanHost.append(sum);}}
 const a=assetList.reduce((s,x)=>s+assetDisplayValue(x),0),l=liabList.reduce((s,x)=>s+assetDisplayValue(x),0);
 renderDonut("assetReportBalanceChart","assetReportBalanceLegend",[{name:"資產",value:Math.max(0,a)},{name:"負債",value:Math.max(0,l)}],"尚無資產或負債資料。");
}

function assetStockMetaText(x){
 const pf=assetProfit(x),cur=stockCurrency(x),total=stockBuyTotal(x);
 return (x.market==="US"?"美股":x.market==="FUND"?"基金":"台股")+" "+x.symbol+"・計價 "+cur+"・"+Number(x.shares||0).toLocaleString()+" 股/單位・買價 "+fmtPrice(x.buyPrice||0,cur)+"・購入總計 "+fmtPrice(total,cur)+(cur!=="TWD"?"（購入匯率 "+fmtRate(stockBuyFx(x))+"・目前匯率 "+fmtRate(assetFx(x))+"）":"")+"・成本 "+money(stockCostTwd(x))+"・現價 "+fmtPrice(x.currentPrice||0,cur)+"・市值 "+money(assetValueTwd(x))+(x.priceSource?"（"+x.priceSource+(x.priceUpdatedAt?" "+new Date(x.priceUpdatedAt).toLocaleString("zh-TW",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"")+"）":"")+(pf?"・損益 "+(pf.amount>=0?"+":"−")+money(Math.abs(pf.amount))+"（"+(pf.pct>=0?"+":"")+pf.pct.toFixed(2)+"%）":"");
}
function renderSingleAssetCard(x){
 const val=assetDisplayValue(x);
 const card=document.createElement("article");card.className="life-record";
 const top=document.createElement("div");top.className="life-record-head";
 const title=document.createElement("strong");title.textContent=x.name;
 const amount=document.createElement("strong");amount.textContent=(x.kind==="liability"?"負債 ":"資產 ")+money(val);
 top.append(title,amount);
 const meta=document.createElement("small");meta.textContent=(x.category||"未分類")+"・擁有者："+assetOwnerName(x)+(x.institution?"・"+x.institution:"")+(x.note?"・"+x.note:"");
 card.append(top,meta);
 if(isLinkedAsset(x)){const sm=document.createElement("small");const b=assetBalances.get(x.id);sm.textContent=b&&b.linked?("🔗 記帳連動・起始 "+money(b.opening)+"（"+x.openingDate+"）・本月進 "+money(b.monthIn)+"／出 "+money(b.monthOut)):"尚未啟用連動：編輯儲存起始餘額後，記帳會自動更新餘額";sm.style.fontWeight="700";card.append(sm);}
 if(isStockAsset(x)){const sm=document.createElement("small");const pf=assetProfit(x);sm.textContent=assetStockMetaText(x);if(pf)sm.style.color=pf.amount>=0?"#d64545":"#2e9e5b";sm.style.fontWeight="700";card.append(sm);}
 if(isForeignAsset(x)){const sm=document.createElement("small");sm.style.fontWeight="700";const fp=foreignProfit(x);
  sm.textContent="💱 "+x.currency+" "+Number(x.foreignAmount||0).toLocaleString("zh-TW",{maximumFractionDigits:2})+"・匯率 "+fmtRate(x.exchangeRate||0)+(x.rateSource?"（"+x.rateSource+(x.rateUpdatedAt?" "+new Date(x.rateUpdatedAt).toLocaleString("zh-TW",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"")+"）":"")+"・台幣價值 "+money(val)+(fp?"・購入成本 "+money(fp.cost)+"（購入匯率 "+fmtRate(fp.buyRate)+"）・匯兌損益 "+(fp.amount>=0?"+":"−")+money(Math.abs(fp.amount))+"（"+(fp.pct>=0?"+":"")+fp.pct.toFixed(2)+"%）":"");
  if(fp)sm.style.color=fp.amount>=0?"#d64545":"#2e9e5b";card.append(sm);}
 if(hasLoanTerms(x)){const st=loanStates.get(x.id)||loanState(x,linkedTxs);
  const sm=document.createElement("small");sm.style.fontWeight="700";
  sm.textContent=st.balance>0?("🏦 剩餘本金 "+money(st.balance)+"・月付 "+money(st.payment)+"・下一期 "+st.nextDue+"（本金 "+money(st.nextSplit.principalPart)+"＋利息 "+money(st.nextSplit.interestPart)+"）・已繳 "+st.paidPeriods+" 期／剩 "+st.periodsLeft+" 期・預計還清 "+st.payoffDate+"・已繳利息 "+money(st.interestPaid)):"🏦 貸款已還清・已繳利息 "+money(st.interestPaid);
  const track=document.createElement("div");track.className="budget-progress-track loan-progress";
  const fill=document.createElement("span");fill.className="budget-progress-fill";fill.style.width=st.progressPct.toFixed(1)+"%";track.append(fill);
  const pct=document.createElement("small");pct.textContent="已還本金 "+st.progressPct.toFixed(1)+"%（"+money(Math.max(0,(Number(x.loanPrincipal)||0)-st.balance))+"／"+money(x.loanPrincipal)+"）・年利率 "+x.loanRate+"%";
  card.append(sm,track,pct);
 }
 const actions=recordActions(()=>editAsset(x),()=>removeRecord("assets",x.id,"資產紀錄"));
 if(hasLoanTerms(x)&&(loanStates.get(x.id)?.balance??1)>0){const b=document.createElement("button");b.type="button";b.className="text-button";b.textContent="提前還款";b.addEventListener("click",()=>prepayLoan(x));actions.prepend(b);}
 card.append(actions);
 return card;
}
function renderStockGroupCard(row){
 const items=row.items,st=row.stats,first=items[0];
 const card=document.createElement("article");card.className="life-record stock-group-card";
 const headBtn=document.createElement("button");headBtn.type="button";headBtn.className="stock-group-head";
 const expanded=expandedStockGroups.has(row.key);
 headBtn.setAttribute("aria-expanded",expanded?"true":"false");
 const title=document.createElement("strong");title.textContent=(expanded?"▾ ":"▸ ")+row.symbol+" "+(first.name||"")+"（合併 "+items.length+" 筆）";
 const amount=document.createElement("strong");amount.textContent="資產 "+money(row.value);
 headBtn.append(title,amount);
 headBtn.addEventListener("click",()=>{if(expandedStockGroups.has(row.key))expandedStockGroups.delete(row.key);else expandedStockGroups.add(row.key);renderAssets();});
 const meta=document.createElement("small");
 meta.textContent="股票／基金・擁有者："+assetOwnerNames(items)+"・"+(row.market==="US"?"美股":row.market==="FUND"?"基金":"台股")+" "+row.symbol+"・計價 "+st.currency;
 const sm=document.createElement("small");
 sm.textContent="總股數 "+st.shares.toLocaleString()+" 股/單位・加權平均買價 "+fmtPrice(st.avgBuy,st.currency)+"・購入總計 "+fmtPrice(st.buyTotal,st.currency)+"・總成本 "+money(st.costTwd)+"・現價 "+fmtPrice(st.currentPrice,st.currency)+(st.priceSource?"（"+st.priceSource+"）":"")+"・總市值 "+money(st.value)+(st.profitAmount!==null?"・總損益 "+(st.profitAmount>=0?"+":"−")+money(Math.abs(st.profitAmount))+"（"+(st.profitPct>=0?"+":"")+st.profitPct.toFixed(2)+"%）":"");
 if(st.profitAmount!==null)sm.style.color=st.profitAmount>=0?"#d64545":"#2e9e5b";
 sm.style.fontWeight="700";
 card.append(headBtn,meta,sm);
 if(expanded){
  const detail=document.createElement("div");detail.className="stock-group-detail";
  const dh=document.createElement("small");dh.className="stock-group-detail-title";dh.textContent="細項明細（"+items.length+" 筆）";detail.append(dh);
  [...items].sort((a,b)=>assetUpdatedMs(b)-assetUpdatedMs(a)).forEach(x=>detail.append(renderSingleAssetCard(x)));
  card.append(detail);
 }
 return card;
}
function renderInstitutionGroupCard(row){
 const items=row.items;
 const card=document.createElement("article");card.className="life-record institution-group-card";
 const headBtn=document.createElement("button");headBtn.type="button";headBtn.className="stock-group-head";
 const expanded=expandedInstitutionGroups.has(row.key);
 headBtn.setAttribute("aria-expanded",expanded?"true":"false");
 const title=document.createElement("strong");title.textContent=(expanded?"▾ ":"▸ ")+row.institution+"（合併 "+items.length+" 筆）";
 const amount=document.createElement("strong");amount.textContent="淨額 "+money(row.net);
 if(row.net<0)amount.style.color="#d64545";
 headBtn.append(title,amount);
 headBtn.addEventListener("click",()=>{if(expandedInstitutionGroups.has(row.key))expandedInstitutionGroups.delete(row.key);else expandedInstitutionGroups.add(row.key);renderAssets();});
 const meta=document.createElement("small");
 meta.textContent="擁有者："+assetOwnerNames(items)+"・資產小計 "+money(row.assetSubtotal)+"・負債小計 "+money(row.liabilitySubtotal)+"・淨額 "+money(row.net);
 card.append(headBtn,meta);
 if(expanded){
  const detail=document.createElement("div");detail.className="institution-group-detail";
  const dh=document.createElement("small");dh.className="stock-group-detail-title";dh.textContent="細項明細（"+items.length+" 筆）";detail.append(dh);
  sortAssetRows(buildDetailRows(items,row.key+"|"),"amount-desc").forEach(r=>detail.append(r.group&&r.items.length>1?renderStockGroupCard(r):renderSingleAssetCard(r.items[0])));
  card.append(detail);
 }
 return card;
}
function renderCategoryGroupCard(row){
 const items=row.items;
 const card=document.createElement("article");card.className="life-record category-group-card";
 const headBtn=document.createElement("button");headBtn.type="button";headBtn.className="stock-group-head";
 const expanded=expandedCategoryGroups.has(row.key);
 headBtn.setAttribute("aria-expanded",expanded?"true":"false");
 const title=document.createElement("strong");title.textContent=(expanded?"▾ ":"▸ ")+row.institution+"（合併 "+items.length+" 筆）";
 const amount=document.createElement("strong");amount.textContent=(row.kind==="liability"?"負債 ":"資產 ")+money(row.value);
 headBtn.append(title,amount);
 headBtn.addEventListener("click",()=>{if(expandedCategoryGroups.has(row.key))expandedCategoryGroups.delete(row.key);else expandedCategoryGroups.add(row.key);renderAssets();});
 const meta=document.createElement("small");
 meta.textContent=row.category+"・擁有者："+assetOwnerNames(items)+"・合計 "+money(row.value);
 card.append(headBtn,meta);
 if(row.profit){const sm=document.createElement("small");sm.style.fontWeight="700";
  sm.textContent=(row.category==="外幣"?"匯兌損益 ":"總損益 ")+(row.profit.amount>=0?"+":"−")+money(Math.abs(row.profit.amount))+(row.profit.pct!==null&&row.profit.pct!==undefined?"（"+(row.profit.pct>=0?"+":"")+row.profit.pct.toFixed(2)+"%）":"");
  sm.style.color=row.profit.amount>=0?"#d64545":"#2e9e5b";card.append(sm);}
 if(expanded){
  const detail=document.createElement("div");detail.className="institution-group-detail";
  const dh=document.createElement("small");dh.className="stock-group-detail-title";dh.textContent="細項明細（"+items.length+" 筆）";detail.append(dh);
  sortAssetRows(buildDetailRows(items,row.key+"|"),"amount-desc").forEach(r=>detail.append(r.group&&r.items.length>1?renderStockGroupCard(r):renderSingleAssetCard(r.items[0])));
  card.append(detail);
 }
 return card;
}
function renderAssets(){
 const host=$("assetsList");host.replaceChildren();let a=0,l=0;assets.forEach(x=>{const val=assetDisplayValue(x);if(x.kind==="liability")l+=val;else a+=val;});
 populateAssetOwnerFilter(assetFilterState().owner);
 const {rows,itemCount,view}=filteredAssetRows();let subA=0,subL=0;
 let lastSection="";
 rows.forEach(row=>{
  row.items.forEach(x=>{const val=assetDisplayValue(x);if(x.kind==="liability")subL+=val;else subA+=val;});
  if(row.categoryGroup&&row.sectionKey!==lastSection){
   lastSection=row.sectionKey;
   const secRows=rows.filter(r=>r.sectionKey===lastSection);
   const secTotal=secRows.reduce((sum,r)=>sum+r.value,0),secCount=secRows.reduce((sum,r)=>sum+r.items.length,0);
   const head=document.createElement("div");head.className="asset-section-head";
   const t=document.createElement("strong");t.textContent=row.sectionTitle;
   const v=document.createElement("span");v.textContent=(row.kind==="liability"?"負債小計 ":"小計 ")+money(secTotal)+"・"+secCount+" 筆";
   head.append(t,v);host.append(head);
  }
  host.append(row.categoryGroup?renderCategoryGroupCard(row):row.institutionGroup?renderInstitutionGroupCard(row):row.group&&row.items.length>1?renderStockGroupCard(row):renderSingleAssetCard(row.items[0]));
 });
 $("assetTotal").textContent=money(a);$("liabilityTotal").textContent=money(l);$("netWorthTotal").textContent=money(a-l);updateAssetsHomeSummary(a,l);
 const sumEl=$("assetFilterSummary");if(sumEl)sumEl.textContent="顯示 "+rows.length+(view==="detail"?" 列":" 個機構列")+"（"+itemCount+" 筆）／"+assets.length+" 筆・資產小計 "+money(subA)+(subL?"・負債小計 "+money(subL):"");
 if(!assets.length)host.innerHTML='<p class="life-empty">'+(assetsLoaded?"尚未建立家庭資產或負債紀錄。":"開啟資產總覽後載入。")+'</p>';
 else if(!rows.length)host.innerHTML='<p class="life-empty">沒有符合篩選條件的紀錄。</p>';
 if(!$("assetViewReport")?.hidden)renderAssetReport();
}
function closeAssetEdit(cancel=false){
 const modal=$("assetEditModal");if(modal.hidden)return;
 modal.hidden=true;
 const home=$("assetFormHome");if(home&&$("assetForm").parentElement!==home.parentElement)home.after($("assetForm"));
 if(cancel){resetAsset();showAssetTab("details");}
}
function editAsset(x){editIds.asset=x.id;populateAssetOwners(x.ownerUid||x.createdBy||user?.uid||"");$("assetName").value=x.name;$("assetKind").value=x.kind;$("assetCategory").value=x.category||"其他";$("assetAmount").value=x.amount;$("assetInstitution").value=x.institution||"";$("assetNote").value=x.note||"";$("assetMarket").value=x.market||"TW";$("assetSymbol").value=x.symbol||"";$("assetShares").value=x.shares??"";$("assetBuyCurrency").value=stockCurrency(x);$("assetBuyPriceMode").value=x.buyPriceMode==="total"?"total":"unit";$("assetBuyPrice").value=x.buyPriceMode==="total"?(x.buyTotal??""):(x.buyPrice??"");$("assetBuyExchangeRate").value=stockCurrency(x)==="TWD"?1:(x.buyExchangeRate??"");formBuyRateManual=Number(x.buyExchangeRate)>0;$("assetCurrentPrice").value=x.currentPrice??"";$("assetOpeningBalance").value=x.openingBalance??x.amount??"";$("assetOpeningDate").value=x.openingDate||"";formPriceManual=x.priceSource==="手動";formPriceMeta={source:x.priceSource||"",updatedAt:x.priceUpdatedAt||0};$("assetCurrency").value=FOREIGN_CURRENCIES.includes(x.currency)?x.currency:"USD";$("assetForeignAmount").value=x.foreignAmount??"";$("assetExchangeRate").value=x.exchangeRate??"";$("assetForeignBuyCost").value=x.foreignBuyCostTWD??"";$("assetForeignBuyRate").value=Number(x.foreignBuyCostTWD)>0&&Number(x.foreignAmount)>0?Number((x.foreignBuyCostTWD/x.foreignAmount).toFixed(6)):"";formForeignBuySource=Number(x.foreignBuyCostTWD)>0?"cost":"";formRateManual=x.rateSource==="手動";formRateMeta={source:x.rateSource||"",updatedAt:x.rateUpdatedAt||0};
 editingLoanOriginal=hasLoanTerms(x)?{...x}:null;
 $("loanPrincipal").value=x.loanPrincipal??"";$("loanRate").value=x.loanRate??"";$("loanTermMonths").value=x.loanTermMonths??"";$("loanPayDay").value=x.loanPayDay??"";$("loanStartDate").value=x.loanStartDate||"";$("loanBalance").value=hasLoanTerms(x)?(loanStates.get(x.id)?.balance??x.loanBalance??x.amount):(x.amount??"");$("loanPaidPeriods").value=hasLoanTerms(x)?(loanStates.get(x.id)?.paidPeriods??x.loanPaidPeriods??0):"";$("loanMonthlyPaymentInput").value=x.loanMonthlyPayment??"";
 toggleStockFields();populateLoanAccounts(x.loanAccountId||"");updateStockPreview();updateLoanPreview();updateForeignPreview();$("assetSaveButton").textContent="儲存修改";$("assetCancelButton").hidden=false;$("assetFormTitle").textContent="編輯資產／負債";$("assetEditFormHost").append($("assetForm"));$("assetEditModal").hidden=false;$("assetEditModal").querySelector(".asset-edit-panel").scrollTop=0;}
async function saveAsset(e){e.preventDefault();if(!familyId)return say("assetsMessage","請先建立或加入家庭空間。",true);const amount=Number($("assetAmount").value);if(!Number.isFinite(amount)||amount<0)return say("assetsMessage","請輸入有效金額。",true);const ownerUid=$("assetOwner").value||user.uid;const payload={name:$("assetName").value.trim(),kind:$("assetKind").value,category:$("assetCategory").value,amount,institution:$("assetInstitution").value.trim(),note:$("assetNote").value.trim(),ownerUid,ownerName:memberDisplayName(ownerUid,ownerUid===user.uid?(profileName||user.displayName||"家庭成員"):"家庭成員"),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.name)return;
 if(payload.category==="股票／基金"){const symbol=$("assetSymbol").value.trim().toUpperCase(),v=stockFormValues();
  if(!symbol||!(v.sh>0)||!(v.input>=0)||!(v.curPrice>0))return say("assetsMessage","股票／基金請填代號／ISIN、股數、購入價格與現價（基金現價手動填淨值）。",true);
  if(v.buyCurrency!=="TWD"&&!(v.buyFx>0))return say("assetsMessage","外幣計價請填購入匯率（或等匯率自動預填）。",true);
  if(v.buyCurrency!=="TWD"&&!(v.curFx>0))return say("assetsMessage","查不到目前匯率，請稍後再存或改台幣計價。",true);
  Object.assign(payload,{market:v.market,symbol,shares:v.sh,buyPrice:v.buyPrice,buyTotal:v.buyTotal,buyPriceMode:v.mode,buyCurrency:v.buyCurrency,buyExchangeRate:v.buyFx,currentExchangeRate:v.curFx,currentPrice:v.curPrice,priceSource:formPriceManual?"手動":(formPriceMeta.source||"手動"),priceUpdatedAt:formPriceMeta.updatedAt||Date.now()});
  payload.amount=assetValueTwd(payload);
 }else if(editIds.asset){Object.assign(payload,{market:deleteField(),symbol:deleteField(),shares:deleteField(),buyPrice:deleteField(),buyTotal:deleteField(),buyPriceMode:deleteField(),buyCurrency:deleteField(),buyExchangeRate:deleteField(),currentExchangeRate:deleteField(),currentPrice:deleteField(),priceSource:deleteField(),priceUpdatedAt:deleteField()});}
 if(payload.category==="外幣"){const currency=$("assetCurrency").value,foreignAmount=Number($("assetForeignAmount").value),exchangeRate=Number($("assetExchangeRate").value),buyCost=Number($("assetForeignBuyCost").value);
  if(!FOREIGN_CURRENCIES.includes(currency)||!(foreignAmount>0)||!(exchangeRate>0))return say("assetsMessage","外幣請選幣別、填外幣金額與匯率（匯率可按立即抓匯率或手動填）。",true);
  if($("assetForeignBuyCost").value!==""&&!(buyCost>0))return say("assetsMessage","購入總成本（台幣）請填正數，或清空不記錄。",true);
  Object.assign(payload,{currency,foreignAmount,exchangeRate,rateSource:formRateManual?"手動":(formRateMeta.source||"手動"),rateUpdatedAt:formRateMeta.updatedAt||Date.now()});
  if(buyCost>0)payload.foreignBuyCostTWD=Math.round(buyCost);else if(editIds.asset)payload.foreignBuyCostTWD=deleteField();
  payload.amount=Math.round(foreignAmount*exchangeRate);
 }else if(editIds.asset){Object.assign(payload,{currency:deleteField(),foreignAmount:deleteField(),exchangeRate:deleteField(),rateSource:deleteField(),rateUpdatedAt:deleteField(),foreignBuyCostTWD:deleteField()});}
 const isLoan=payload.kind==="liability"&&payload.category==="貸款";
 if(isLoan){
  const principal=Math.round(Number($("loanPrincipal").value)),rate=Number($("loanRate").value),term=Math.round(Number($("loanTermMonths").value)),payDay=Math.round(Number($("loanPayDay").value)),start=$("loanStartDate").value;
  const balance=Math.round(Number($("loanBalance").value)||principal),paid=Math.max(0,Math.round(Number($("loanPaidPeriods").value)||0));
  if(!(principal>0)||!(rate>=0&&rate<=100)||!(term>0&&term<=600)||!(payDay>=1&&payDay<=31)||!/^\d{4}-\d{2}-\d{2}$/.test(start)||balance<0||balance>principal)return say("assetsMessage","貸款請填總額、年利率、總期數、還款日、開始日期與目前剩餘本金（不可大於總額）。",true);
  const payment=loanFormPayment();
  let nextDue=balance>0?addMonthsClamped(firstDueDate(start,payDay),paid,payDay):"";
  if(editingLoanOriginal?.loanNextDueDate&&nextDue&&editingLoanOriginal.loanNextDueDate>nextDue)nextDue=editingLoanOriginal.loanNextDueDate;
  Object.assign(payload,{loanPrincipal:principal,loanRate:rate,loanTermMonths:term,loanPayDay:payDay,loanStartDate:start,loanBalance:balance,loanBalanceDate:nextDue?addMonthsClamped(nextDue,-1,payDay):start,loanAccountId:$("loanAccount").value||"",loanMonthlyPayment:payment,loanNextDueDate:nextDue,loanPaidPeriods:paid,loanInterestPaidBase:editingLoanOriginal?((loanStates.get(editIds.asset)?.interestPaid??(Number(editingLoanOriginal.loanInterestPaidBase)||0))):0});
  payload.amount=balance;
 }else if(editIds.asset){Object.assign(payload,{loanPrincipal:deleteField(),loanRate:deleteField(),loanTermMonths:deleteField(),loanPayDay:deleteField(),loanStartDate:deleteField(),loanBalance:deleteField(),loanBalanceDate:deleteField(),loanAccountId:deleteField(),loanMonthlyPayment:deleteField(),loanNextDueDate:deleteField(),loanPaidPeriods:deleteField(),loanInterestPaidBase:deleteField()});}
 const linked=(payload.kind==="asset"&&["銀行存款","現金"].includes(payload.category))||(payload.kind==="liability"&&payload.category==="信用卡未繳");
 if(linked){const ob=Number($("assetOpeningBalance").value),od=$("assetOpeningDate").value;
  if(!Number.isFinite(ob)||!/^\d{4}-\d{2}-\d{2}$/.test(od))return say("assetsMessage","帳戶請填起始餘額與起始日期，之後記帳自動連動餘額。",true);
  payload.openingBalance=ob;payload.openingDate=od;payload.amount=ob;
 }else if(editIds.asset){Object.assign(payload,{openingBalance:deleteField(),openingDate:deleteField()});}
 const wasEditing=!!editIds.asset;try{if(editIds.asset)await updateDoc(doc(db,"families",familyId,"assets",editIds.asset),payload);else await addDoc(familyCol("assets"),{...payload,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",createdAt:serverTimestamp()});if(wasEditing)closeAssetEdit(false);resetAsset();if(wasEditing)showAssetTab("details");await loadAssets();say("assetsMessage",wasEditing?"資產資料已更新。":"資產資料已新增。");{let el=document.getElementById("lifeToast");if(!el){el=document.createElement("div");el.id="lifeToast";el.className="life-toast";document.body.append(el);}el.textContent=wasEditing?"✅ 更新成功":"✅ 新增成功";el.classList.add("show");clearTimeout(el._t);el._t=setTimeout(()=>el.classList.remove("show"),2200);}}catch(err){say("assetsMessage","儲存失敗："+(err.code||err.message),true);}}
function resetAsset(){editIds.asset="";editingLoanOriginal=null;$("assetForm").reset();populateAssetOwners(user?.uid||"");$("assetKind").value="asset";formPriceManual=false;formPriceMeta={source:"",updatedAt:0};formRateManual=false;formRateMeta={source:"",updatedAt:0};formBuyRateManual=false;formForeignBuySource="";$("assetFormTitle").textContent="新增資產／負債";toggleStockFields();$("assetSaveButton").textContent="新增紀錄";$("assetCancelButton").hidden=true;}

async function loadVehicles(resetServices=false){
 const seq=nextLoaderSeq("vehicles"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){vehicles=[];vehicleServices=[];fuelLogs=[];return renderVehicles();}
 if(resetServices){vehicleServices=[];servicesCursor=null;servicesHasMore=false;servicesLoaded=false;}
 const s=await getDocs(query(collection(db,"families",targetFamilyId,"vehicles"),orderBy("updatedAt","desc")));
 if(!isCurrentLoader("vehicles",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 vehicles=s.docs.map(d=>({id:d.id,...d.data()}));
 await loadFuelLogs(targetFamilyId,uid);
 await loadVehicleServicesPage(seq,targetFamilyId,uid);
}
async function loadVehicleServicesPage(existingSeq,targetFamilyId,uid){
 const seq=existingSeq??nextLoaderSeq("vehicles");
 const constraints=[orderBy("serviceDate","desc"),limit(PAGE_SIZE+1)];
 if(servicesCursor)constraints.push(startAfter(servicesCursor));
 const logs=await getDocs(query(collection(db,"families",targetFamilyId,"vehicleMaintenance"),...constraints));
 if(!isCurrentLoader("vehicles",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 servicesHasMore=logs.docs.length>PAGE_SIZE;
 const page=logs.docs.slice(0,PAGE_SIZE);
 servicesCursor=page.length?page[page.length-1]:servicesCursor;
 const known=new Set(vehicleServices.map(x=>x.id));
 vehicleServices=[...vehicleServices,...page.filter(d=>!known.has(d.id)).map(d=>({id:d.id,...d.data()}))];
 servicesLoaded=true;
 renderVehicles();
}
function renderVehicles(){
 updateVehiclesHomeSummary();
 const host=$("vehiclesList");host.replaceChildren();const serviceHost=$("vehicleServicesList");serviceHost.replaceChildren();
 $("serviceVehicle").replaceChildren(...vehicles.map(v=>new Option(v.name+"（"+v.plate+"）",v.id)));$("fuelVehicle").replaceChildren(...vehicles.map(v=>new Option(v.name+"（"+v.plate+"）",v.id)));
 if(!vehicles.length)host.innerHTML='<p class="life-empty">尚未新增家庭車輛，請先建立車輛資料。</p>';
 vehicles.forEach(v=>{const card=document.createElement("article");card.className="life-record vehicle-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=v.name+"・"+v.plate;const model=document.createElement("small");model.textContent=v.model||"尚未填寫車型";top.append(title,model);const info=document.createElement("p");info.textContent=[v.fuel||"",v.year||"",v.mileage!==null&&v.mileage!==undefined?"目前里程 "+Number(v.mileage).toLocaleString("zh-TW")+" 公里":""].filter(Boolean).join("｜");const dates=document.createElement("div");dates.className="vehicle-deadlines";[["保險",v.insurance],["定檢",v.inspection],["牌照稅",v.licenseTax],["燃料費",v.fuelTax]].forEach(([label,value])=>{if(!value)return;const item=document.createElement("span");item.textContent=label+"："+value;const days=Math.ceil((new Date(value+"T00:00:00")-new Date(new Date().toDateString()))/86400000);if(days<=30)item.classList.add("vehicle-deadline-soon");dates.append(item);});const note=document.createElement("p");note.textContent=v.note||"";const fuelInfo=document.createElement("p");const fs=fuelStats(v.id);fuelInfo.textContent=fs.latest?("⛽ 最近油耗 "+fs.latest.kmPerLiter.toFixed(1)+" km/L・平均 "+fs.average.toFixed(1)+" km/L"):"⛽ 尚無油耗資料（需兩次加滿紀錄）";card.append(top,info,fuelInfo,dates,note,recordActions(()=>editVehicle(v),()=>removeRecord("vehicles",v.id,"車輛資料")));host.append(card);});
 const names=new Map(vehicles.map(v=>[v.id,v.name+"（"+v.plate+"）"]));$("vehicleServiceCount").textContent=serviceCount+" 筆";if(!vehicleServices.length)serviceHost.innerHTML='<p class="life-empty">'+(servicesLoaded?"尚無保養或費用紀錄。":"開啟車輛管理後載入。")+'</p>';
 vehicleServices.forEach(x=>{const card=document.createElement("article");card.className="life-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=(x.type||"用車紀錄")+"・"+(names.get(x.vehicleId)||"車輛已移除");const amount=document.createElement("strong");amount.textContent=money(x.cost);top.append(title,amount);const meta=document.createElement("small");meta.textContent=(x.serviceDate||"未填日期")+"｜"+(x.mileage!==null&&x.mileage!==undefined?Number(x.mileage).toLocaleString("zh-TW")+" 公里｜":"")+(x.description||"");card.append(top,meta,recordActions(()=>editVehicleService(x),()=>removeRecord("vehicleMaintenance",x.id,"保養／費用紀錄")));serviceHost.append(card);});
 renderFuelLogs(names);
 if(servicesHasMore){const more=document.createElement("button");more.type="button";more.className="secondary";more.textContent="載入更多保養紀錄";more.addEventListener("click",async()=>{more.disabled=true;try{await loadVehicleServicesPage(null,familyId,user?.uid);}catch(e){say("vehicleServiceMessage","載入失敗："+(e.code||e.message),true);}});serviceHost.append(more);}
}

// ===== 加油／油耗紀錄 =====
async function loadFuelLogs(targetFamilyId,uid){
 try{
  const snap=await getDocs(query(collection(db,"families",targetFamilyId,"fuelLogs"),orderBy("date","desc"),limit(200)));
  if(user?.uid!==uid||familyId!==targetFamilyId)return;
  fuelLogs=snap.docs.map(d=>({id:d.id,...d.data()}));
 }catch(e){fuelLogs=[];console.warn("載入加油紀錄失敗",e);}
}
// 依里程排序，計算相鄰兩次加滿之間的油耗區段
function fuelSegments(vehicleId){
 const logs=fuelLogs.filter(x=>x.vehicleId===vehicleId).slice().sort((a,b)=>(a.mileage-b.mileage)||String(a.date).localeCompare(String(b.date)));
 const segments=[];let prevFull=null,pendingLiters=0,pendingAmount=0;
 logs.forEach(x=>{
  if(prevFull){pendingLiters+=Number(x.liters)||0;pendingAmount+=Number(x.amount)||0;}
  if(x.fullTank){
   if(prevFull&&x.mileage>prevFull.mileage&&pendingLiters>0){
    const distance=x.mileage-prevFull.mileage;
    segments.push({logId:x.id,distance,liters:pendingLiters,amount:pendingAmount,kmPerLiter:distance/pendingLiters,costPerKm:pendingAmount/distance});
   }
   prevFull=x;pendingLiters=0;pendingAmount=0;
  }
 });
 return segments;
}
function fuelStats(vehicleId){
 const segments=fuelSegments(vehicleId);
 if(!segments.length)return{latest:null,average:0,segments};
 const totalDistance=segments.reduce((a,x)=>a+x.distance,0),totalLiters=segments.reduce((a,x)=>a+x.liters,0);
 return{latest:segments[segments.length-1],average:totalLiters?totalDistance/totalLiters:0,segments};
}
function renderFuelLogs(names){
 const host=$("fuelLogsList");if(!host)return;host.replaceChildren();
 $("fuelLogCount").textContent=fuelLogs.length+" 筆";
 const now=new Date(),monthPrefix=now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0");
 const monthTotal=fuelLogs.filter(x=>String(x.date||"").startsWith(monthPrefix)).reduce((a,x)=>a+(Number(x.amount)||0),0);
 const allTotal=fuelLogs.reduce((a,x)=>a+(Number(x.amount)||0),0);
 $("fuelLogSummary").textContent=fuelLogs.length?("本月加油 "+money(monthTotal)+"・全部 "+money(allTotal)):"尚無加油紀錄，新增兩次加滿後自動計算油耗。";
 if(!fuelLogs.length){host.innerHTML='<p class="life-empty">尚無加油紀錄。</p>';return;}
 const segmentByLog=new Map();
 vehicles.forEach(v=>fuelSegments(v.id).forEach(seg=>segmentByLog.set(seg.logId,seg)));
 fuelLogs.forEach(x=>{
  const card=document.createElement("article");card.className="life-record";
  const top=document.createElement("div");top.className="life-record-head";
  const title=document.createElement("strong");title.textContent="⛽ "+(names.get(x.vehicleId)||"車輛已移除");
  const amount=document.createElement("strong");amount.textContent=money(x.amount);
  top.append(title,amount);
  const meta=document.createElement("small");
  const seg=segmentByLog.get(x.id);
  meta.textContent=(x.date||"未填日期")+"｜"+Number(x.mileage).toLocaleString("zh-TW")+" 公里｜"+Number(x.liters).toFixed(2)+" 公升"+(x.fullTank?"｜加滿":"｜未加滿")+(seg?("｜本段 "+seg.distance.toLocaleString("zh-TW")+" 公里・"+seg.kmPerLiter.toFixed(1)+" km/L・每公里 "+money(seg.costPerKm)):"")+(x.note?"｜"+x.note:"");
  card.append(top,meta,recordActions(null,()=>removeRecord("fuelLogs",x.id,"加油紀錄")));
  host.append(card);
 });
}
async function saveFuelLog(e){
 e.preventDefault();
 if(!familyId)return say("fuelLogMessage","請先建立或加入家庭空間。",true);
 const payload={vehicleId:$("fuelVehicle").value,date:$("fuelDate").value,mileage:Number($("fuelMileage").value),liters:Number($("fuelLiters").value),amount:Number($("fuelAmount").value),fullTank:$("fuelFullTank").checked,note:$("fuelNote").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};
 if(!payload.vehicleId||!payload.date)return say("fuelLogMessage","請確認車輛與日期。",true);
 if(!Number.isFinite(payload.mileage)||payload.mileage<0)return say("fuelLogMessage","里程數格式不正確。",true);
 if(!Number.isFinite(payload.liters)||payload.liters<=0)return say("fuelLogMessage","請輸入有效加油公升。",true);
 if(!Number.isFinite(payload.amount)||payload.amount<0)return say("fuelLogMessage","請輸入有效總金額。",true);
 try{
  await addDoc(familyCol("fuelLogs"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});
  $("fuelLogForm").reset();$("fuelFullTank").checked=true;$("fuelDate").value=new Date().toISOString().slice(0,10);
  await loadVehicles(true);say("fuelLogMessage","加油紀錄已儲存。");
 }catch(err){say("fuelLogMessage",err.code==="permission-denied"?"權限不足：請先把新版 Firestore Rules 發布到 Firebase Console。":"儲存失敗："+(err.code||err.message),true);}
}
function editVehicle(v){editIds.vehicle=v.id;$("vehicleName").value=v.name||"";$("vehiclePlate").value=v.plate||"";$("vehicleModel").value=v.model||"";$("vehicleYear").value=v.year||"";$("vehicleFuel").value=v.fuel||"汽油";$("vehicleMileage").value=v.mileage??"";$("vehicleInsurance").value=v.insurance||"";$("vehicleInspection").value=v.inspection||"";$("vehicleLicenseTax").value=v.licenseTax||"";$("vehicleFuelTax").value=v.fuelTax||"";$("vehicleNote").value=v.note||"";$("vehicleSaveButton").textContent="儲存修改";$("vehicleCancelButton").hidden=false;}
async function saveVehicle(e){e.preventDefault();if(!familyId)return say("vehiclesMessage","請先建立或加入家庭空間。",true);const mileage=$("vehicleMileage").value,year=$("vehicleYear").value;const payload={name:$("vehicleName").value.trim(),plate:$("vehiclePlate").value.trim().toUpperCase(),model:$("vehicleModel").value.trim(),year:year?Number(year):0,fuel:$("vehicleFuel").value,mileage:mileage===""?null:Number(mileage),insurance:$("vehicleInsurance").value,inspection:$("vehicleInspection").value,licenseTax:$("vehicleLicenseTax").value,fuelTax:$("vehicleFuelTax").value,note:$("vehicleNote").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.name||!payload.plate)return;if(!Number.isInteger(payload.year)||payload.year<0||payload.year>2100)return say("vehiclesMessage","出廠年份格式不正確。",true);if(payload.mileage!==null&&(!Number.isFinite(payload.mileage)||payload.mileage<0))return say("vehiclesMessage","里程數格式不正確。",true);try{if(editIds.vehicle)await updateDoc(doc(db,"families",familyId,"vehicles",editIds.vehicle),payload);else await addDoc(familyCol("vehicles"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});resetVehicle();await loadVehicles();say("vehiclesMessage","車輛資料已儲存。");}catch(err){say("vehiclesMessage","儲存失敗："+(err.code||err.message),true);}}
function resetVehicle(){editIds.vehicle="";$("vehicleForm").reset();$("vehicleFuel").value="汽油";$("vehicleSaveButton").textContent="新增車輛";$("vehicleCancelButton").hidden=true;}
function editVehicleService(x){$("serviceVehicle").value=x.vehicleId;$("serviceDate").value=x.serviceDate||"";$("serviceType").value=x.type||"定期保養";$("serviceMileage").value=x.mileage??"";$("serviceCost").value=x.cost??0;$("serviceDescription").value=x.description||"";$("vehicleServiceForm").dataset.editId=x.id;$("vehicleServiceForm").querySelector("button[type=submit]").textContent="儲存費用紀錄";}
async function saveVehicleService(e){e.preventDefault();if(!familyId)return say("vehicleServiceMessage","請先建立或加入家庭空間。",true);const mileage=$("serviceMileage").value,payload={vehicleId:$("serviceVehicle").value,serviceDate:$("serviceDate").value,type:$("serviceType").value,mileage:mileage===""?null:Number(mileage),cost:Number($("serviceCost").value),description:$("serviceDescription").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.vehicleId||!payload.serviceDate||!payload.description||!Number.isFinite(payload.cost)||payload.cost<0)return say("vehicleServiceMessage","請確認車輛、日期、說明及費用。",true);if(payload.mileage!==null&&(!Number.isFinite(payload.mileage)||payload.mileage<0))return say("vehicleServiceMessage","里程數格式不正確。",true);try{const editId=$("vehicleServiceForm").dataset.editId;if(editId)await updateDoc(doc(db,"families",familyId,"vehicleMaintenance",editId),payload);else await addDoc(familyCol("vehicleMaintenance"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});$("vehicleServiceForm").reset();delete $("vehicleServiceForm").dataset.editId;$("vehicleServiceForm").querySelector("button[type=submit]").textContent="新增費用紀錄";await loadVehicles(true);await loadVehiclesSummary();say("vehicleServiceMessage","保養／費用紀錄已儲存。");}catch(err){say("vehicleServiceMessage","儲存失敗："+(err.code||err.message),true);}}
async function removeRecord(collectionName,id,label){if(!confirm("確定刪除這筆"+label+"？"))return;try{await deleteDoc(doc(db,"families",familyId,collectionName,id));if(collectionName==="notes"){await loadNotes(true);await loadNotesSummary();}else if(collectionName==="assets")await loadAssets();else if(collectionName==="vehicleMaintenance"||collectionName==="fuelLogs"){await loadVehicles(true);await loadVehiclesSummary();}else await loadVehicles();}catch(err){say(collectionName==="notes"?"notesMessage":collectionName==="assets"?"assetsMessage":collectionName==="vehicles"?"vehiclesMessage":collectionName==="fuelLogs"?"fuelLogMessage":"vehicleServiceMessage","刪除失敗："+(err.code||err.message),true);}}
function showModal(id){$(id).hidden=false;document.body.classList.add("modal-open");}
function hideModal(id){$(id).hidden=true;document.body.classList.remove("modal-open");if(id==="assetsModal"){stopAssetPriceTimer();closeAssetEdit(true);}}
function wireModal(id,closeId,formId,loader,refreshId){$(closeId).addEventListener("click",()=>hideModal(id));$(id).addEventListener("click",e=>{if(e.target.matches("[data-life-close]"))hideModal(id);});$(refreshId).addEventListener("click",async()=>{try{await loadMembers(true);await loader();await loadHomeSummaries();}catch(err){say(formId==="noteForm"?"notesMessage":formId==="assetForm"?"assetsMessage":"vehiclesMessage","讀取失敗："+(err.code||err.message),true);}});$(formId).addEventListener("submit",formId==="noteForm"?saveNote:formId==="assetForm"?saveAsset:saveVehicle);}
$("openNotesButton").addEventListener("click",async()=>{showModal("notesModal");try{await loadMembers(true);await loadNotes(true);}catch(e){say("notesMessage","載入失敗："+(e.code||e.message),true);}});
$("openAssetsButton").addEventListener("click",async()=>{showModal("assetsModal");showAssetTab("details");try{await loadMembers();populateAssetOwners();await Promise.all([loadAssets(),loadSavingsGoals()]);startAssetPriceTimer();}catch(e){say("assetsMessage","載入失敗："+(e.code||e.message),true);}});
$("openVehiclesButton").addEventListener("click",async()=>{showModal("vehiclesModal");try{await loadVehicles(true);}catch(e){say("vehiclesMessage","載入失敗："+(e.code||e.message),true);}});
wireModal("notesModal","notesCloseButton","noteForm",()=>loadNotes(true),"notesRefreshButton");
wireModal("assetsModal","assetsCloseButton","assetForm",loadAssets,"assetsRefreshButton");
$("assetViewSelect").addEventListener("change",e=>showAssetTab(e.target.value));
restoreAssetFilter();
["assetGroupView","assetFilterKind","assetFilterCategory","assetFilterOwner","assetSort"].forEach(id=>{$(id).addEventListener("change",()=>{try{localStorage.setItem(ASSET_FILTER_KEY,JSON.stringify(assetFilterState()));}catch{}renderAssets();});});
$("assetCancelButton").addEventListener("click",()=>closeAssetEdit(true));
$("assetEditCloseButton").addEventListener("click",()=>closeAssetEdit(true));
$("assetEditModal").addEventListener("click",e=>{if(e.target.matches("[data-asset-edit-close]"))closeAssetEdit(true);});
wireModal("vehiclesModal","vehiclesCloseButton","vehicleForm",()=>loadVehicles(true),"vehiclesRefreshButton");
$("assetCategory").addEventListener("change",()=>{toggleStockFields();updateStockFormFromQuote();updateForeignFormFromRate();});
$("assetCurrency").addEventListener("change",()=>{formRateManual=false;updateForeignFormFromRate();});
$("assetForeignAmount").addEventListener("input",()=>{syncForeignBuyFields("amount");updateForeignPreview();});
$("assetForeignBuyCost").addEventListener("input",()=>{syncForeignBuyFields("cost");updateForeignPreview();});
$("assetForeignBuyRate").addEventListener("input",()=>{syncForeignBuyFields("rate");updateForeignPreview();});
$("assetExchangeRate").addEventListener("input",()=>{formRateManual=true;formRateMeta={source:"手動",updatedAt:Date.now()};updateForeignPreview();});
$("assetRateRefresh").addEventListener("click",async()=>{formRateManual=false;await updateForeignFormFromRate(true);refreshAssetPrices();});$("assetKind").addEventListener("change",toggleStockFields);toggleStockFields();
["loanPrincipal","loanRate","loanTermMonths","loanPayDay","loanStartDate","loanBalance","loanPaidPeriods","loanMonthlyPaymentInput"].forEach(id=>$(id).addEventListener("input",updateLoanPreview));
$("assetMarket").addEventListener("change",()=>{formPriceManual=false;const m=$("assetMarket").value;if(m==="TW")$("assetBuyCurrency").value="TWD";else if(m==="US")$("assetBuyCurrency").value="USD";formBuyRateManual=false;syncBuyRateField();updateStockFormFromQuote();});
$("assetBuyCurrency").addEventListener("change",()=>{formBuyRateManual=false;syncBuyRateField();updateStockFormFromQuote();});
$("assetBuyExchangeRate").addEventListener("input",()=>{formBuyRateManual=true;updateStockPreview();});
$("assetBuyPriceMode").addEventListener("change",e=>{const sh=Number($("assetShares").value),input=Number($("assetBuyPrice").value);if(sh>0&&input>0)$("assetBuyPrice").value=Number((e.target.value==="total"?input*sh:input/sh).toFixed(6));updateStockPreview();});
let symbolTimer=null;$("assetSymbol").addEventListener("input",()=>{formPriceManual=false;clearTimeout(symbolTimer);symbolTimer=setTimeout(()=>updateStockFormFromQuote(),600);});
["assetShares","assetBuyPrice"].forEach(id=>$(id).addEventListener("input",updateStockPreview));
$("assetCurrentPrice").addEventListener("input",()=>{formPriceManual=true;formPriceMeta={source:"手動",updatedAt:Date.now()};updateStockPreview();});
$("assetPriceRefresh").addEventListener("click",async()=>{formPriceManual=false;await updateStockFormFromQuote(true);refreshAssetPrices();});
$("noteCancelButton").addEventListener("click",resetNote);
$("notesTabNotes").addEventListener("click",()=>showNotesTab("notes"));
$("notesTabShopping").addEventListener("click",()=>showNotesTab("shopping"));
$("notesTabTasks").addEventListener("click",()=>showNotesTab("tasks"));
$("shoppingForm").addEventListener("submit",async e=>{e.preventDefault();await addShoppingItem($("shoppingName").value,$("shoppingQty").value);$("shoppingName").value="";$("shoppingQty").value="";$("shoppingName").focus();});
$("shoppingClearDone").addEventListener("click",clearDoneShopping);
$("shoppingRefreshButton").addEventListener("click",()=>loadShopping().catch(shoppingError));
renderShoppingCommon();$("vehicleCancelButton").addEventListener("click",resetVehicle);
$("vehicleServiceForm").addEventListener("submit",saveVehicleService);
$("fuelLogForm").addEventListener("submit",saveFuelLog);$("fuelDate").value=new Date().toISOString().slice(0,10);
document.addEventListener("keydown",e=>{if(e.key!=="Escape")return;if(!$("assetEditModal").hidden){closeAssetEdit(true);return;}["notesModal","assetsModal","vehiclesModal"].forEach(id=>{if(!$(id).hidden)hideModal(id);});});

// ===== 存錢目標（整合在資產總覽）=====
function savingsError(e){say("savingsMessage",e.code==="permission-denied"?"權限不足：請先把新版 Firestore Rules 發布到 Firebase Console。":"操作失敗："+(e.code||e.message),true);}
async function loadSavingsGoals(){
 const seq=nextLoaderSeq("savings"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){savingsGoals=[];return renderSavingsGoals();}
 try{
  const snap=await getDocs(query(collection(db,"families",targetFamilyId,"savingsGoals"),orderBy("createdAt","asc")));
  if(!isCurrentLoader("savings",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
  savingsGoals=snap.docs.map(d=>({id:d.id,...d.data()}));
 }catch(e){ if(user?.uid===uid&&familyId===targetFamilyId){$("savingsHomeGoal").textContent="尚未設定";} }
 renderSavingsGoals();
}
function renderSavingsGoals(){
 const host=$("savingsList");if(!host)return;host.replaceChildren();
 $("savingsCount").textContent=savingsGoals.length?savingsGoals.length+" 個目標":"";
 const active=savingsGoals.filter(g=>g.current<g.target);
 $("savingsHomeGoal").textContent=active.length?active[0].name+" "+Math.min(100,Math.round(active[0].current/active[0].target*100))+"%":(savingsGoals.length?"全部達成 🎉":"尚未設定");
 if(!savingsGoals.length){host.innerHTML='<p class="life-empty">尚無存錢目標，新增第一個吧（例如買房頭期款）。</p>';return;}
 savingsGoals.forEach(g=>{
  const pct=g.target>0?Math.min(100,Math.round(g.current/g.target*100)):0;
  const card=document.createElement("article");card.className="savings-card";
  const head=document.createElement("div");head.className="life-record-head";
  const title=document.createElement("strong");title.textContent=(pct>=100?"🎉 ":"🎯 ")+g.name;
  const amount=document.createElement("strong");amount.textContent=money(g.current)+" / "+money(g.target)+"（"+pct+"%）";
  head.append(title,amount);
  const track=document.createElement("div");track.className="budget-progress-track";
  const fill=document.createElement("span");fill.className="budget-progress-fill"+(pct>=100?"":" near");fill.style.width=pct+"%";track.append(fill);
  const meta=document.createElement("small");
  let metaText=pct>=100?"已達成目標！":"還差 "+money(g.target-g.current);
  if(g.deadline&&pct<100){
   const months=Math.max(1,Math.ceil((new Date(g.deadline+"T00:00:00")-new Date())/(30.44*86400000)));
   metaText+="・期限 "+g.deadline+"・每月約存 "+money(Math.ceil((g.target-g.current)/months));
  }else if(g.deadline)metaText+="・期限 "+g.deadline;
  meta.textContent=metaText;
  const actions=document.createElement("div");actions.className="life-record-actions";
  const deposit=document.createElement("button");deposit.type="button";deposit.className="text-button";deposit.textContent="＋存入";
  deposit.addEventListener("click",async()=>{
   const raw=prompt("存入多少到「"+g.name+"」？");if(raw===null)return;
   const add=Number(raw);if(!Number.isSafeInteger(add)||add<=0)return say("savingsMessage","請輸入正整數金額。",true);
   try{await updateDoc(doc(db,"families",familyId,"savingsGoals",g.id),{current:g.current+add,updatedBy:user.uid,updatedAt:serverTimestamp()});await loadSavingsGoals();say("savingsMessage","已存入 "+money(add)+"。");}
   catch(e){savingsError(e);}
  });
  const edit=document.createElement("button");edit.type="button";edit.className="text-button";edit.textContent="編輯";
  edit.addEventListener("click",()=>{editIds.savings=g.id;$("savingsName").value=g.name;$("savingsTarget").value=g.target;$("savingsCurrent").value=g.current;$("savingsDeadline").value=g.deadline||"";$("savingsSaveButton").textContent="儲存修改";$("savingsCancelButton").hidden=false;});
  const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";
  remove.addEventListener("click",async()=>{if(!confirm("確定刪除目標「"+g.name+"」？"))return;try{await deleteDoc(doc(db,"families",familyId,"savingsGoals",g.id));await loadSavingsGoals();}catch(e){savingsError(e);}});
  actions.append(deposit,edit,remove);
  card.append(head,track,meta,actions);host.append(card);
 });
}
function resetSavings(){editIds.savings="";$("savingsForm").reset();$("savingsSaveButton").textContent="新增目標";$("savingsCancelButton").hidden=true;}
async function saveSavingsGoal(e){
 e.preventDefault();if(!familyId)return say("savingsMessage","請先建立或加入家庭空間。",true);
 const name=$("savingsName").value.trim(),target=Number($("savingsTarget").value),current=Number($("savingsCurrent").value||0),deadline=$("savingsDeadline").value;
 if(!name||!Number.isSafeInteger(target)||target<1||!Number.isSafeInteger(current)||current<0)return say("savingsMessage","請確認名稱與金額。",true);
 const payload={name,target,current,deadline,updatedBy:user.uid,updatedAt:serverTimestamp()};
 try{
  if(editIds.savings)await updateDoc(doc(db,"families",familyId,"savingsGoals",editIds.savings),payload);
  else await addDoc(familyCol("savingsGoals"),{...payload,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",createdAt:serverTimestamp()});
  resetSavings();await loadSavingsGoals();say("savingsMessage","存錢目標已儲存。");
 }catch(err){savingsError(err);}
}
$("savingsForm").addEventListener("submit",saveSavingsGoal);
$("savingsCancelButton").addEventListener("click",resetSavings);

// ===== 美食口袋名單（整合在美食地圖）=====
function pocketError(e){say("pocketMessage",e.code==="permission-denied"?"權限不足：請先把新版 Firestore Rules 發布到 Firebase Console。":"操作失敗："+(e.code||e.message),true);}
async function loadPocketPlaces(){
 const seq=nextLoaderSeq("pocket"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){pocketPlaces=[];return renderPocketPlaces();}
 try{
  const snap=await getDocs(query(collection(db,"families",targetFamilyId,"foodPlaces"),orderBy("createdAt","desc"),limit(200)));
  if(!isCurrentLoader("pocket",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
  pocketPlaces=snap.docs.map(d=>({id:d.id,...d.data()}));
 }catch(e){ if(user?.uid===uid&&familyId===targetFamilyId)$("pocketHomeCount").textContent="口袋名單 — 家想吃"; }
 renderPocketPlaces();
}
function renderPocketPlaces(){
 const host=$("pocketList");if(!host)return;host.replaceChildren();
 const want=pocketPlaces.filter(p=>p.status!=="visited"),visited=pocketPlaces.filter(p=>p.status==="visited");
 $("pocketHomeCount").textContent="口袋名單 "+want.length+" 家想吃";
 $("pocketTabCount").textContent=want.length?"（"+want.length+"）":"";
 $("pocketCount").textContent="想吃 "+want.length+" 家"+(visited.length?"・吃過 "+visited.length+" 家":"");
 if(!pocketPlaces.length){host.innerHTML='<p class="life-empty">口袋名單是空的，看到想吃的店就先存起來吧。</p>';return;}
 [...want,...visited].forEach(place=>{
  const card=document.createElement("article");card.className="shopping-row"+(place.status==="visited"?" is-done":"");
  const main=document.createElement("div");main.className="shopping-row-main";
  const title=document.createElement("strong");
  title.textContent=(place.status==="visited"?"✅ ":"⭐ ")+place.name+(place.rating?" "+"★".repeat(place.rating):"");
  const meta=document.createElement("small");
  meta.textContent=[place.cuisine,place.area,place.pricePerPerson?"每人約 "+money(place.pricePerPerson):"",place.note,(memberDisplayName(place.createdBy,place.createdByName)||"家庭成員")+" 收藏"].filter(Boolean).join("・");
  main.append(title,meta);
  const actions=document.createElement("div");actions.className="life-record-actions";
  if(place.status!=="visited"){
   const go=document.createElement("button");go.type="button";go.className="text-button";go.textContent="吃過了";
   go.addEventListener("click",async()=>{
    const raw=prompt("「"+place.name+"」給幾顆星？（1–5，留白不評分）");if(raw===null)return;
    const rating=Math.min(5,Math.max(0,Number(raw)||0));
    try{await updateDoc(doc(db,"families",familyId,"foodPlaces",place.id),{status:"visited",rating,updatedAt:serverTimestamp()});await loadPocketPlaces();say("pocketMessage","已標記吃過"+(rating?"，"+rating+" 顆星":"")+"。");}
    catch(e){pocketError(e);}
   });
   actions.append(go);
  }
  const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";
  remove.addEventListener("click",async()=>{if(!confirm("確定刪除「"+place.name+"」？"))return;try{await deleteDoc(doc(db,"families",familyId,"foodPlaces",place.id));await loadPocketPlaces();}catch(e){pocketError(e);}});
  actions.append(remove);
  card.append(main,actions);host.append(card);
 });
}
async function savePocketPlace(e){
 e.preventDefault();if(!familyId)return say("pocketMessage","請先建立或加入家庭空間。",true);
 const name=$("pocketName").value.trim();if(!name)return;
 if(pocketPlaces.some(p=>p.status!=="visited"&&p.name===name))return say("pocketMessage","「"+name+"」已經在口袋名單裡了。");
 const price=Number($("pocketPrice").value||0);
 try{
  await addDoc(familyCol("foodPlaces"),{name,cuisine:$("pocketCuisine").value,area:$("pocketArea").value.trim(),pricePerPerson:Number.isSafeInteger(price)&&price>=0?price:0,note:$("pocketNote").value.trim(),active:true,status:"want",rating:0,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",updatedAt:serverTimestamp(),createdAt:serverTimestamp()});
  $("pocketForm").reset();await loadPocketPlaces();say("pocketMessage","已加入口袋名單「"+name+"」。");
 }catch(err){pocketError(err);}
}
function drawPocketPlace(){
 const want=pocketPlaces.filter(p=>p.status!=="visited");
 const host=$("pocketDrawResult");host.replaceChildren();
 if(!want.length){say("pocketMessage","口袋名單還沒有想吃的店，先加幾家吧。",true);return;}
 const chosen=want[Math.floor(Math.random()*want.length)];
 const title=document.createElement("strong");title.textContent="🎉 就吃這家："+chosen.name;
 const meta=document.createElement("p");meta.textContent=[chosen.cuisine,chosen.area,chosen.note].filter(Boolean).join("・");
 const link=document.createElement("a");link.href="https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(chosen.name+" "+(chosen.area||""));link.target="_blank";link.rel="noopener noreferrer";link.textContent="在 Google Maps 查看／導航";
 host.append(title,meta,link);
}
function showFoodTab(tab){
 const pocket=tab==="pocket";
 $("foodNearbyView").hidden=pocket;$("foodPocketView").hidden=!pocket;
 $("foodTabNearby").classList.toggle("is-active",!pocket);$("foodTabPocket").classList.toggle("is-active",pocket);
 $("foodTabNearby").setAttribute("aria-selected",String(!pocket));$("foodTabPocket").setAttribute("aria-selected",String(pocket));
 if(pocket)loadPocketPlaces().catch(pocketError);
}
$("foodTabNearby").addEventListener("click",()=>showFoodTab("nearby"));
$("foodTabPocket").addEventListener("click",()=>showFoodTab("pocket"));
$("pocketForm").addEventListener("submit",savePocketPlace);
$("pocketDrawButton").addEventListener("click",drawPocketPlace);


window.addEventListener("lifehub:profile-name",event=>{
 const {uid,displayName}=event.detail||{};
 if(!user||uid!==user.uid||!displayName)return;
 profileName=displayName;
 members=members.map(m=>m.uid===uid?{...m,displayName}:m);
 renderNotes();
});
onAuthStateChanged(auth,async next=>{user=next;if(!user){
 Object.keys(loaderSeq).forEach(key=>loaderSeq[key]++);
 profileName="";families=[];familyId="";members=[];notes=[];assets=[];vehicles=[];vehicleServices=[];fuelLogs=[];shoppingItems=[];savingsGoals=[];pocketPlaces=[];resetPaging();notesSummary={count:0,pinned:0,latestTitle:""};serviceCount=0;clearSharedCache();
 ["openNotesButton","openAssetsButton","openVehiclesButton"].forEach(id=>$(id).disabled=true);
 $("lifeModulesFamilyHint").hidden=false;
 ["notesModal","assetsModal","vehiclesModal"].forEach(id=>{$(id).hidden=true;});
 document.body.classList.remove("modal-open");
 resetNote();resetAsset();resetVehicle();
 $("vehicleServiceForm").reset();delete $("vehicleServiceForm").dataset.editId;
 $("vehicleServiceForm").querySelector("button[type=submit]").textContent="新增費用紀錄";
 setFamilyOptions();
 ["notesMessage","assetsMessage","vehiclesMessage","vehicleServiceMessage"].forEach(id=>say(id,""));
 renderNotes();renderAssets();renderVehicles();renderShopping();showNotesTab("notes");return;}try{const p=await loadSharedProfile(user.uid);profileName=p.displayName;await loadFamilies();}catch(e){console.error("生活模組初始化失敗",e);$("lifeModulesFamilyHint").textContent="家庭資料載入失敗："+(e.code||e.message);}});
