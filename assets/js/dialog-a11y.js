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
