import {
  collection, doc, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const $ = id => document.getElementById(id);
const cuisines = ["不限","台式","日式","韓式","中式","美式","義式","火鍋","燒烤","小吃","咖啡甜點","速食","其他"];
const money = value => Number(value || 0).toLocaleString("zh-TW");
const escText = value => String(value ?? "");

export function initFoodModule({ db, getUser, getFamilyId, getRole, getDisplayName }) {
  let places = [], history = [], sessions = [], votes = [], activeSession = null;
  let editingId = null, drawnPlace = null, rotation = 0, busy = false, loadedFamilyId = null, excludedIds = new Set();
  const recentDays = 30;

  function familyPath() { return ["families", getFamilyId()]; }
  function col(name) { return collection(db, ...familyPath(), name); }
  function canManage(item) {
    return ["owner","admin"].includes(getRole()) || item?.createdBy === getUser()?.uid;
  }
  function recentIds() {
    const cutoff = Date.now() - recentDays * 86400000;
    return new Set(history.filter(item => {
      const time = item.eatenAt?.toDate?.()?.getTime?.() || (item.eatenAt?.seconds || 0) * 1000;
      return time >= cutoff;
    }).map(item => item.placeId));
  }
  function setMessage(value, error=false) {
    const el=$("foodMessage"); if(!el)return;
    el.textContent=value; el.classList.toggle("error",error);
  }
  function showTab(tab) {
    ["places","decision","vote"].forEach(key => {
      $("foodView"+key[0].toUpperCase()+key.slice(1)).hidden = key !== tab;
      const btn=$("foodTab"+key[0].toUpperCase()+key.slice(1));
      btn.classList.toggle("active",key===tab);
      btn.setAttribute("aria-selected",String(key===tab));
    });
    if(tab==="decision")renderDecision();
    if(tab==="vote")renderVote();
  }
  function reset() {
    places=[];history=[];sessions=[];votes=[];activeSession=null;editingId=null;drawnPlace=null;loadedFamilyId=null;rotation=0;busy=false;excludedIds.clear();
    if($("foodModal"))$("foodModal").hidden=true;
    $("foodPlacesList").replaceChildren();$("foodCandidateList").replaceChildren();$("foodRecordButton").hidden=true;$("foodVoteCreateButton").disabled=true;$("foodHistoryCount").textContent="最近 30 天已記錄 0 次";
    $("foodVoteContent").textContent="請先選擇家庭。";$("foodResult").textContent="抽選結果會顯示在這裡。";
  }
  async function load(familyId=getFamilyId()) {
    if(!familyId || !getUser()) { reset(); return; }
    if(loadedFamilyId!==familyId){drawnPlace=null;rotation=0;excludedIds.clear();$("foodRecordButton").hidden=true;$("foodWheel").style.transform="rotate(0deg)";loadedFamilyId=familyId;}
    setMessage("正在載入家庭餐廳清單…");
    try {
      const [p,h,s] = await Promise.all([
        getDocs(collection(db,"families",familyId,"foodPlaces")),
        getDocs(collection(db,"families",familyId,"foodHistory")),
        getDocs(collection(db,"families",familyId,"foodSessions"))
      ]);
      if(getFamilyId()!==familyId || !getUser())return;
      places=p.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.name||"").localeCompare(b.name||"","zh-Hant"));
      history=h.docs.map(d=>({id:d.id,...d.data()}));
      sessions=s.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
      activeSession=sessions.find(x=>x.status==="voting")||null;
      votes=[];
      if(activeSession) {
        const v=await getDocs(collection(db,"families",familyId,"foodSessions",activeSession.id,"votes"));
        if(getFamilyId()!==familyId)return;
        votes=v.docs.map(d=>({id:d.id,...d.data()}));
      }
      $("foodHistoryCount").textContent="最近 30 天已記錄 "+history.filter(x=>recentIds().has(x.placeId)).length+" 次";
      setMessage("已載入 "+places.length+" 間餐廳。");
      renderPlaces();renderDecision();renderVote();
    } catch(error) {
      console.error("載入今天吃什麼資料失敗",error);
      setMessage("載入失敗："+(error.code||error.message||"未知錯誤")+"。請確認已發布新版 Firestore Rules。",true);
    }
  }
  function renderPlaces() {
    const host=$("foodPlacesList");host.replaceChildren();
    const active=places.filter(x=>x.active!==false);
    $("foodPlaceCount").textContent=active.length+" 間可選";
    if(!places.length){host.textContent="目前還沒有餐廳，先新增幾間常去的店吧。";return;}
    places.forEach(item=>{
      const card=document.createElement("article");card.className="food-place-card"+(item.active===false?" is-inactive":"");
      const main=document.createElement("div");main.className="food-place-main";
      const title=document.createElement("strong");title.textContent=item.name+(item.active===false?"（已停用）":"");
      const meta=document.createElement("small");meta.textContent=[item.cuisine||"未分類",item.area||"未填地區",item.pricePerPerson?("約 NT$ "+money(item.pricePerPerson)+"/人"):"未設定預算"].join(" · ");
      const note=document.createElement("p");note.textContent=item.note||"";
      main.append(title,meta);if(item.note)main.append(note);
      const actions=document.createElement("div");actions.className="food-place-actions";
      if(canManage(item)){
        const edit=document.createElement("button");edit.type="button";edit.className="secondary";edit.textContent="編輯";edit.addEventListener("click",()=>editPlace(item));
        const toggle=document.createElement("button");toggle.type="button";toggle.className="secondary";toggle.textContent=item.active===false?"重新啟用":"暫停選入";toggle.addEventListener("click",()=>togglePlace(item));
        const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";remove.addEventListener("click",()=>removePlace(item));
        actions.append(edit,toggle,remove);
      } else {
        const owner=document.createElement("span");owner.className="muted";owner.textContent="由 "+(item.createdByName||"家庭成員")+" 新增";actions.append(owner);
      }
      card.append(main,actions);host.append(card);
    });
  }
  function editPlace(item) {
    editingId=item.id;
    $("foodPlaceName").value=item.name||"";$("foodCuisine").value=cuisines.includes(item.cuisine)?item.cuisine:"其他";
    $("foodArea").value=item.area||"";$("foodPrice").value=item.pricePerPerson??"";
    $("foodNote").value=item.note||"";$("foodSaveButton").textContent="儲存修改";
    $("foodCancelEditButton").hidden=false;$("foodPlaceName").focus();
    setMessage("正在編輯「"+item.name+"」。");
  }
  function clearForm() {
    editingId=null;$("foodPlaceForm").reset();$("foodCuisine").value="台式";
    $("foodSaveButton").textContent="新增餐廳";$("foodCancelEditButton").hidden=true;
  }
  async function savePlace(event) {
    event.preventDefault();if(busy)return;
    const user=getUser(),familyId=getFamilyId();if(!user||!familyId)return;
    const name=$("foodPlaceName").value.trim(),priceRaw=$("foodPrice").value;
    const price=priceRaw===""?0:Number(priceRaw);
    if(!name||name.length>60){setMessage("餐廳名稱請輸入 1 至 60 個字。",true);return;}
    if(!Number.isSafeInteger(price)||price<0||price>100000){setMessage("每人預算請輸入 0 至 100,000 的整數。",true);return;}
    const wasEditing=!!editingId;
    const payload={name,cuisine:$("foodCuisine").value,area:$("foodArea").value.trim().slice(0,40),pricePerPerson:price,note:$("foodNote").value.trim().slice(0,200),updatedAt:serverTimestamp()};
    busy=true;$("foodSaveButton").disabled=true;
    try {
      if(editingId) {
        const target=places.find(x=>x.id===editingId);if(!canManage(target))throw new Error("你沒有修改這間餐廳的權限。");
        await updateDoc(doc(db,"families",familyId,"foodPlaces",editingId),payload);
      } else {
        const ref=doc(collection(db,"families",familyId,"foodPlaces"));
        await setDoc(ref,{...payload,active:true,createdBy:user.uid,createdByName:(getDisplayName()||user.displayName||user.email||"家庭成員").slice(0,40),createdAt:serverTimestamp()});
      }
      clearForm();await load(familyId);setMessage(wasEditing?"餐廳資料已更新。":"已新增餐廳。");
    } catch(error){console.error(error);setMessage("儲存失敗："+(error.code||error.message||"未知錯誤"),true);}
    finally{busy=false;$("foodSaveButton").disabled=false;}
  }
  async function togglePlace(item) {
    if(!canManage(item))return;
    try{await updateDoc(doc(db,"families",getFamilyId(),"foodPlaces",item.id),{active:item.active===false,updatedAt:serverTimestamp()});await load();}
    catch(error){setMessage("更新狀態失敗："+(error.code||error.message),true);}
  }
  async function removePlace(item) {
    if(!canManage(item)||!confirm("確定刪除「"+item.name+"」？既有用餐紀錄會保留，但不再列入抽選。"))return;
    try{await deleteDoc(doc(db,"families",getFamilyId(),"foodPlaces",item.id));await load();}
    catch(error){setMessage("刪除失敗："+(error.code||error.message),true);}
  }
  function filteredPlaces() {
    const cuisine=$("foodFilterCuisine").value,budget=$("foodFilterBudget").value,area=$("foodFilterArea").value.trim().toLocaleLowerCase(),avoid=$("foodAvoidRecent").checked,recent=recentIds();
    return places.filter(item=>item.active!==false)
      .filter(item=>cuisine==="不限"||item.cuisine===cuisine)
      .filter(item=>!budget||!item.pricePerPerson||item.pricePerPerson<=Number(budget))
      .filter(item=>!area||(item.area||"").toLocaleLowerCase().includes(area))
      .filter(item=>!excludedIds.has(item.id))
      .filter(item=>!avoid||!recent.has(item.id));
  }
  function renderDecision() {
    if(!$("foodWheel"))return;
    const options=filteredPlaces();
    $("foodCandidateCount").textContent="符合條件 "+options.length+" 間";
    const colors=["#f3b36b","#e9857a","#7fb9a6","#8295d6","#c09ad6","#d5b76b","#73a9c8","#d48fae"];
    const sectors=options.map((_,i)=>colors[i%colors.length]+" "+(i/options.length*100).toFixed(3)+"% "+((i+1)/options.length*100).toFixed(3)+"%");
    $("foodWheel").style.background=options.length?"conic-gradient("+sectors.join(",")+")":"var(--line)";
    $("foodWheel").setAttribute("aria-label",options.length+" 個候選餐廳的抽選轉盤");
    if(drawnPlace && !options.some(x=>x.id===drawnPlace.id))drawnPlace=null;
    $("foodRecordButton").hidden=!drawnPlace;
    $("foodRestoreExcludedButton").hidden=excludedIds.size===0;
    $("foodVoteCreateButton").disabled=options.length<2||busy;
    const candidateHost=$("foodCandidateList");candidateHost.replaceChildren();
    options.forEach(item=>{const chip=document.createElement("button");chip.type="button";chip.className="food-candidate-chip";chip.setAttribute("aria-pressed","false");chip.textContent=item.name+"　×";chip.title="點擊暫時排除這間餐廳";chip.addEventListener("click",()=>{excludedIds.add(item.id);renderDecision();});candidateHost.append(chip);});
    if(!drawnPlace)$("foodResult").textContent=options.length?"按下「幫我決定」抽出一間餐廳。":"目前沒有符合條件的餐廳，請調整篩選或新增餐廳。";
  }
  function spin() {
    if(busy)return;
    const options=filteredPlaces();if(!options.length){setMessage("沒有符合條件的餐廳，請調整篩選條件。",true);return;}
    const chosen=options[Math.floor(Math.random()*options.length)];
    const sector=360/options.length,index=options.findIndex(x=>x.id===chosen.id);
    rotation+=1440+(360-index*sector-sector/2);
    const wheel=$("foodWheel");wheel.style.transition="transform 3.2s cubic-bezier(.12,.72,.12,1)";wheel.style.transform="rotate("+rotation+"deg)";
    busy=true;$("foodSpinButton").disabled=true;drawnPlace=null;
    window.setTimeout(()=>{drawnPlace=chosen;$("foodResult").textContent="🎉 今天就吃這間！ "+chosen.name+ (chosen.area?"（"+chosen.area+"）":"");$("foodRecordButton").hidden=false;$("foodVoteCreateButton").disabled=filteredPlaces().length<2;busy=false;$("foodSpinButton").disabled=false;},3200);
  }
  async function recordEaten() {
    if(!drawnPlace||!getUser()||!getFamilyId())return;
    try{
      const user=getUser(),ref=doc(collection(db,"families",getFamilyId(),"foodHistory"));
      await setDoc(ref,{placeId:drawnPlace.id,placeName:drawnPlace.name,eatenAt:serverTimestamp(),createdBy:user.uid,createdByName:(getDisplayName()||user.displayName||"家庭成員").slice(0,40),createdAt:serverTimestamp()});
      drawnPlace=null;$("foodRecordButton").hidden=true;await load();setMessage("已記錄本次用餐，未來 30 天抽選時會優先避開。");
    }catch(error){setMessage("記錄失敗："+(error.code||error.message||"未知錯誤"),true);}
  }
  async function createPoll() {
    const options=filteredPlaces();if(options.length<2){setMessage("家庭投票至少需要 2 間符合條件的餐廳。",true);return;}
    if(activeSession){showTab("vote");return;}
    try{
      const user=getUser(),ref=doc(collection(db,"families",getFamilyId(),"foodSessions"));
      await setDoc(ref,{title:"今天吃什麼",candidateIds:options.slice(0,50).map(x=>x.id),status:"voting",createdBy:user.uid,createdByName:(getDisplayName()||user.displayName||"家庭成員").slice(0,40),winnerPlaceId:null,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),completedAt:null});
      await load();showTab("vote");setMessage("已建立家庭投票，邀請成員選擇想吃的餐廳。");
    }catch(error){setMessage("建立投票失敗："+(error.code||error.message||"未知錯誤"),true);}
  }
  async function voteFor(placeId) {
    if(!activeSession||activeSession.status!=="voting")return;
    const user=getUser();if(!user)return;
    try{
      const ref=doc(db,"families",getFamilyId(),"foodSessions",activeSession.id,"votes",user.uid);
      await setDoc(ref,{placeId,voterUid:user.uid,voterName:(getDisplayName()||user.displayName||"家庭成員").slice(0,40),createdAt:votes.find(x=>x.id===user.uid)?.createdAt||serverTimestamp(),updatedAt:serverTimestamp()});
      const snap=await getDocs(collection(db,"families",getFamilyId(),"foodSessions",activeSession.id,"votes"));
      votes=snap.docs.map(d=>({id:d.id,...d.data()}));renderVote();
      setMessage("已送出投票；再次選擇可修改自己的票。");
    }catch(error){setMessage("投票失敗："+(error.code||error.message||"未知錯誤"),true);}
  }
  function renderVote() {
    const host=$("foodVoteContent");host.replaceChildren();
    if(!activeSession){host.textContent="目前沒有進行中的家庭投票。可以先到「今天決定」頁面篩選餐廳，再建立投票。";return;}
    const heading=document.createElement("div");heading.className="food-poll-heading";
    const title=document.createElement("strong");title.textContent=activeSession.title||"今天吃什麼";
    const count=document.createElement("span");count.className="muted";count.textContent=votes.length+" 人已投票";
    heading.append(title,count);host.append(heading);
    const tally={};votes.forEach(v=>{tally[v.placeId]=(tally[v.placeId]||0)+1;});
    const options=activeSession.candidateIds.map(id=>places.find(p=>p.id===id)).filter(Boolean);
    options.forEach(place=>{
      const row=document.createElement("div");row.className="food-vote-option";
      const info=document.createElement("div");info.className="food-vote-info";
      const name=document.createElement("strong");name.textContent=place.name;
      const meta=document.createElement("small");meta.textContent=[place.cuisine,place.area,place.pricePerPerson?"約 NT$ "+money(place.pricePerPerson)+"/人":""].filter(Boolean).join(" · ");
      info.append(name,meta);
      const action=document.createElement("div");action.className="food-vote-action";
      const votesCount=document.createElement("span");votesCount.className="food-vote-count";votesCount.textContent=(tally[place.id]||0)+" 票";
      const button=document.createElement("button");button.type="button";button.className="secondary";button.textContent=votes.find(x=>x.id===getUser()?.uid)?.placeId===place.id?"已投這間":"投這間";button.disabled=button.textContent==="已投這間";button.addEventListener("click",()=>voteFor(place.id));
      action.append(votesCount,button);row.append(info,action);host.append(row);
    });
    const myVote=votes.find(x=>x.id===getUser()?.uid);
    if(myVote){const note=document.createElement("p");note.className="field-hint";note.textContent="你目前選擇："+(places.find(x=>x.id===myVote.placeId)?.name||"候選餐廳");host.append(note);}
    if(canManage(activeSession)){
      const finish=document.createElement("button");finish.type="button";finish.className="primary";finish.textContent="結束投票並公布結果";finish.disabled=!votes.length;finish.addEventListener("click",finishPoll);host.append(finish);
    }
  }
  async function finishPoll() {
    if(!activeSession||!canManage(activeSession)||!votes.length)return;
    const tally={};votes.forEach(v=>{tally[v.placeId]=(tally[v.placeId]||0)+1;});
    const max=Math.max(...Object.values(tally)),winners=Object.keys(tally).filter(id=>tally[id]===max);
    const winnerId=winners[Math.floor(Math.random()*winners.length)];
    try{
      await updateDoc(doc(db,"families",getFamilyId(),"foodSessions",activeSession.id),{status:"completed",winnerPlaceId:winnerId,completedAt:serverTimestamp(),updatedAt:serverTimestamp()});
      await load();const winner=places.find(x=>x.id===winnerId);
      setMessage("投票完成！結果："+(winner?.name||"已選出餐廳"));
      $("foodVoteContent").prepend(Object.assign(document.createElement("p"),{className:"food-poll-winner",textContent:"🏆 家庭決定： "+(winner?.name||"餐廳")}));
    }catch(error){setMessage("結束投票失敗："+(error.code||error.message||"未知錯誤"),true);}
  }
  function open() { $("foodModal").hidden=false;showTab("places");load();$("foodCloseButton").focus(); }
  function close() { $("foodModal").hidden=true; }
  $("foodPlaceForm").addEventListener("submit",savePlace);
  $("foodCancelEditButton").addEventListener("click",()=>{clearForm();setMessage("");});
  $("foodTabPlaces").addEventListener("click",()=>showTab("places"));
  $("foodTabDecision").addEventListener("click",()=>showTab("decision"));
  $("foodTabVote").addEventListener("click",()=>showTab("vote"));
  ["foodFilterCuisine","foodFilterBudget","foodFilterArea","foodAvoidRecent"].forEach(id=>$(id).addEventListener("input",renderDecision));
  $("foodSpinButton").addEventListener("click",spin);
  $("foodRecordButton").addEventListener("click",recordEaten);
  $("foodVoteCreateButton").addEventListener("click",createPoll);
  $("foodRestoreExcludedButton").addEventListener("click",()=>{excludedIds.clear();renderDecision();setMessage("已恢復所有暫時排除的餐廳。");});
  $("foodVoteRefreshButton").addEventListener("click",()=>load());
  $("foodCloseButton").addEventListener("click",close);
  $("foodModal").addEventListener("click",event=>{if(event.target.matches("[data-close-food]"))close();});
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!$("foodModal").hidden)close();});
  return { open, close, load, reset };
}
