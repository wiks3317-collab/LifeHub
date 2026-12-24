import {onAuthStateChanged} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {collection,doc,getDoc,getDocs,addDoc,updateDoc,deleteDoc,serverTimestamp,query,orderBy} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {auth,db} from "./firebase-init.js?v=20261224-styles6";
const $=id=>document.getElementById(id);
let user=null,profileName="",families=[],familyId="",members=[],notes=[],assets=[],vehicles=[],vehicleServices=[],editIds={note:"",asset:"",vehicle:""};
const loaderSeq={families:0,members:0,notes:0,assets:0,vehicles:0};
const nextLoaderSeq=key=>++loaderSeq[key];
const isCurrentLoader=(key,seq)=>loaderSeq[key]===seq;
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=n=>new Intl.NumberFormat("zh-TW",{style:"currency",currency:"TWD",maximumFractionDigits:0}).format(Number(n)||0);
const say=(id,msg,bad=false)=>{const el=$(id);el.textContent=msg;el.classList.toggle("error",bad);};
const familyCol=name=>collection(db,"families",familyId,name);
// 記事更新者名稱以 uid 對照目前成員最新名稱，updatedByName 快照只作已離開成員的備援。
const memberDisplayName=(uid,fallback="")=>{const m=uid?members.find(x=>x.uid===uid):null;return (m&&typeof m.displayName==="string"&&m.displayName.trim())?m.displayName:(fallback||"");};
async function loadMembers(){
 const seq=nextLoaderSeq("members"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){members=[];return;}
 try{
  const s=await getDocs(collection(db,"families",targetFamilyId,"members"));
  if(!isCurrentLoader("members",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
  members=s.docs.map(d=>({uid:d.id,...d.data()}));
 }catch(e){console.warn("載入家庭成員名稱失敗",e);}
}
function setFamilyOptions(){["noteFamily","assetFamily","vehicleFamily"].forEach(id=>{$(id).replaceChildren(...families.map(f=>new Option(f.name,f.id)));$(id).value=familyId;});}
async function loadFamilies(){
 const seq=nextLoaderSeq("families"),uid=user.uid;
 const snap=await getDocs(collection(db,"users",uid,"familyRefs"));
 if(!isCurrentLoader("families",seq)||user?.uid!==uid)return;
 families=[];
 for(const ref of snap.docs){const f=await getDoc(doc(db,"families",ref.id));if(!isCurrentLoader("families",seq)||user?.uid!==uid)return;if(f.exists())families.push({id:ref.id,name:f.data().name||"家庭"});}
 familyId=families[0]?.id||"";setFamilyOptions();
 await loadMembers();
 ["openNotesButton","openAssetsButton","openVehiclesButton"].forEach(id=>$(id).disabled=!familyId);
 const hint=$("lifeModulesFamilyHint");hint.hidden=!!familyId; 
}
function chooseFamily(id){familyId=id;setFamilyOptions();return loadMembers();}
function updateNotesHomeSummary(){
 $("notesHomeCount").textContent=notes.length+" 則記事";
 $("notesHomePinned").textContent=notes.filter(n=>n.pinned).length+" 則置頂";
 $("notesHomeLatest").textContent=notes.length?"最近："+(notes[0].title||"未命名記事"):"最近更新：尚無記事";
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
 $("vehiclesHomeServices").textContent="保養／維修紀錄 "+vehicleServices.length+" 筆";
}
async function loadNotes(){
 const seq=nextLoaderSeq("notes"),uid=user?.uid,targetFamilyId=familyId;
 if(!targetFamilyId){notes=[];return renderNotes();}
 const s=await getDocs(query(collection(db,"families",targetFamilyId,"notes"),orderBy("updatedAt","desc")));
 if(!isCurrentLoader("notes",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
 notes=s.docs.map(d=>({id:d.id,...d.data()}));renderNotes();
}
function renderNotes(){
 updateNotesHomeSummary();
 const host=$("notesList");host.replaceChildren();
 if(!notes.length){host.innerHTML='<p class="life-empty">目前沒有記事，新增第一則家庭記事吧。</p>';return;}
 notes.forEach(n=>{const card=document.createElement("article");card.className="life-record";const head=document.createElement("div");head.className="life-record-head";const title=document.createElement("strong");title.textContent=(n.pinned?"📌 ":"")+n.title;const meta=document.createElement("small");meta.textContent=(memberDisplayName(n.updatedBy,n.updatedByName)||"家庭成員")+"・"+(n.updatedAt?.toDate?n.updatedAt.toDate().toLocaleString("zh-TW"):"剛剛");head.append(title,meta);const body=document.createElement("p");body.textContent=n.content;const actions=recordActions(()=>editNote(n),()=>removeRecord("notes",n.id,"記事"));card.append(head,body,actions);host.append(card);});
}
function recordActions(edit,remove){const box=document.createElement("div");box.className="life-record-actions";for(const [label,fn,cls] of [["編輯",edit,""],["刪除",remove,"danger-text"]]){const b=document.createElement("button");b.type="button";b.className="text-button "+cls;b.textContent=label;b.addEventListener("click",fn);box.append(b);}return box;}
function editNote(n){editIds.note=n.id;$("noteTitle").value=n.title;$("noteContent").value=n.content;$("notePinned").checked=!!n.pinned;$("noteSaveButton").textContent="儲存修改";$("noteCancelButton").hidden=false;}
async function saveNote(e){e.preventDefault();if(!familyId)return say("notesMessage","請先建立或加入家庭空間。",true);const payload={title:$("noteTitle").value.trim(),content:$("noteContent").value.trim(),pinned:$("notePinned").checked,createdBy:user.uid,createdByName:profileName||user.displayName||"家庭成員",updatedBy:user.uid,updatedByName:profileName||user.displayName||"家庭成員",updatedAt:serverTimestamp()};if(!payload.title||!payload.content)return;
 try{if(editIds.note){const old=notes.find(n=>n.id===editIds.note);await updateDoc(doc(db,"families",familyId,"notes",editIds.note),{...payload,createdBy:old.createdBy,createdByName:old.createdByName,createdAt:old.createdAt});}else await addDoc(familyCol("notes"),{...payload,createdAt:serverTimestamp()});resetNote();await loadNotes();say("notesMessage","記事已儲存。");}catch(err){say("notesMessage","儲存失敗："+(err.code||err.message),true);}}
function resetNote(){editIds.note="";$("noteForm").reset();$("noteSaveButton").textContent="新增記事";$("noteCancelButton").hidden=true;}
async function loadAssets(){const seq=nextLoaderSeq("assets"),uid=user?.uid,targetFamilyId=familyId;if(!targetFamilyId){assets=[];return renderAssets();}const s=await getDocs(query(collection(db,"families",targetFamilyId,"assets"),orderBy("updatedAt","desc")));if(!isCurrentLoader("assets",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;assets=s.docs.map(d=>({id:d.id,...d.data()}));renderAssets();}
function renderAssets(){
 const host=$("assetsList");host.replaceChildren();let a=0,l=0;assets.forEach(x=>{if(x.kind==="liability")l+=Number(x.amount)||0;else a+=Number(x.amount)||0;const card=document.createElement("article");card.className="life-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=x.name;const amount=document.createElement("strong");amount.textContent=(x.kind==="liability"?"負債 ":"資產 ")+money(x.amount);top.append(title,amount);const meta=document.createElement("small");meta.textContent=(x.category||"未分類")+(x.institution?"・"+x.institution:"")+(x.note?"・"+x.note:"");card.append(top,meta,recordActions(()=>editAsset(x),()=>removeRecord("assets",x.id,"資產紀錄")));host.append(card);});
 $("assetTotal").textContent=money(a);$("liabilityTotal").textContent=money(l);$("netWorthTotal").textContent=money(a-l);updateAssetsHomeSummary(a,l);
 if(!assets.length)host.innerHTML='<p class="life-empty">尚未建立家庭資產或負債紀錄。</p>';
}
function editAsset(x){editIds.asset=x.id;$("assetName").value=x.name;$("assetKind").value=x.kind;$("assetCategory").value=x.category||"其他";$("assetAmount").value=x.amount;$("assetInstitution").value=x.institution||"";$("assetNote").value=x.note||"";$("assetSaveButton").textContent="儲存修改";$("assetCancelButton").hidden=false;}
async function saveAsset(e){e.preventDefault();if(!familyId)return say("assetsMessage","請先建立或加入家庭空間。",true);const amount=Number($("assetAmount").value);if(!Number.isFinite(amount)||amount<0)return say("assetsMessage","請輸入有效金額。",true);const payload={name:$("assetName").value.trim(),kind:$("assetKind").value,category:$("assetCategory").value,amount,institution:$("assetInstitution").value.trim(),note:$("assetNote").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.name)return;
 try{if(editIds.asset)await updateDoc(doc(db,"families",familyId,"assets",editIds.asset),payload);else await addDoc(familyCol("assets"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});resetAsset();await loadAssets();say("assetsMessage","資產資料已儲存。");}catch(err){say("assetsMessage","儲存失敗："+(err.code||err.message),true);}}
function resetAsset(){editIds.asset="";$("assetForm").reset();$("assetKind").value="asset";$("assetSaveButton").textContent="新增紀錄";$("assetCancelButton").hidden=true;}

async function loadVehicles(){const seq=nextLoaderSeq("vehicles"),uid=user?.uid,targetFamilyId=familyId;if(!targetFamilyId){vehicles=[];vehicleServices=[];return renderVehicles();}const s=await getDocs(query(collection(db,"families",targetFamilyId,"vehicles"),orderBy("updatedAt","desc")));if(!isCurrentLoader("vehicles",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;vehicles=s.docs.map(d=>({id:d.id,...d.data()}));const logs=await getDocs(query(collection(db,"families",targetFamilyId,"vehicleMaintenance"),orderBy("serviceDate","desc")));if(!isCurrentLoader("vehicles",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;vehicleServices=logs.docs.map(d=>({id:d.id,...d.data()}));renderVehicles();}
function renderVehicles(){
 updateVehiclesHomeSummary();
 const host=$("vehiclesList");host.replaceChildren();const serviceHost=$("vehicleServicesList");serviceHost.replaceChildren();
 $("serviceVehicle").replaceChildren(...vehicles.map(v=>new Option(v.name+"（"+v.plate+"）",v.id)));
 if(!vehicles.length)host.innerHTML='<p class="life-empty">尚未新增家庭車輛，請先建立車輛資料。</p>';
 vehicles.forEach(v=>{const card=document.createElement("article");card.className="life-record vehicle-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=v.name+"・"+v.plate;const model=document.createElement("small");model.textContent=v.model||"尚未填寫車型";top.append(title,model);const info=document.createElement("p");info.textContent=[v.fuel||"",v.year||"",v.mileage!==null&&v.mileage!==undefined?"目前里程 "+Number(v.mileage).toLocaleString("zh-TW")+" 公里":""].filter(Boolean).join("｜");const dates=document.createElement("div");dates.className="vehicle-deadlines";[["保險",v.insurance],["定檢",v.inspection],["牌照稅",v.licenseTax],["燃料費",v.fuelTax]].forEach(([label,value])=>{if(!value)return;const item=document.createElement("span");item.textContent=label+"："+value;const days=Math.ceil((new Date(value+"T00:00:00")-new Date(new Date().toDateString()))/86400000);if(days<=30)item.classList.add("vehicle-deadline-soon");dates.append(item);});const note=document.createElement("p");note.textContent=v.note||"";card.append(top,info,dates,note,recordActions(()=>editVehicle(v),()=>removeRecord("vehicles",v.id,"車輛資料")));host.append(card);});
 const names=new Map(vehicles.map(v=>[v.id,v.name+"（"+v.plate+"）"]));$("vehicleServiceCount").textContent=vehicleServices.length+" 筆";if(!vehicleServices.length)serviceHost.innerHTML='<p class="life-empty">尚無保養或費用紀錄。</p>';
 vehicleServices.forEach(x=>{const card=document.createElement("article");card.className="life-record";const top=document.createElement("div");top.className="life-record-head";const title=document.createElement("strong");title.textContent=(x.type||"用車紀錄")+"・"+(names.get(x.vehicleId)||"車輛已移除");const amount=document.createElement("strong");amount.textContent=money(x.cost);top.append(title,amount);const meta=document.createElement("small");meta.textContent=(x.serviceDate||"未填日期")+"｜"+(x.mileage!==null&&x.mileage!==undefined?Number(x.mileage).toLocaleString("zh-TW")+" 公里｜":"")+(x.description||"");card.append(top,meta,recordActions(()=>editVehicleService(x),()=>removeRecord("vehicleMaintenance",x.id,"保養／費用紀錄")));serviceHost.append(card);});
}
function editVehicle(v){editIds.vehicle=v.id;$("vehicleName").value=v.name||"";$("vehiclePlate").value=v.plate||"";$("vehicleModel").value=v.model||"";$("vehicleYear").value=v.year||"";$("vehicleFuel").value=v.fuel||"汽油";$("vehicleMileage").value=v.mileage??"";$("vehicleInsurance").value=v.insurance||"";$("vehicleInspection").value=v.inspection||"";$("vehicleLicenseTax").value=v.licenseTax||"";$("vehicleFuelTax").value=v.fuelTax||"";$("vehicleNote").value=v.note||"";$("vehicleSaveButton").textContent="儲存修改";$("vehicleCancelButton").hidden=false;}
async function saveVehicle(e){e.preventDefault();if(!familyId)return say("vehiclesMessage","請先建立或加入家庭空間。",true);const mileage=$("vehicleMileage").value,year=$("vehicleYear").value;const payload={name:$("vehicleName").value.trim(),plate:$("vehiclePlate").value.trim().toUpperCase(),model:$("vehicleModel").value.trim(),year:year?Number(year):0,fuel:$("vehicleFuel").value,mileage:mileage===""?null:Number(mileage),insurance:$("vehicleInsurance").value,inspection:$("vehicleInspection").value,licenseTax:$("vehicleLicenseTax").value,fuelTax:$("vehicleFuelTax").value,note:$("vehicleNote").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.name||!payload.plate)return;if(!Number.isInteger(payload.year)||payload.year<0||payload.year>2100)return say("vehiclesMessage","出廠年份格式不正確。",true);if(payload.mileage!==null&&(!Number.isFinite(payload.mileage)||payload.mileage<0))return say("vehiclesMessage","里程數格式不正確。",true);try{if(editIds.vehicle)await updateDoc(doc(db,"families",familyId,"vehicles",editIds.vehicle),payload);else await addDoc(familyCol("vehicles"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});resetVehicle();await loadVehicles();say("vehiclesMessage","車輛資料已儲存。");}catch(err){say("vehiclesMessage","儲存失敗："+(err.code||err.message),true);}}
function resetVehicle(){editIds.vehicle="";$("vehicleForm").reset();$("vehicleFuel").value="汽油";$("vehicleSaveButton").textContent="新增車輛";$("vehicleCancelButton").hidden=true;}
function editVehicleService(x){$("serviceVehicle").value=x.vehicleId;$("serviceDate").value=x.serviceDate||"";$("serviceType").value=x.type||"定期保養";$("serviceMileage").value=x.mileage??"";$("serviceCost").value=x.cost??0;$("serviceDescription").value=x.description||"";$("vehicleServiceForm").dataset.editId=x.id;$("vehicleServiceForm").querySelector("button[type=submit]").textContent="儲存費用紀錄";}
async function saveVehicleService(e){e.preventDefault();if(!familyId)return say("vehicleServiceMessage","請先建立或加入家庭空間。",true);const mileage=$("serviceMileage").value,payload={vehicleId:$("serviceVehicle").value,serviceDate:$("serviceDate").value,type:$("serviceType").value,mileage:mileage===""?null:Number(mileage),cost:Number($("serviceCost").value),description:$("serviceDescription").value.trim(),updatedBy:user.uid,updatedAt:serverTimestamp()};if(!payload.vehicleId||!payload.serviceDate||!payload.description||!Number.isFinite(payload.cost)||payload.cost<0)return say("vehicleServiceMessage","請確認車輛、日期、說明及費用。",true);if(payload.mileage!==null&&(!Number.isFinite(payload.mileage)||payload.mileage<0))return say("vehicleServiceMessage","里程數格式不正確。",true);try{const editId=$("vehicleServiceForm").dataset.editId;if(editId)await updateDoc(doc(db,"families",familyId,"vehicleMaintenance",editId),payload);else await addDoc(familyCol("vehicleMaintenance"),{...payload,createdBy:user.uid,createdAt:serverTimestamp()});$("vehicleServiceForm").reset();delete $("vehicleServiceForm").dataset.editId;$("vehicleServiceForm").querySelector("button[type=submit]").textContent="新增費用紀錄";await loadVehicles();say("vehicleServiceMessage","保養／費用紀錄已儲存。");}catch(err){say("vehicleServiceMessage","儲存失敗："+(err.code||err.message),true);}}
async function removeRecord(collectionName,id,label){if(!confirm("確定刪除這筆"+label+"？"))return;try{await deleteDoc(doc(db,"families",familyId,collectionName,id));if(collectionName==="notes")await loadNotes();else if(collectionName==="assets")await loadAssets();else await loadVehicles();}catch(err){say(collectionName==="notes"?"notesMessage":collectionName==="assets"?"assetsMessage":collectionName==="vehicles"?"vehiclesMessage":"vehicleServiceMessage","刪除失敗："+(err.code||err.message),true);}}
function showModal(id){$(id).hidden=false;document.body.classList.add("modal-open");}
function hideModal(id){$(id).hidden=true;document.body.classList.remove("modal-open");}
function wireModal(id,closeId,formId,scopeId,loader,refreshId){$(closeId).addEventListener("click",()=>hideModal(id));$(id).addEventListener("click",e=>{if(e.target.matches("[data-life-close]"))hideModal(id);});$(scopeId).addEventListener("change",async()=>{try{await chooseFamily($(scopeId).value);await loader();}catch(err){console.error(err);}});$(refreshId).addEventListener("click",async()=>{try{await loadMembers();await loader();}catch(err){say(formId==="noteForm"?"notesMessage":formId==="assetForm"?"assetsMessage":"vehiclesMessage","讀取失敗："+(err.code||err.message),true);}});$(formId).addEventListener("submit",formId==="noteForm"?saveNote:formId==="assetForm"?saveAsset:saveVehicle);}
$("openNotesButton").addEventListener("click",async()=>{showModal("notesModal");try{await loadMembers();await loadNotes();}catch(e){say("notesMessage","載入失敗："+(e.code||e.message),true);}});
$("openAssetsButton").addEventListener("click",async()=>{showModal("assetsModal");try{await loadAssets();}catch(e){say("assetsMessage","載入失敗："+(e.code||e.message),true);}});
$("openVehiclesButton").addEventListener("click",async()=>{showModal("vehiclesModal");try{await loadVehicles();}catch(e){say("vehiclesMessage","載入失敗："+(e.code||e.message),true);}});
wireModal("notesModal","notesCloseButton","noteForm","noteFamily",loadNotes,"notesRefreshButton");
wireModal("assetsModal","assetsCloseButton","assetForm","assetFamily",loadAssets,"assetsRefreshButton");
wireModal("vehiclesModal","vehiclesCloseButton","vehicleForm","vehicleFamily",loadVehicles,"vehiclesRefreshButton");
$("noteCancelButton").addEventListener("click",resetNote);$("assetCancelButton").addEventListener("click",resetAsset);$("vehicleCancelButton").addEventListener("click",resetVehicle);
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
 profileName="";families=[];familyId="";members=[];notes=[];assets=[];vehicles=[];vehicleServices=[];
 ["openNotesButton","openAssetsButton","openVehiclesButton"].forEach(id=>$(id).disabled=true);
 $("lifeModulesFamilyHint").hidden=false;
 ["notesModal","assetsModal","vehiclesModal"].forEach(id=>{$(id).hidden=true;});
 document.body.classList.remove("modal-open");
 resetNote();resetAsset();resetVehicle();
 $("vehicleServiceForm").reset();delete $("vehicleServiceForm").dataset.editId;
 $("vehicleServiceForm").querySelector("button[type=submit]").textContent="新增費用紀錄";
 setFamilyOptions();
 ["notesMessage","assetsMessage","vehiclesMessage","vehicleServiceMessage"].forEach(id=>say(id,""));
 renderNotes();renderAssets();renderVehicles();return;}try{const p=await getDoc(doc(db,"users",user.uid));profileName=p.exists()?p.data().displayName||"" : "";await loadFamilies();await Promise.all([loadNotes(),loadAssets(),loadVehicles()]);}catch(e){console.error("生活模組初始化失敗",e);$("lifeModulesFamilyHint").textContent="家庭資料載入失敗："+(e.code||e.message);}});
