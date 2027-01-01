// 📊 月報表圖表：純 SVG 自繪（無外部 CDN），繳卡費不計支出。
const $ = id => document.getElementById(id);
function formatTwd(value) {
  return new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(value || 0);
}
const MONTHLY_COLORS=["#4776c7","#e28b45","#4d9b78","#9874c7","#d45e70","#65a9b5","#b39a45","#718096","#c17d9b","#829b58"];
export function shiftMonth(month,delta){
 const [y,m]=String(month).split("-").map(Number),total=y*12+m-1+delta;
 return Math.floor(total/12)+"-"+String(total%12+1).padStart(2,"0");
}
function monthlyTotals(rows,month){
 const inMonth=rows.filter(x=>(x.date||"").startsWith(month));
 return {
  income:inMonth.filter(x=>x.type==="income").reduce((n,x)=>n+(Number(x.amount)||0),0),
  expense:inMonth.filter(x=>x.type==="expense").reduce((n,x)=>n+(Number(x.amount)||0),0)
 };
}
export function buildMonthlyReportData(rows,month){
 const cur=monthlyTotals(rows,month),prevMonth=shiftMonth(month,-1),prev=monthlyTotals(rows,prevMonth);
 const totals=new Map();
 rows.filter(x=>x.type==="expense"&&(x.date||"").startsWith(month))
   .forEach(x=>totals.set(x.category||"未分類",(totals.get(x.category||"未分類")||0)+(Number(x.amount)||0)));
 const categories=[...totals.entries()].sort((a,b)=>b[1]-a[1]).map(([name,value])=>({name,value}));
 const trend=Array.from({length:6},(_,i)=>{
  const key=shiftMonth(month,i-5);
  return {month:key,label:Number(key.slice(5))+"月",...monthlyTotals(rows,key)};
 });
 return {month,prevMonth,...cur,balance:cur.income-cur.expense,prevExpense:prev.expense,categories,trend};
}
function svgEl(tag,attrs={}){
 const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
 Object.entries(attrs).forEach(([k,v])=>el.setAttribute(k,v));
 return el;
}
export function renderMonthlyReportData(data){
 const summary=$("monthlyReportSummary");if(!summary)return;
 summary.replaceChildren();
 [["本月收入",data.income],["本月支出",data.expense],["本月結餘",data.balance]].forEach(([label,value])=>{
  const card=document.createElement("div");card.className="annual-report-card";
  const name=document.createElement("span");name.textContent=label;
  const amount=document.createElement("strong");amount.textContent=formatTwd(value);
  card.append(name,amount);summary.append(card);
 });
 const compare=$("monthlyReportCompare");
 if(!data.prevExpense&&!data.expense)compare.textContent="本月與上月都沒有支出紀錄。";
 else if(!data.prevExpense)compare.textContent="上月沒有支出紀錄，無法計算增減。";
 else{
  const pct=(data.expense-data.prevExpense)/data.prevExpense*100;
  compare.replaceChildren(document.createTextNode("與上月（"+formatTwd(data.prevExpense)+"）相比，支出"));
  const strong=document.createElement("strong");
  strong.textContent=(pct>0?"增加 ":pct<0?"減少 ":"持平 ")+Math.abs(pct).toFixed(1)+"%";
  compare.append(strong,document.createTextNode("（"+(data.expense>=data.prevExpense?"+":"−")+formatTwd(Math.abs(data.expense-data.prevExpense))+"）。"));
 }
 // 甜甜圈圖：stroke-dasharray 分段
 const donut=$("monthlyDonutChart"),legend=$("monthlyDonutLegend");
 donut.replaceChildren();legend.replaceChildren();
 const total=data.categories.reduce((n,x)=>n+x.value,0);
 const svg=svgEl("svg",{viewBox:"0 0 120 120",role:"img"});
 const r=46,c=2*Math.PI*r;
 if(!total){
  svg.append(svgEl("circle",{cx:60,cy:60,r,fill:"none",stroke:"var(--line)","stroke-width":18}));
  legend.textContent="尚無支出資料。";
  donut.setAttribute("aria-label","尚無支出資料");
 }else{
  let offset=0;
  data.categories.forEach((item,i)=>{
   const len=item.value/total*c;
   const seg=svgEl("circle",{cx:60,cy:60,r,fill:"none",stroke:MONTHLY_COLORS[i%MONTHLY_COLORS.length],
    "stroke-width":18,"stroke-dasharray":Math.max(len-1.5,0.5)+" "+(c-len+1.5),
    "stroke-dashoffset":-offset,transform:"rotate(-90 60 60)"});
   const title=svgEl("title");title.textContent=item.name+" "+formatTwd(item.value);
   seg.append(title);svg.append(seg);offset+=len;
   const line=document.createElement("div");line.className="expense-legend-item";
   const swatch=document.createElement("span");swatch.className="expense-swatch";swatch.style.background=MONTHLY_COLORS[i%MONTHLY_COLORS.length];
   const label=document.createElement("span");label.textContent=item.name;
   const amount=document.createElement("strong");amount.textContent=formatTwd(item.value)+"（"+Math.round(item.value/total*100)+"%）";
   line.append(swatch,label,amount);legend.append(line);
  });
  donut.setAttribute("aria-label",data.categories.map(x=>x.name+" "+Math.round(x.value/total*100)+"%").join("、"));
 }
 const centerLabel=svgEl("text",{x:60,y:57,"text-anchor":"middle","font-size":10,fill:"var(--muted)"});
 centerLabel.textContent="總支出";
 const centerValue=svgEl("text",{x:60,y:73,"text-anchor":"middle","font-size":13,"font-weight":800,fill:"var(--text)"});
 centerValue.textContent=formatTwd(total);
 svg.append(centerLabel,centerValue);donut.append(svg);
 // 近6個月趨勢長條圖
 const trendHost=$("monthlyTrendChart");trendHost.replaceChildren();
 const W=360,H=190,base=H-24,top=14,peak=Math.max(1,...data.trend.flatMap(x=>[x.income,x.expense]));
 const chart=svgEl("svg",{viewBox:"0 0 "+W+" "+H,role:"img"});
 chart.append(svgEl("line",{x1:6,x2:W-6,y1:base,y2:base,stroke:"var(--line)","stroke-width":1}));
 const groupW=(W-12)/6,barW=Math.min(18,groupW/2-4);
 data.trend.forEach((item,i)=>{
  const cx=6+groupW*i+groupW/2;
  [["income",item.income,"var(--success,#4d9b78)",cx-barW-1],["expense",item.expense,"var(--danger,#d45e70)",cx+1]].forEach(([type,value,color,x])=>{
   const h=value/peak*(base-top);
   const bar=svgEl("rect",{x,y:base-Math.max(h,value?2:0),width:barW,height:Math.max(h,value?2:0),rx:3,fill:color});
   const title=svgEl("title");title.textContent=item.month+(type==="income"?" 收入 ":" 支出 ")+formatTwd(value);
   bar.append(title);chart.append(bar);
  });
  const label=svgEl("text",{x:cx,y:H-6,"text-anchor":"middle","font-size":11,fill:"var(--muted)",
   "font-weight":item.month===data.month?800:400});
  label.textContent=item.label;chart.append(label);
 });
 trendHost.append(chart);
}
