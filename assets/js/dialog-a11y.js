// Generic modal focus trap + scroll lock + focus return for [role=dialog][aria-modal=true]
let lastFocus=null;
function openDialogs(){return [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(el=>el.offsetParent!==null||getComputedStyle(el).position==='fixed'&&el.closest('[hidden]')===null);}
function visibleDialog(){const ds=openDialogs().filter(el=>!el.closest('[hidden]'));return ds[ds.length-1]||null;}
const obs=new MutationObserver(()=>{const d=visibleDialog();document.body.classList.toggle('modal-open',!!d);
  if(d&&!d.contains(document.activeElement)){lastFocus=document.activeElement;const t=d.querySelector('button,input,select,textarea,a[href],[tabindex]');t?.focus();}
  if(!d&&lastFocus){lastFocus.focus?.();lastFocus=null;}});
obs.observe(document.body,{attributes:true,subtree:true,attributeFilter:['hidden']});
document.addEventListener('keydown',e=>{
  if(e.key!=='Tab')return;const d=visibleDialog();if(!d)return;
  const f=[...d.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')].filter(el=>el.offsetParent!==null);
  if(!f.length)return;const first=f[0],last=f[f.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
});


// Collapsible boxes: [data-collapse] becomes a <details> with remembered state.
document.querySelectorAll('[data-collapse]').forEach(el=>{
  const key='lifehub-collapse-'+(el.dataset.collapseKey||el.dataset.collapse);
  const details=document.createElement('details');
  details.className='collapsible-box';
  const saved=localStorage.getItem(key);
  details.open=saved!==null?saved==='1':el.dataset.collapseOpen!=='false';
  const summary=document.createElement('summary');
  const title=document.createElement('span');title.textContent=el.dataset.collapse;
  const hint=document.createElement('span');hint.className='collapsible-hint';hint.textContent=details.open?'點擊收起':'點擊展開';
  summary.append(title,hint);
  el.parentNode.insertBefore(details,el);
  details.append(summary,el);
  details.addEventListener('toggle',()=>{
    localStorage.setItem(key,details.open?'1':'0');
    hint.textContent=details.open?'點擊收起':'點擊展開';
  });
});
// Editing a record fills a form that may be collapsed: open boxes in that modal.
document.addEventListener('click',e=>{
  const btn=e.target.closest('button');
  if(!btn||btn.textContent.trim()!=='編輯')return;
  const modal=btn.closest('[role="dialog"]')||document;
  modal.querySelectorAll('details.collapsible-box').forEach(d=>{d.open=true;});
});

// PWA standalone has no browser refresh UI: floating reload button.
if(navigator.standalone===true||matchMedia('(display-mode: standalone)').matches){
  const reloadBtn=document.createElement('button');
  reloadBtn.type='button';reloadBtn.className='pwa-reload-btn';reloadBtn.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
  reloadBtn.setAttribute('aria-label','重新整理');reloadBtn.title='重新整理';
  reloadBtn.addEventListener('click',()=>location.reload());
  document.body.append(reloadBtn);
}

// 記帳提醒時間 UI（獨立於推播模組，模組載入失敗也能設定時間）
(function(){
  const KEY="lifehub-push-times";
  const load=()=>{try{const t=JSON.parse(localStorage.getItem(KEY)||"[]");if(Array.isArray(t)&&t.length)return t.slice(0,6);}catch{}return ["21:30"];};
  let times=load();
  const host=document.getElementById("pushTimesList");
  const addBtn=document.getElementById("pushAddTimeButton");
  if(!host||!addBtn)return;
  const save=()=>{localStorage.setItem(KEY,JSON.stringify(times));document.dispatchEvent(new CustomEvent("lifehub-push-times-changed"));};
  const render=()=>{
    host.replaceChildren();
    times.forEach((time,index)=>{
      const row=document.createElement("div");row.className="push-time-row";
      const [curH,curM]=time.split(":");
      const hourSel=document.createElement("select");hourSel.setAttribute("aria-label","提醒小時");
      for(let h=0;h<24;h++){const o=document.createElement("option");o.value=String(h).padStart(2,"0");o.textContent=o.value;hourSel.append(o);}
      hourSel.value=curH;
      const colon=document.createElement("span");colon.textContent=":";
      const minSel=document.createElement("select");minSel.setAttribute("aria-label","提醒分鐘");
      for(let m=0;m<60;m+=5){const o=document.createElement("option");o.value=String(m).padStart(2,"0");o.textContent=o.value;minSel.append(o);}
      minSel.value=String(Math.round(Number(curM)/5)*5%60).padStart(2,"0");
      const apply=()=>{times[index]=hourSel.value+":"+minSel.value;times=[...new Set(times)];save();};
      hourSel.addEventListener("change",apply);
      minSel.addEventListener("change",apply);
      const input=document.createElement("span");input.className="push-time-selects";input.append(hourSel,colon,minSel);
      const remove=document.createElement("button");remove.type="button";remove.className="text-button danger-text";remove.textContent="刪除";
      remove.disabled=times.length<=1;
      remove.addEventListener("click",()=>{times.splice(index,1);save();render();});
      row.append(input,remove);host.append(row);
    });
    addBtn.disabled=times.length>=6;
  };
  addBtn.addEventListener("click",()=>{
    if(times.length>=6)return;
    const candidates=["12:30","18:30","09:00","15:00","20:00","22:30","08:00","13:00"];
    const next=candidates.find(t=>!times.includes(t))||"07:30";
    times.push(next);times=[...new Set(times)].sort();save();render();
  });
  render();
})();

// 離線提示橫幅
(function(){
  const bar=document.createElement("div");
  bar.className="offline-bar";bar.setAttribute("role","status");
  document.body.append(bar);
  let pending=Number(localStorage.getItem("lifehub-pending-writes")||0);
  const render=()=>{
    if(!navigator.onLine){
      bar.textContent="📴 目前離線，顯示上次同步資料"+(pending?"，"+pending+" 筆待同步":"");
      bar.classList.add("show");
    }else if(pending){
      bar.textContent="🔄 已連線，正在同步 "+pending+" 筆紀錄…";
      bar.classList.add("show");
    }else bar.classList.remove("show");
  };
  document.addEventListener("lifehub-offline-write",()=>{
    pending++;localStorage.setItem("lifehub-pending-writes",String(pending));render();
  });
  document.addEventListener("lifehub-writes-synced",()=>{
    pending=0;localStorage.removeItem("lifehub-pending-writes");render();
  });
  addEventListener("offline",render);
  addEventListener("online",render);
  render();
})();
