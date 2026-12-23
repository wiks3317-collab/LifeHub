import { googleMapsApiKey } from "../../config/maps-config.js";

const $ = id => document.getElementById(id);
const HISTORY_KEY = "lifehub-food-draw-history-v1";
const cuisineTypes = {
  taiwanese: ["taiwanese_restaurant","chinese_restaurant"],
  japanese: ["japanese_restaurant","sushi_restaurant","ramen_restaurant"],
  korean: ["korean_restaurant"],
  hotpot: ["hot_pot_restaurant"],
  bbq: ["barbecue_restaurant"],
  western: ["american_restaurant","italian_restaurant","pizza_restaurant"],
  cafe: ["cafe","coffee_shop","bakery","dessert_shop"],
  fast: ["fast_food_restaurant"]
};
let mapsPromise = null;

function loadMaps() {
  if (window.google?.maps?.importLibrary) return Promise.resolve();
  if (mapsPromise) return mapsPromise;
  mapsPromise = new Promise((resolve,reject) => {
    const callback = "__lifeHubMapsLoaded";
    window[callback] = () => { delete window[callback]; resolve(); };
    const script = document.createElement("script");
    const params = new URLSearchParams({key:googleMapsApiKey,v:"weekly",loading:"async",callback,libraries:"places"});
    script.src = "https://maps.googleapis.com/maps/api/js?" + params.toString();
    script.onerror = () => { delete window[callback]; mapsPromise=null; reject(new Error("Google Maps JavaScript API 載入失敗，請檢查 API Key 與網站限制。")); };
    document.head.append(script);
  });
  return mapsPromise;
}

export function initFoodModule() {
  let restaurants=[], drawn=null, rotation=0, busy=false, history=readHistory();
  function readHistory(){try{return JSON.parse(localStorage.getItem(HISTORY_KEY)||"[]").filter(x=>x&&x.placeId);}catch{return [];}}
  function saveHistory(){localStorage.setItem(HISTORY_KEY,JSON.stringify(history.slice(0,100)));}
  function message(text,error=false){$("foodMessage").textContent=text;$("foodMessage").classList.toggle("error",error);}
  function category(place){
    const type=place.primaryType||"";
    for(const [key,types] of Object.entries(cuisineTypes)) if(types.includes(type)) return key;
    const name=(place.primaryTypeDisplayName?.text||"").toLowerCase();
    if(/japan|sushi|ramen|日式/.test(name))return "japanese";
    if(/korean|韓式/.test(name))return "korean";
    if(/hot.?pot|火鍋/.test(name))return "hotpot";
    if(/barbecue|bbq|燒烤/.test(name))return "bbq";
    if(/cafe|coffee|bakery|dessert|咖啡|甜點/.test(name))return "cafe";
    if(/fast.?food|速食/.test(name))return "fast";
    if(/american|italian|pizza|美式|義式/.test(name))return "western";
    return "taiwanese";
  }
  function categoryLabel(key){return ({taiwanese:"台式／中式",japanese:"日式",korean:"韓式",hotpot:"火鍋",bbq:"燒烤",western:"美式／義式",cafe:"咖啡／甜點",fast:"速食"})[key]||"其他餐廳";}
  function filtered(){
    const cuisine=$("foodFilterCuisine").value,avoid=$("foodAvoidRecent").checked;
    const recent=new Set(history.filter(x=>Date.now()-x.drawnAt<30*86400000).map(x=>x.placeId));
    let list=restaurants.filter(p=>cuisine==="all"||category(p)===cuisine);
    if(avoid){const fresh=list.filter(p=>!recent.has(p.id));if(fresh.length)list=fresh;}
    return list;
  }
  function renderHistory(){
    const host=$("foodHistoryList");host.replaceChildren();
    if(!history.length){host.textContent="尚無抽選紀錄。";return;}
    history.slice(0,8).forEach(item=>{
      const row=document.createElement("article");row.className="food-place-card";
      const info=document.createElement("div");info.className="food-place-main";
      const title=document.createElement("strong");title.textContent=item.name;
      const meta=document.createElement("small");meta.textContent=new Date(item.drawnAt).toLocaleString("zh-TW");
      info.append(title,meta);row.append(info);host.append(row);
    });
  }
  function render(){
    const list=filtered();
    $("foodCandidateCount").textContent="符合條件 "+list.length+" 家";
    $("foodSpinButton").disabled=!list.length||busy;
    const colors=["#f3b36b","#e9857a","#7fb9a6","#8295d6","#c09ad6","#d5b76b","#73a9c8","#d48fae"];
    const sectors=list.map((_,i)=>colors[i%colors.length]+" "+(i/list.length*100).toFixed(3)+"% "+((i+1)/list.length*100).toFixed(3)+"%");
    $("foodWheel").style.background=list.length?"conic-gradient("+sectors.join(",")+")":"var(--line)";
    const host=$("foodCandidateList");host.replaceChildren();
    list.forEach(p=>{
      const chip=document.createElement("span");chip.className="food-candidate-chip";chip.textContent=p.displayName+" · "+categoryLabel(category(p));host.append(chip);
    });
  }
  async function search(){
    if(busy)return;
    const button=$("foodSearchButton");button.disabled=true;
    try{
      if(!googleMapsApiKey||googleMapsApiKey.includes("YOUR_"))throw new Error("尚未設定 Google Maps API Key，請填入 config/maps-config.js。");
      await loadMaps();
      const {Place}=await google.maps.importLibrary("places");
      const customLocation=$("foodCustomLocation").value.trim();
      let center, locationLabel;
      if(customLocation){
        message("正在搜尋指定地點：「"+customLocation+"」…");
        const locationResult=await Place.searchByText({textQuery:customLocation,fields:["displayName","formattedAddress","location","id"],maxResultCount:1});
        const matched=locationResult.places?.[0];
        if(!matched?.location)throw new Error("找不到這個地點，請輸入更完整的地址、行政區或地標名稱。");
        center={lat:matched.location.lat(),lng:matched.location.lng()};
        locationLabel=matched.formattedAddress||matched.displayName||customLocation;
      }else{
        if(!navigator.geolocation)throw new Error("此瀏覽器不支援定位功能，請改用上方自訂位置。");
        message("正在取得目前位置…");
        const pos=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:false,timeout:15000,maximumAge:300000}));
        center={lat:pos.coords.latitude,lng:pos.coords.longitude};
        locationLabel="目前裝置位置";
      }
      message("正在搜尋「"+locationLabel+"」附近餐廳…");
      const fields=["displayName","formattedAddress","location","googleMapsURI","primaryType","primaryTypeDisplayName","rating","id","types"];
      const radius=Number($("foodRadius").value);
      const baseRequest={fields,locationRestriction:{center,radius},maxResultCount:20,rankPreference:"DISTANCE"};
      const diagnostics=[];
      let places=[];
      // 第一輪：餐廳可作為次要類型也納入，避免只依賴 primaryType 漏掉店家。
      let response=await Place.searchNearby({...baseRequest,includedTypes:["restaurant"]});
      places=response.places||[];
      diagnostics.push("includedTypes restaurant："+places.length+" 家");
      // 第二輪：改用主要類型查詢。
      if(!places.length){
        response=await Place.searchNearby({...baseRequest,includedPrimaryTypes:["restaurant"]});
        places=response.places||[];
        diagnostics.push("includedPrimaryTypes restaurant："+places.length+" 家");
      }
      // 第三輪：擴大查詢後，僅保留 Google 回傳類型中含 restaurant 的店家。
      if(!places.length){
        response=await Place.searchNearby(baseRequest);
        const allPlaces=response.places||[];
        places=allPlaces.filter(p=>p.primaryType==="restaurant"||(Array.isArray(p.types)&&p.types.includes("restaurant")));
        diagnostics.push("附近地點："+allPlaces.length+" 家；其中餐廳："+places.length+" 家");
      }
      const rawPlaceCount=places.length;
      // 不因 displayName 欄位缺漏而丟棄 Google 已回傳的餐廳；同時兼容不同回傳格式。
      restaurants=places.map((p,index)=>{
        const displayName=typeof p.displayName==="string"?p.displayName:
          (p.displayName?.text||p.name?.split("/").pop()||"附近餐廳 "+(index+1));
        return {...p,displayName,id:p.id||p.googleMapsURI||p.name||("nearby-"+index)};
      });
      const validNameCount=restaurants.filter(p=>p.displayName).length;
      drawn=null;
      const coordinateLabel=center.lat.toFixed(5)+", "+center.lng.toFixed(5);
      const diagnosticText=diagnostics.join("；");
      $("foodResult").textContent=restaurants.length
        ?"Google Places 回傳 "+rawPlaceCount+" 筆，已載入 "+restaurants.length+" 家餐廳（"+locationLabel+"），請選擇料理類型後抽選。"
        :"在「"+locationLabel+"」附近 "+(radius/1000)+" 公里內沒有找到餐廳。搜尋座標："+coordinateLabel+"。查詢紀錄："+diagnosticText+"。";
      message(restaurants.length
        ?"附近餐廳搜尋完成：原始回傳 "+rawPlaceCount+" 筆、有效名稱 "+validNameCount+" 筆（"+diagnosticText+"）。"
        :"Google Places 查詢完成，但沒有回傳餐廳；座標 "+coordinateLabel+"。",!restaurants.length);
      render();
    }catch(error){console.error("LifeHub 附近餐廳搜尋失敗",error);message(error.message||"搜尋失敗，請稍後再試。",true);}
    finally{button.disabled=false;}
  }
  function spin(){
    const list=filtered();if(!list.length||busy)return;
    const chosen=list[Math.floor(Math.random()*list.length)];
    const index=list.findIndex(p=>p.id===chosen.id),sector=360/list.length;
    rotation+=1440+(360-index*sector-sector/2);
    busy=true;drawn=null;$("foodSpinButton").disabled=true;
    $("foodWheel").style.transition="transform 3.2s cubic-bezier(.12,.72,.12,1)";
    $("foodWheel").style.transform="rotate("+rotation+"deg)";
    window.setTimeout(async()=>{
      // Nearby Search 已要求 formattedAddress；若個別店家仍未回傳，抽中後再向 Place Details 補查。
      try{
        if(!chosen.formattedAddress&&typeof chosen.fetchFields==="function"){
          await chosen.fetchFields({fields:["formattedAddress","googleMapsURI","displayName"]});
        }
      }catch(error){
        console.warn("補查餐廳地址失敗，仍提供 Google Maps 搜尋連結。",error);
      }
      const addressText=chosen.formattedAddress||"Google 未提供完整地址，可透過下方 Google Maps 查詢店家位置。";
      const mapsUrl=chosen.googleMapsURI||("https://www.google.com/maps/search/?"+new URLSearchParams({
        api:"1",
        query:chosen.displayName,
        ...(chosen.id?{query_place_id:chosen.id}:{})
      }).toString());
      drawn=chosen;busy=false;
      const result=$("foodResult");result.replaceChildren();
      const name=document.createElement("strong");name.textContent="🎉 今天就吃這間！ "+chosen.displayName;
      const address=document.createElement("p");address.textContent=addressText;
      const meta=document.createElement("p");meta.textContent=[categoryLabel(category(chosen)),chosen.rating?("⭐ "+chosen.rating):""].filter(Boolean).join(" · ");
      result.append(name,address,meta);
      const link=document.createElement("a");link.href=mapsUrl;link.target="_blank";link.rel="noopener noreferrer";link.textContent="在 Google Maps 查看／導航";result.append(link);
      history.unshift({placeId:chosen.id,name:chosen.displayName,drawnAt:Date.now(),address:chosen.formattedAddress||"",mapsUri:mapsUrl});
      history=history.slice(0,100);saveHistory();renderHistory();render();
      message(chosen.formattedAddress?"已自動記錄抽選結果。":"已記錄抽選結果；此店地址未能由 Places 取得，請透過 Google Maps 查看。",!chosen.formattedAddress);
    },3200);
  }
  function clearHistory(){if(!confirm("確定清除這台裝置上的抽選紀錄？"))return;history=[];saveHistory();renderHistory();render();message("抽選紀錄已清除。");}
  function open(){ $("foodModal").hidden=false;renderHistory();$("foodCloseButton").focus();if(!restaurants.length)search();}
  function close(){$("foodModal").hidden=true;}
  function reset(){close();}
  $("foodSearchButton").addEventListener("click",search);
  $("foodUseCurrentLocationButton").addEventListener("click",()=>{$("foodCustomLocation").value="";search();});
  $("foodCustomLocation").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();search();}});
  $("foodSpinButton").addEventListener("click",spin);
  $("foodFilterCuisine").addEventListener("change",render);
  $("foodAvoidRecent").addEventListener("change",render);
  $("foodRadius").addEventListener("change",()=>{restaurants=[];render();message("搜尋範圍已變更，請重新搜尋。");});
  $("foodClearHistoryButton").addEventListener("click",clearHistory);
  $("foodCloseButton").addEventListener("click",close);
  $("foodModal").addEventListener("click",e=>{if(e.target.matches("[data-close-food]"))close();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("foodModal").hidden)close();});
  renderHistory();return {open,close,reset};
}
