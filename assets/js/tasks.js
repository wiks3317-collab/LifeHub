import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, serverTimestamp, query, orderBy } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-init.js?v=20261224-styles6";
const $ = id => document.getElementById(id);
let user = null, profileName = "", families = [], familyId = "", familyMembers = [], tasks = [], editingId = "";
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
  const refs=await getDocs(collection(db,"users",uid,"familyRefs"));
  if(!isCurrentLoader("families",seq)||user?.uid!==uid)return;
  families=[];
  for(const ref of refs.docs){
    const snap=await getDoc(doc(db,"families",ref.id));
    if(!isCurrentLoader("families",seq)||user?.uid!==uid)return;
    if(snap.exists())families.push({id:ref.id,name:snap.data().name||"家庭"});
  }
  $("taskFamily").replaceChildren(...families.map(f=>new Option(f.name,f.id)));
  if(families.length){familyId=families[0].id;$("taskFamily").value=familyId;await loadMembers();}
  else {familyId="";familyMembers=[];}
  $("taskScope").querySelector('option[value="family"]').disabled=!families.length;
  if(!families.length)$("taskScope").value="personal";
  updateScopeUI();
}
async function loadMembers(){
  const seq=nextLoaderSeq("members"),uid=user?.uid,targetFamilyId=familyId;
  familyMembers=[];
  if(!targetFamilyId)return;
  const snap=await getDocs(collection(db,"families",targetFamilyId,"members"));
  if(!isCurrentLoader("members",seq)||user?.uid!==uid||familyId!==targetFamilyId)return;
  familyMembers=snap.docs.map(d=>({uid:d.id,...d.data()}));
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
  const filter=$("taskFilter").value;
  const shown=tasks.filter(t=>filter==="all"||(filter==="open"?t.status!=="done":t.status==="done"));
  if(!shown.length){host.innerHTML='<p class="task-empty">目前沒有符合條件的事項。</p>';return;}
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
}
async function loadTasks(){
  if(!user)return;
  const seq=nextLoaderSeq("tasks"),uid=user.uid,scope=$("taskScope").value,targetFamilyId=familyId;
  if(scope==="family"&&!targetFamilyId){tasks=[];render();return;}
  const snap=await getDocs(query(currentCollection(),orderBy("createdAt","desc")));
  if(!isCurrentLoader("tasks",seq)||user?.uid!==uid||$("taskScope").value!==scope||familyId!==targetFamilyId)return;
  tasks=snap.docs.map(d=>({id:d.id,...d.data()}));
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
    resetForm();await loadTasks();notify(wasEditing?"待辦事項已更新。":"待辦事項已新增。");
  }catch(error){console.error("儲存待辦失敗",error);notify("儲存失敗："+(error.code||error.message||"未知錯誤")+"。請確認最新版 Firestore Rules 已發布。",true);}
}
function editTask(task){
  editingId=task.id;$("taskTitle").value=task.title||"";$("taskNote").value=task.note||"";$("taskDueDate").value=task.dueDate||"";$("taskPriority").value=task.priority||"normal";
  $("taskAssignee").value=task.assigneeUid||"";$("taskSubmitButton").textContent="儲存修改";$("taskCancelEdit").hidden=false;$("taskTitle").focus();
}
async function toggleTask(task){
  try{await updateDoc(taskPath(task.id),{status:task.status==="done"?"open":"done",updatedAt:serverTimestamp()});await loadTasks();}
  catch(error){notify("更新狀態失敗："+(error.code||error.message),true);}
}
async function removeTask(task){
  if(!confirm("確定刪除「"+task.title+"」？"))return;
  try{await deleteDoc(taskPath(task.id));await loadTasks();notify("待辦事項已刪除。");}
  catch(error){notify("刪除失敗："+(error.code||error.message),true);}
}
function open(){ $("taskModal").hidden=false;(async()=>{await loadMembers();await loadTasks();})().catch(error=>notify("載入待辦失敗："+(error.code||error.message),true));$("taskTitle").focus(); }
function close(){ $("taskModal").hidden=true;resetForm(); }

$("taskForm").addEventListener("submit",saveTask);
$("taskCancelEdit").addEventListener("click",resetForm);
$("taskScope").addEventListener("change",async()=>{updateScopeUI();try{await loadTasks();}catch(error){notify("載入失敗："+(error.code||error.message),true);}});
$("taskFamily").addEventListener("change",async()=>{familyId=$("taskFamily").value;try{await loadMembers();await loadTasks();}catch(error){notify("切換家庭失敗："+(error.code||error.message),true);}});
$("taskFilter").addEventListener("change",render);
$("taskRefreshButton").addEventListener("click",async()=>{try{await loadMembers();await loadTasks();}catch(error){notify("重新整理失敗："+(error.code||error.message),true);}});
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
onAuthStateChanged(auth,async nextUser=>{
  user=nextUser;
  if(!user){
    Object.keys(loaderSeq).forEach(key=>loaderSeq[key]++);
    profileName="";families=[];familyId="";familyMembers=[];tasks=[];editingId="";
    $("openTasksButton").disabled=true;$("taskSignInHint").hidden=false;
    $("taskModal").hidden=true;document.body.classList.remove("modal-open");
    resetForm();$("taskScope").value="personal";
    $("taskFamily").replaceChildren();updateScopeUI();notify("登入後載入待辦事項。");render();return;
  }
  $("openTasksButton").disabled=false;$("taskSignInHint").hidden=true;
  try{
    const profile=await getDoc(doc(db,"users",user.uid));profileName=profile.exists()?profile.data().displayName||"": "";
    await loadFamilies();await loadTasks();
  }catch(error){console.error("初始化待辦模組失敗",error);notify("待辦模組初始化失敗："+(error.code||error.message),true);}
});
