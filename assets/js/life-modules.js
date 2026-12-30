import {onAuthStateChanged} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {collection,doc,getDocs,addDoc,updateDoc,deleteDoc,serverTimestamp,query,where,orderBy,limit,startAfter,getCountFromServer,getAggregateFromServer,sum} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {auth,db} from "./firebase-init.js?v=20261230i";
import {loadSharedProfile,loadSharedFamilies,loadSharedMembers,clearSharedCache} from "./shared-data.js?v=20261230i";
const $=id=>document.getElementById(id);
let user=null,profileName="",families=[],familyId="",members=[],notes=[],assets=[],vehicles=[],vehicleServices=[],shoppingItems=[],editIds={note:"",asset:"",vehicle:""};
// 延遲載入狀態：首頁只載摘要（count/彙總/最近一筆），完整清單點開模組才抓，
// 記事與保養紀錄分頁 30 筆一頁。
const PAGE_SIZE=30;
let notesCursor=null,notesHasMore=false,notesLoaded=false;
let notesSummary={count:0,pinned:0,latestTitle:""};
let assetsLoaded=false;
let servicesCursor=null,servicesHasMore=false,servicesLoaded=false,serviceCount=0;
function resetPaging(){notesCursor=null;notesHasMore=false;notesLoaded=false;assetsLoaded=false;servicesCursor=null;servicesHasMore=false;servicesLoaded=false;}
const loaderSeq={families:0,members:0,notes:0,assets:0,vehicles:0,shopping:0};
const nextLoaderSeq=key=>++loaderSeq[key];
const isCurrentLoader=(key,seq)=>loaderSeq[key]===seq;
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=n=>new Intl.NumberFormat("zh-TW",{style:"currency",currency:"TWD",maximumFractionDigits:0}).format(Number(n)||0);
const say=(id,msg,bad=false)=>{const el=$(id);el.textContent=msg;el.classList.toggle("error",bad);};
const familyCol=name=>collection(db,"families",familyId,name);
// 記事更新者名稱以 uid 對照目前成員最新名稱，updatedByName 快照只作已離開成員的備援。
const memberDisplayName=(uid,fallback="")=>{const m=uid?members.find(x=>x.uid===uid):null;return (m&&typeof m.displayName==="string"&&m.displayName.trim())?m.displayName:(fallback||"");};
async function loadMembers(force=false){
 const seq=nextLoaderSeq("members"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){members=[];return;}
 try{
  const list=await loadSharedMembers(targetFamilyId,{force});
  if(!isCurrentLoader("members",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
  members=list;
 }catch(e){console.warn("載入家庭成員名稱失敗",e);}
}
function setFamilyOptions(){["noteFamily","assetFamily","vehicleFamily"].forEach(id=>{$(id).replaceChildren(...families.map(f=>new Option(f.name,f.id)));$(id).value=familyId;});}
async function loadFamilies(){
 const seq=nextLoaderSeq("families"),uid=user.uid;
 families=await loadSharedFamilies(uid);
 if(!isCurrentLoader("families",seq)||user?.uid!==uid)return;
 familyId=families[0]?.id||"";setFamilyOptions();resetPaging();
 notes=[];assets=[];vehicles=[];vehicleServices=[];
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
 await Promise.allSettled([loadNotesSummary(),loadAssetsSummary(),loadVehiclesSummary(),loadShoppingCount()]);
 saveSummarySnapshot();
}
window.addEventListener("lifehub:shared-refreshed",event=>{
 if(!user)return;
 if(event.detail?.kind==="families")loadFamilies();
 else if(event.detail?.kind==="members")loadMembers();
});
function chooseFamily(id){
 familyId=id;setFamilyOptions();resetPaging();
 notes=[];assets=[];vehicles=[];vehicleServices=[];shoppingItems=[];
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
async function loadAssetsSummary(){
 const targetFamilyId=familyId,uid=user?.uid;
 const col=collection(db,"families",targetFamilyId,"assets");
 try{
  const [assetSnap,liabilitySnap]=await Promise.all([
   getAggregateFromServer(query(col,where("kind","==","asset")),{total:sum("amount")}),
   getAggregateFromServer(query(col,where("kind","==","liability")),{total:sum("amount")}),
  ]);
  if(user?.uid!==uid||familyId!==targetFamilyId)return;
  updateAssetsHomeSummary(assetSnap.data().total||0,liabilitySnap.data().total||0);
 }catch(e){
  console.warn("資產彙總查詢失敗，改抓清單計算",e);
  await loadAssets();
 }
}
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
 const shopping=tab==="shopping";
 $("notesView").hidden=shopping;$("shoppingView").hidden=!shopping;
 $("notesTabNotes").classList.toggle("is-active",!shopping);$("notesTabShopping").classList.toggle("is-active",shopping);
 $("notesTabNotes").setAttribute("aria-selected",String(!shopping));$("notesTabShopping").setAttribute("aria-selected",String(shopping));
 if(shopping)loadShopping().catch(shoppingError);
}
function recordActions(edit,remove){const box=document.createElement("div");box.className="life-record-actions";for(const [label,fn,cls] of [["編輯",edit,""],["刪除",remove,"danger-text"]]){const b=document.createElement("button");b.type="button";b.className="text-button "+cls;b.textContent=label;b.addEventListener("click",fn);box.append(b);}return box;}
function editNote(n){editIds.note=n.id;$("noteTitle").value=n.title;$("noteContent").value=n.content;$("notePinned").checked=!!n.pinned;$("noteSaveButton").textContent="儲存修改";$("noteCancelButton").hidden=false;}
async function saveNote(e){e.preventDefault();if(!familyId)return say("notesMessage","請先建立或加入家庭空間。",true);const payload={title:$("noteTitle").value.trim(),content:$("noteContent").value.trim(),pinned:$("notePinned").checked,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",updatedBy:user.uid,updatedByName:profileName||user.displayName||"家庭成員",updatedAt:serverTimestamp()};if(!payload.title||!payload.content)return;
 try{if(editIds.note){const old=notes.find(n=>n.id===editIds.note);await updateDoc(doc(db,"families",familyId,"notes",editIds.note),{...payload,createdBy:old.createdBy,createdByName:old.createdByName,createdAt:old.createdAt});}else await addDoc(familyCol("notes"),{...payload,createdAt:serverTimestamp()});resetNote();await loadNotes(true);await loadNotesSummary();say("notesMessage","記事已儲存。");}catch(err){say("notesMessage","儲存失敗："+(err.code||err.message),true);}}
function resetNote(){editIds.note="";$("noteForm").reset();$("noteSaveButton").textContent="新增記事";$("noteCancelButton").hidden=true;}
async function loadAssets(){const seq=nextLoaderSeq("assets"),uid=user?.uid,targetFamilyId=familyId;if(!targetFamilyId){assets=[];return renderAssets();}const s=await getDocs(query(collection(db,"families",targetFamilyId,"assets"),orderBy("updatedAt","desc")));if(!isCurrentLoader("assets",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;assets=s.docs.map(d=>({id:d.id,...d.data()}));assetsLoaded=true;renderAssets();}
function renderAssets(){
 const host=$("assetsList");host.replaceChildren();let a=0,l=0;assets.forEach(x=>{if(x.kind==="liability")l+=Number(x.amount)||0;else a+=Number(x.amount)||0;const card=document.createElement("article");card.className="life-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=x.name;const amount=document.createElement("strong");amount.textContent=(x.kind==="liability"?"負債 ":"資產 ")+money(x.amount);top.append(title,amount);const meta=document.createElement("small");meta.textContent=(x.category||"未分類")+(x.institution?"・"+x.institution:"")+(x.note?"・"+x.note:"");card.append(top,meta,recordActions(()=>editAsset(x),()=>removeRecord("assets",x.id,"資產紀錄")));host.append(card);});
 $("assetTotal").textContent=money(a);$("liabilityTotal").textContent=money(l);$("netWorthTotal").textContent=money(a-l);updateAssetsHomeSummary(a,l);
 if(!assets.length)host.innerHTML='<p class="life-empty">'+(assetsLoaded?"尚未建立家庭資產或負債紀錄。":"開啟資產總覽後載入。")+'</p>';
}
function editAsset(x){editIds.asset=x.id;$("assetName").value=x.name;$("assetKind").value=x.kind;$("assetCategory").value=x.category||"其他";$("assetAmount").value=x.amount;$("assetInstitution").value=x.institution||"";$("assetNote").value=x.note||"";$("assetSaveButton").textContent="儲存修改";$("assetCancelButton").hidden=false;}
async function saveAsset(e){e.preventDefault();if(!familyId)return say("assetsMessage","請先建立或加入家庭空間。",true);const amount=Number($("assetAmount").value);if(!Number.isFinite(amount)||amount<0)return say("assetsMessage","請輸入有效金額。",true);const payload={name:$("assetName").value.trim(),kind:$("assetKind").value,category:$("assetCategory").value,amount,institution:$("assetInstitution").value.trim(),note:$("assetNote").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.name)return;
 try{if(editIds.asset)await updateDoc(doc(db,"families",familyId,"assets",editIds.asset),payload);else await addDoc(familyCol("assets"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});resetAsset();await loadAssets();say("assetsMessage","資產資料已儲存。");}catch(err){say("assetsMessage","儲存失敗："+(err.code||err.message),true);}}
function resetAsset(){editIds.asset="";$("assetForm").reset();$("assetKind").value="asset";$("assetSaveButton").textContent="新增紀錄";$("assetCancelButton").hidden=true;}

async function loadVehicles(resetServices=false){
 const seq=nextLoaderSeq("vehicles"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){vehicles=[];vehicleServices=[];return renderVehicles();}
 if(resetServices){vehicleServices=[];servicesCursor=null;servicesHasMore=false;servicesLoaded=false;}
 const s=await getDocs(query(collection(db,"families",targetFamilyId,"vehicles"),orderBy("updatedAt","desc")));
 if(!isCurrentLoader("vehicles",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 vehicles=s.docs.map(d=>({id:d.id,...d.data()}));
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
 $("serviceVehicle").replaceChildren(...vehicles.map(v=>new Option(v.name+"（"+v.plate+"）",v.id)));
 if(!vehicles.length)host.innerHTML='<p class="life-empty">尚未新增家庭車輛，請先建立車輛資料。</p>';
 vehicles.forEach(v=>{const card=document.createElement("article");card.className="life-record vehicle-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=v.name+"・"+v.plate;const model=document.createElement("small");model.textContent=v.model||"尚未填寫車型";top.append(title,model);const info=document.createElement("p");info.textContent=[v.fuel||"",v.year||"",v.mileage!==null&&v.mileage!==undefined?"目前里程 "+Number(v.mileage).toLocaleString("zh-TW")+" 公里":""].filter(Boolean).join("｜");const dates=document.createElement("div");dates.className="vehicle-deadlines";[["保險",v.insurance],["定檢",v.inspection],["牌照稅",v.licenseTax],["燃料費",v.fuelTax]].forEach(([label,value])=>{if(!value)return;const item=document.createElement("span");item.textContent=label+"："+value;const days=Math.ceil((new Date(value+"T00:00:00")-new Date(new Date().toDateString()))/86400000);if(days<=30)item.classList.add("vehicle-deadline-soon");dates.append(item);});const note=document.createElement("p");note.textContent=v.note||"";card.append(top,info,dates,note,recordActions(()=>editVehicle(v),()=>removeRecord("vehicles",v.id,"車輛資料")));host.append(card);});
 const names=new Map(vehicles.map(v=>[v.id,v.name+"（"+v.plate+"）"]));$("vehicleServiceCount").textContent=serviceCount+" 筆";if(!vehicleServices.length)serviceHost.innerHTML='<p class="life-empty">'+(servicesLoaded?"尚無保養或費用紀錄。":"開啟車輛管理後載入。")+'</p>';
 vehicleServices.forEach(x=>{const card=document.createElement("article");card.className="life-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=(x.type||"用車紀錄")+"・"+(names.get(x.vehicleId)||"車輛已移除");const amount=document.createElement("strong");amount.textContent=money(x.cost);top.append(title,amount);const meta=document.createElement("small");meta.textContent=(x.serviceDate||"未填日期")+"｜"+(x.mileage!==null&&x.mileage!==undefined?Number(x.mileage).toLocaleString("zh-TW")+" 公里｜":"")+(x.description||"");card.append(top,meta,recordActions(()=>editVehicleService(x),()=>removeRecord("vehicleMaintenance",x.id,"保養／費用紀錄")));serviceHost.append(card);});
 if(servicesHasMore){const more=document.createElement("button");more.type="button";more.className="secondary";more.textContent="載入更多保養紀錄";more.addEventListener("click",async()=>{more.disabled=true;try{await loadVehicleServicesPage(null,familyId,user?.uid);}catch(e){say("vehicleServiceMessage","載入失敗："+(e.code||e.message),true);}});serviceHost.append(more);}
}
function editVehicle(v){editIds.vehicle=v.id;$("vehicleName").value=v.name||"";$("vehiclePlate").value=v.plate||"";$("vehicleModel").value=v.model||"";$("vehicleYear").value=v.year||"";$("vehicleFuel").value=v.fuel||"汽油";$("vehicleMileage").value=v.mileage??"";$("vehicleInsurance").value=v.insurance||"";$("vehicleInspection").value=v.inspection||"";$("vehicleLicenseTax").value=v.licenseTax||"";$("vehicleFuelTax").value=v.fuelTax||"";$("vehicleNote").value=v.note||"";$("vehicleSaveButton").textContent="儲存修改";$("vehicleCancelButton").hidden=false;}
async function saveVehicle(e){e.preventDefault();if(!familyId)return say("vehiclesMessage","請先建立或加入家庭空間。",true);const mileage=$("vehicleMileage").value,year=$("vehicleYear").value;const payload={name:$("vehicleName").value.trim(),plate:$("vehiclePlate").value.trim().toUpperCase(),model:$("vehicleModel").value.trim(),year:year?Number(year):0,fuel:$("vehicleFuel").value,mileage:mileage===""?null:Number(mileage),insurance:$("vehicleInsurance").value,inspection:$("vehicleInspection").value,licenseTax:$("vehicleLicenseTax").value,fuelTax:$("vehicleFuelTax").value,note:$("vehicleNote").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.name||!payload.plate)return;if(!Number.isInteger(payload.year)||payload.year<0||payload.year>2100)return say("vehiclesMessage","出廠年份格式不正確。",true);if(payload.mileage!==null&&(!Number.isFinite(payload.mileage)||payload.mileage<0))return say("vehiclesMessage","里程數格式不正確。",true);try{if(editIds.vehicle)await updateDoc(doc(db,"families",familyId,"vehicles",editIds.vehicle),payload);else await addDoc(familyCol("vehicles"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});resetVehicle();await loadVehicles();say("vehiclesMessage","車輛資料已儲存。");}catch(err){say("vehiclesMessage","儲存失敗："+(err.code||err.message),true);}}
function resetVehicle(){editIds.vehicle="";$("vehicleForm").reset();$("vehicleFuel").value="汽油";$("vehicleSaveButton").textContent="新增車輛";$("vehicleCancelButton").hidden=true;}
function editVehicleService(x){$("serviceVehicle").value=x.vehicleId;$("serviceDate").value=x.serviceDate||"";$("serviceType").value=x.type||"定期保養";$("serviceMileage").value=x.mileage??"";$("serviceCost").value=x.cost??0;$("serviceDescription").value=x.description||"";$("vehicleServiceForm").dataset.editId=x.id;$("vehicleServiceForm").querySelector("button[type=submit]").textContent="儲存費用紀錄";}
async function saveVehicleService(e){e.preventDefault();if(!familyId)return say("vehicleServiceMessage","請先建立或加入家庭空間。",true);const mileage=$("serviceMileage").value,payload={vehicleId:$("serviceVehicle").value,serviceDate:$("serviceDate").value,type:$("serviceType").value,mileage:mileage===""?null:Number(mileage),cost:Number($("serviceCost").value),description:$("serviceDescription").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.vehicleId||!payload.serviceDate||!payload.description||!Number.isFinite(payload.cost)||payload.cost<0)return say("vehicleServiceMessage","請確認車輛、日期、說明及費用。",true);if(payload.mileage!==null&&(!Number.isFinite(payload.mileage)||payload.mileage<0))return say("vehicleServiceMessage","里程數格式不正確。",true);try{const editId=$("vehicleServiceForm").dataset.editId;if(editId)await updateDoc(doc(db,"families",familyId,"vehicleMaintenance",editId),payload);else await addDoc(familyCol("vehicleMaintenance"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});$("vehicleServiceForm").reset();delete $("vehicleServiceForm").dataset.editId;$("vehicleServiceForm").querySelector("button[type=submit]").textContent="新增費用紀錄";await loadVehicles(true);await loadVehiclesSummary();say("vehicleServiceMessage","保養／費用紀錄已儲存。");}catch(err){say("vehicleServiceMessage","儲存失敗："+(err.code||err.message),true);}}
async function removeRecord(collectionName,id,label){if(!confirm("確定刪除這筆"+label+"？"))return;try{await deleteDoc(doc(db,"families",familyId,collectionName,id));if(collectionName==="notes"){await loadNotes(true);await loadNotesSummary();}else if(collectionName==="assets")await loadAssets();else if(collectionName==="vehicleMaintenance"){await loadVehicles(true);await loadVehiclesSummary();}else await loadVehicles();}catch(err){say(collectionName==="notes"?"notesMessage":collectionName==="assets"?"assetsMessage":collectionName==="vehicles"?"vehiclesMessage":"vehicleServiceMessage","刪除失敗："+(err.code||err.message),true);}}
function showModal(id){$(id).hidden=false;document.body.classList.add("modal-open");}
function hideModal(id){$(id).hidden=true;document.body.classList.remove("modal-open");}
function wireModal(id,closeId,formId,scopeId,loader,refreshId){$(closeId).addEventListener("click",()=>hideModal(id));$(id).addEventListener("click",e=>{if(e.target.matches("[data-life-close]"))hideModal(id);});$(scopeId).addEventListener("change",async()=>{try{await chooseFamily($(scopeId).value);await loader();}catch(err){console.error(err);}});$(refreshId).addEventListener("click",async()=>{try{await loadMembers(true);await loader();await loadHomeSummaries();}catch(err){say(formId==="noteForm"?"notesMessage":formId==="assetForm"?"assetsMessage":"vehiclesMessage","讀取失敗："+(err.code||err.message),true);}});$(formId).addEventListener("submit",formId==="noteForm"?saveNote:formId==="assetForm"?saveAsset:saveVehicle);}
$("openNotesButton").addEventListener("click",async()=>{showModal("notesModal");try{await loadMembers(true);await loadNotes(true);}catch(e){say("notesMessage","載入失敗："+(e.code||e.message),true);}});
$("openAssetsButton").addEventListener("click",async()=>{showModal("assetsModal");try{await loadAssets();}catch(e){say("assetsMessage","載入失敗："+(e.code||e.message),true);}});
$("openVehiclesButton").addEventListener("click",async()=>{showModal("vehiclesModal");try{await loadVehicles(true);}catch(e){say("vehiclesMessage","載入失敗："+(e.code||e.message),true);}});
wireModal("notesModal","notesCloseButton","noteForm","noteFamily",()=>loadNotes(true),"notesRefreshButton");
wireModal("assetsModal","assetsCloseButton","assetForm","assetFamily",loadAssets,"assetsRefreshButton");
wireModal("vehiclesModal","vehiclesCloseButton","vehicleForm","vehicleFamily",()=>loadVehicles(true),"vehiclesRefreshButton");
$("noteCancelButton").addEventListener("click",resetNote);
$("notesTabNotes").addEventListener("click",()=>showNotesTab("notes"));
$("notesTabShopping").addEventListener("click",()=>showNotesTab("shopping"));
$("shoppingForm").addEventListener("submit",async e=>{e.preventDefault();await addShoppingItem($("shoppingName").value,$("shoppingQty").value);$("shoppingName").value="";$("shoppingQty").value="";$("shoppingName").focus();});
$("shoppingClearDone").addEventListener("click",clearDoneShopping);
$("shoppingRefreshButton").addEventListener("click",()=>loadShopping().catch(shoppingError));
renderShoppingCommon();$("assetCancelButton").addEventListener("click",resetAsset);$("vehicleCancelButton").addEventListener("click",resetVehicle);
$("vehicleServiceForm").addEventListener("submit",saveVehicleService);
document.addEventListener("keydown",e=>{if(e.key==="Escape")["notesModal","assetsModal","vehiclesModal"].forEach(id=>{if(!$(id).hidden)hideModal(id);});});
window.addEventListener("lifehub:profile-name",event=>{
 const {uid,displayName}=event.detail||{};
 if(!user||uid!==user.uid||!displayName)return;
 profileName=displayName;
 members=members.map(m=>m.uid===uid?{...m,displayName}:m);
 renderNotes();
});
onAuthStateChanged(auth,async next=>{user=next;if(!user){
 Object.keys(loaderSeq).forEach(key=>loaderSeq[key]++);
 profileName="";families=[];familyId="";members=[];notes=[];assets=[];vehicles=[];vehicleServices=[];shoppingItems=[];resetPaging();notesSummary={count:0,pinned:0,latestTitle:""};serviceCount=0;clearSharedCache();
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
