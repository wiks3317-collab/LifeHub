import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { collection, doc, getDocs, getDocsFromCache, addDoc, updateDoc, deleteDoc, serverTimestamp, query, where, orderBy, limit, startAfter } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-init.js?v=20261230h";
import { loadSharedProfile, loadSharedFamilies, loadSharedMembers, clearSharedCache } from "./shared-data.js?v=20261230h";
const $ = id => document.getElementById(id);
let user = null, profileName = "", families = [], familyId = "", familyMembers = [], tasks = [], editingId = "";
// 已完成待辦延遲分頁載入：首頁摘要只需要未完成，不抓全部歷史。
let doneCursor = null, doneLoaded = false, doneHasMore = false;
const DONE_PAGE_SIZE = 30;
function resetDonePaging(){ doneCursor = null; doneLoaded = false; doneHasMore = false; }
function sortTasks(list){
  return list.sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
}
const loaderSeq={families:0,members:0,tasks:0};
const nextLoaderSeq=key=>++loaderSeq[key];
const isCurrentLoader=(key,seq)=>loaderSeq[key]===seq;

const escapeText = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const today = () => { const d = new Date(); return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"); };
const dateLabel = value => value ? new Date(value+"T00:00:00").toLocaleDateString("zh-TW",{month:"numeric",day:"numeric",weekday:"short"}) : "未設定期限";
const notify = (text,error=false) => { $("taskMessage").textContent=text; $("taskMessage").classList.toggle("error",error); };
// 負責人名稱以 uid 對照目前成員最新名稱，assigneeName 快照只作已離開成員的備援。
const memberDisplayName=(uid,fallback="")=>{const m=uid?familyMembers.find(x=>x.uid===uid):null;return (m&&typeof m.displayName==="string"&&m.displayName.trim())?m.displayName:(fallback||"");};

function currentCollection(){ return $("taskScope").value === "family" ? collection(db,"families",familyId,"tasks") : collection(db,"users",user.uid,"tasks"); }
function updateScopeUI(){
  const familyMode=$("taskScope").value==="family";
  $("taskFamilyPicker").hidden=!familyMode;
  $("taskAssigneeField").hidden=!familyMode;
  $("taskFamilyPicker").disabled=!families.length;
  const selectedAssignee=$("taskAssignee").value;
  $("taskAssignee").replaceChildren(new Option("不指定負責人",""));
  familyMembers.forEach(member=>$("taskAssignee").add(new Option(member.displayName || member.email || "家庭成員",member.uid)));
  $("taskAssignee").value=[...$("taskAssignee").options].some(o=>o.value===selectedAssignee)?selectedAssignee:"";
}
async function loadFamilies(){
  const seq=nextLoaderSeq("families"),uid=user.uid;
  families=await loadSharedFamilies(uid);
  if(!isCurrentLoader("families",seq)||user?.uid!==uid)return;
  $("taskFamily").replaceChildren(...families.map(f=>new Option(f.name,f.id)));
  if(families.length){familyId=families[0].id;$("taskFamily").value=familyId;await loadMembers();}
  else {familyId="";familyMembers=[];}
  $("taskScope").querySelector('option[value="family"]').disabled=!families.length;
  if(!families.length)$("taskScope").value="personal";
  updateScopeUI();
}
async function loadMembers(force=false){
  const seq=nextLoaderSeq("members"),uid=user?.uid,targetFamilyId=familyId;
  if(!targetFamilyId){familyMembers=[];return;}
  const members=await loadSharedMembers(targetFamilyId,{force});
  if(!isCurrentLoader("members",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
  familyMembers=members;
  updateScopeUI();
}
function taskPath(id){
  return $("taskScope").value==="family"
    ? doc(db,"families",familyId,"tasks",id)
    : doc(db,"users",user.uid,"tasks",id);
}
function render(){
  const host=$("taskList");host.replaceChildren();
  const open=tasks.filter(t=>t.status!=="done").length;
  const overdue=tasks.filter(t=>t.status!=="done"&&t.dueDate&&t.dueDate<today()).length;
  const dueToday=tasks.filter(t=>t.status!=="done"&&t.dueDate===today()).length;
  $("taskScopeSummary").textContent=$("taskScope").value==="family"?"家庭待辦":"個人待辦";
  $("taskOpenCount").textContent=open+" 項未完成";
  $("taskOverdueCount").textContent=!user?"登入後載入待辦":overdue?"逾期 "+overdue+" 項":"目前沒有逾期事項";
  $("taskDueTodayCount").textContent="今日到期 "+dueToday+" 項";
  const tomorrow=(()=>{const d=new Date();d.setDate(d.getDate()+1);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");})();
  const dueSoon=tasks.filter(t=>t.status!=="done"&&t.dueDate&&t.dueDate<=tomorrow).sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  const dueTomorrow=dueSoon.filter(t=>t.dueDate===tomorrow).length;
  $("taskDueSoonList").textContent=dueSoon.length?dueSoon.slice(0,3).map(t=>(t.dueDate<today()?"🔴逾期 ":t.dueDate===today()?"🟠今日 ":"🟡明日 ")+t.title).join("　")+(dueSoon.length>3?"　…共 "+dueSoon.length+" 項":""):"";
  const todayTasks=$("todayTasks");if(todayTasks){todayTasks.textContent=!user?"登入後載入":(overdue?"逾期 "+overdue+"・":"")+"今日 "+dueToday+"・明日 "+dueTomorrow;$("todayTasksChip")?.classList.toggle("budget-over-text",overdue>0);$("todayTasksChip")?.classList.toggle("budget-near-text",!overdue&&dueToday>0);}
  const filter=$("taskFilter").value;
  const shown=tasks.filter(t=>filter==="all"||(filter==="open"?t.status!=="done":t.status==="done"));
  // 未完成排前面；逾期／今日／明日到期置頂，其餘依到期日、再依建立時間。
  shown.sort((a,b)=>{
    const rank=t=>t.status==="done"?3:(t.dueDate&&t.dueDate<today()?0:(t.dueDate===today()?1:2));
    return rank(a)-rank(b)||(a.dueDate||"9999").localeCompare(b.dueDate||"9999")||(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0);
  });
  if(!shown.length){host.innerHTML='<p class="task-empty">目前沒有符合條件的事項。</p>';}
  shown.forEach(task=>{
    const row=document.createElement("article");row.className="task-row"+(task.status==="done"?" is-done":"");
    const check=document.createElement("input");check.type="checkbox";check.checked=task.status==="done";check.setAttribute("aria-label","完成 "+task.title);
    check.addEventListener("change",()=>toggleTask(task));
    const main=document.createElement("div");main.className="task-row-main";
    const title=document.createElement("strong");title.textContent=task.title;
    const meta=document.createElement("div");meta.className="task-row-meta";
    const due=document.createElement("span");due.textContent=dateLabel(task.dueDate);if(task.status!=="done"&&task.dueDate&&task.dueDate<today())due.className="task-overdue";
    const priority=document.createElement("span");priority.className="task-priority "+(task.priority||"normal");priority.textContent=({high:"高優先",normal:"一般",low:"低優先"})[task.priority]||"一般";
    meta.append(due,priority);
    const assigneeName=memberDisplayName(task.assigneeUid,task.assigneeName);if(assigneeName){const assignee=document.createElement("span");assignee.textContent="負責："+assigneeName;meta.append(assignee);}
    if(task.note){const note=document.createElement("small");note.textContent=task.note;main.append(title,meta,note);}else main.append(title,meta);
    const actions=document.createElement("div");actions.className="task-row-actions";
    const edit=document.createElement("button");edit.type="button";edit.className="text-button";edit.textContent="編輯";edit.addEventListener("click",()=>editTask(task));
    const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";remove.addEventListener("click",()=>removeTask(task));
    actions.append(edit,remove);row.append(check,main,actions);host.append(row);
  });
  if(filter!=="open"&&doneHasMore){
    const more=document.createElement("button");more.type="button";more.className="secondary";more.textContent="載入更多已完成事項";
    more.addEventListener("click",async()=>{more.disabled=true;try{await loadDonePage();}catch(error){notify("載入失敗："+(error.code||error.message),true);}});
    host.append(more);
  }
}
async function loadTasks(){
  if(!user)return;
  const seq=nextLoaderSeq("tasks"),uid=user.uid,scope=$("taskScope").value,targetFamilyId=familyId;
  if(scope==="family"&&!targetFamilyId){tasks=[];resetDonePaging();render();return;}
  // 只抓未完成（首頁摘要與預設清單所需）；已完成切到篩選時才分頁抓。
  // 先用本機快取渲染，再抓伺服器最新覆蓋。
  const openQuery=query(currentCollection(),where("status","==","open"));
  try{
    const cached=await getDocsFromCache(openQuery);
    if(!cached.empty&&isCurrentLoader("tasks",seq)&&user?.uid===uid){
      const doneTasks0=doneLoaded?tasks.filter(t=>t.status==="done"):[];
      tasks=sortTasks([...cached.docs.map(d=>({id:d.id,...d.data()})),...doneTasks0]);
      render();
    }
  }catch(e){}
  const snap=await getDocs(openQuery);
  if(!isCurrentLoader("tasks",seq)||user?.uid!==uid||$("taskScope").value!==scope||familyId!==targetFamilyId)return;
  const openTasks=snap.docs.map(d=>({id:d.id,...d.data()}));
  const doneTasks=doneLoaded?tasks.filter(t=>t.status==="done"):[];
  tasks=sortTasks([...openTasks,...doneTasks]);
  render();
  if($("taskFilter").value!=="open"&&!doneLoaded)await loadDonePage();
}
async function loadDonePage(){
  if(!user||(doneLoaded&&!doneHasMore))return;
  const seq=nextLoaderSeq("tasks"),uid=user.uid,scope=$("taskScope").value,targetFamilyId=familyId;
  if(scope==="family"&&!targetFamilyId)return;
  let snap;
  try{
    const constraints=[where("status","==","done"),orderBy("createdAt","desc"),limit(DONE_PAGE_SIZE+1)];
    if(doneCursor)constraints.push(startAfter(doneCursor));
    snap=await getDocs(query(currentCollection(),...constraints));
  }catch(error){
    // 複合索引未建立時退回無排序查詢（功能正確、較慢），索引連結在 console。
    if(error.code!=="failed-precondition"||doneCursor)throw error;
    console.warn("已完成待辦分頁需要複合索引，先退回全抓：",error.message);
    snap=await getDocs(query(currentCollection(),where("status","==","done")));
    if(!isCurrentLoader("tasks",seq)||user?.uid!==uid||$("taskScope").value!==scope||familyId!==targetFamilyId)return;
    const doneTasks=sortTasks(snap.docs.map(d=>({id:d.id,...d.data()})));
    tasks=sortTasks([...tasks.filter(t=>t.status!=="done"),...doneTasks]);
    doneLoaded=true;doneHasMore=false;doneCursor=null;render();return;
  }
  if(!isCurrentLoader("tasks",seq)||user?.uid!==uid||$("taskScope").value!==scope||familyId!==targetFamilyId)return;
  doneHasMore=snap.docs.length>DONE_PAGE_SIZE;
  const page=snap.docs.slice(0,DONE_PAGE_SIZE);
  doneCursor=page.length?page[page.length-1]:doneCursor;
  const known=new Set(tasks.map(t=>t.id));
  tasks=sortTasks([...tasks,...page.filter(d=>!known.has(d.id)).map(d=>({id:d.id,...d.data()}))]);
  doneLoaded=true;
  render();
}
function resetForm(){
  editingId="";$("taskForm").reset();$("taskDueDate").value="";$("taskPriority").value="normal";$("taskSubmitButton").textContent="新增待辦";$("taskCancelEdit").hidden=true;
}
async function saveTask(event){
  event.preventDefault();
  if(!user)return notify("請先登入 LifeHub。",true);
  if($("taskScope").value==="family"&&!familyId)return notify("請先建立或加入家庭空間。",true);
  const title=$("taskTitle").value.trim();if(!title)return;
  const assigneeUid=$("taskScope").value==="family"?$("taskAssignee").value:"";
  const assignee=familyMembers.find(m=>m.uid===assigneeUid);
  const payload={title,note:$("taskNote").value.trim(),dueDate:$("taskDueDate").value,priority:$("taskPriority").value,status:editingId?(tasks.find(t=>t.id===editingId)?.status||"open"):"open",createdBy:user.uid,createdByName:profileName||user.displayName||user.email||"LifeHub 成員",assigneeUid,assigneeName:assignee?(assignee.displayName||assignee.email||"家庭成員"):"",updatedAt:serverTimestamp()};
  try{
    const wasEditing=!!editingId;
    if(wasEditing){const ref=taskPath(editingId);const existing=tasks.find(t=>t.id===editingId);await updateDoc(ref,{...payload,createdBy:existing.createdBy,createdByName:existing.createdByName,createdAt:existing.createdAt});}
    else await addDoc(currentCollection(),{...payload,createdAt:serverTimestamp()});
    resetForm();resetDonePaging();tasks=tasks.filter(t=>t.status!=="done");await loadTasks();notify(wasEditing?"待辦事項已更新。":"待辦事項已新增。");
  }catch(error){console.error("儲存待辦失敗",error);notify("儲存失敗："+(error.code||error.message||"未知錯誤")+"。請確認最新版 Firestore Rules 已發布。",true);}
}
function editTask(task){
  editingId=task.id;$("taskTitle").value=task.title||"";$("taskNote").value=task.note||"";$("taskDueDate").value=task.dueDate||"";$("taskPriority").value=task.priority||"normal";
  $("taskAssignee").value=task.assigneeUid||"";$("taskSubmitButton").textContent="儲存修改";$("taskCancelEdit").hidden=false;$("taskTitle").focus();
}
async function toggleTask(task){
  try{await updateDoc(taskPath(task.id),{status:task.status==="done"?"open":"done",updatedAt:serverTimestamp()});resetDonePaging();tasks=tasks.filter(t=>t.status!=="done"&&t.id!==task.id);await loadTasks();}
  catch(error){notify("更新狀態失敗："+(error.code||error.message),true);}
}
async function removeTask(task){
  if(!confirm("確定刪除「"+task.title+"」？"))return;
  try{await deleteDoc(taskPath(task.id));resetDonePaging();tasks=tasks.filter(t=>t.status!=="done"&&t.id!==task.id);await loadTasks();notify("待辦事項已刪除。");}
  catch(error){notify("刪除失敗："+(error.code||error.message),true);}
}
function open(){ $("taskModal").hidden=false;(async()=>{await loadMembers(true);await loadTasks();})().catch(error=>notify("載入待辦失敗："+(error.code||error.message),true));$("taskTitle").focus(); }
function close(){ $("taskModal").hidden=true;resetForm(); }

$("taskForm").addEventListener("submit",saveTask);
$("taskCancelEdit").addEventListener("click",resetForm);
$("taskScope").addEventListener("change",async()=>{resetDonePaging();tasks=[];updateScopeUI();try{await loadTasks();}catch(error){notify("載入失敗："+(error.code||error.message),true);}});
$("taskFamily").addEventListener("change",async()=>{familyId=$("taskFamily").value;resetDonePaging();tasks=[];try{await loadMembers();await loadTasks();}catch(error){notify("切換家庭失敗："+(error.code||error.message),true);}});
$("taskFilter").addEventListener("change",async()=>{render();if($("taskFilter").value!=="open"&&!doneLoaded){try{await loadDonePage();}catch(error){notify("載入已完成事項失敗："+(error.code||error.message),true);}}});
$("taskRefreshButton").addEventListener("click",async()=>{resetDonePaging();tasks=tasks.filter(t=>t.status!=="done");try{await loadMembers(true);await loadTasks();}catch(error){notify("重新整理失敗："+(error.code||error.message),true);}});
$("openTasksButton").addEventListener("click",open);
$("taskCloseButton").addEventListener("click",close);
$("taskModal").addEventListener("click",event=>{if(event.target.matches("[data-close-tasks]"))close();});
document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!$("taskModal").hidden)close();});

window.addEventListener("lifehub:profile-name",event=>{
  const {uid,displayName}=event.detail||{};
  if(!user||uid!==user.uid||!displayName)return;
  profileName=displayName;
  familyMembers=familyMembers.map(m=>m.uid===uid?{...m,displayName}:m);
  updateScopeUI();render();
});
window.addEventListener("lifehub:shared-refreshed",async event=>{
 if(!user)return;
 if(event.detail?.kind==="families"){await loadFamilies();await loadTasks();}
 else if(event.detail?.kind==="members"){await loadFamilies();}
});
onAuthStateChanged(auth,async nextUser=>{
  user=nextUser;
  if(!user){
    Object.keys(loaderSeq).forEach(key=>loaderSeq[key]++);
    profileName="";families=[];familyId="";familyMembers=[];tasks=[];editingId="";resetDonePaging();clearSharedCache();
    $("openTasksButton").disabled=true;$("taskSignInHint").hidden=false;
    $("taskModal").hidden=true;document.body.classList.remove("modal-open");
    resetForm();$("taskScope").value="personal";
    $("taskFamily").replaceChildren();updateScopeUI();notify("登入後載入待辦事項。");render();return;
  }
  $("openTasksButton").disabled=false;$("taskSignInHint").hidden=true;
  try{
    const profile=await loadSharedProfile(user.uid);profileName=profile.displayName;
    await loadFamilies();await loadTasks();
  }catch(error){console.error("初始化待辦模組失敗",error);notify("待辦模組初始化失敗："+(error.code||error.message),true);}
});
