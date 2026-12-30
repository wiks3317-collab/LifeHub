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
  reloadBtn.type='button';reloadBtn.className='pwa-reload-btn';reloadBtn.textContent='↻';
  reloadBtn.setAttribute('aria-label','重新整理');reloadBtn.title='重新整理';
  reloadBtn.addEventListener('click',()=>location.reload());
  document.body.append(reloadBtn);
}
