const $ = id => document.getElementById(id);

const DEFAULT_LOCATION = { latitude: 25.064, longitude: 121.533, label: "台北市中山區（預設位置）" };

/* 天氣圖示用 inline SVG（emoji 的 🌫️ 在 iOS 會渲染成灰色糊方塊） */
const WX_SUN = '<circle cx="24" cy="24" r="9" fill="#fbbf24"/><g stroke="#f59e0b" stroke-width="3" stroke-linecap="round"><path d="M24 6v5M24 37v5M6 24h5M37 24h5M11 11l3.5 3.5M33.5 33.5L37 37M37 11l-3.5 3.5M14.5 33.5L11 37"/></g>';
const WX_CLOUD = '<path d="M15 36a8 8 0 1 1 1.6-15.8A11 11 0 0 1 38 24a7.5 7.5 0 0 1-2 14.7z" fill="#cbd5e1"/>';
const WX_CLOUD_DARK = '<path d="M15 34a8 8 0 1 1 1.6-15.8A11 11 0 0 1 38 22a7.5 7.5 0 0 1-2 14.7z" fill="#94a3b8"/>';
const WX_ICONS = {
  sun: WX_SUN,
  partly: '<circle cx="18" cy="17" r="7" fill="#fbbf24"/><g stroke="#f59e0b" stroke-width="2.6" stroke-linecap="round"><path d="M18 4v4M5 17h4M8.8 7.8l2.8 2.8M27.2 7.8l-2.8 2.8"/></g><path d="M18 40a7.5 7.5 0 1 1 1.5-14.8A10.5 10.5 0 0 1 40 29a7 7 0 0 1-2 13.8z" fill="#cbd5e1"/>',
  cloud: WX_CLOUD,
  fog: '<path d="M16 30a7.5 7.5 0 1 1 1.5-14.8A10.5 10.5 0 0 1 38 19a7 7 0 0 1-2 13.8z" fill="#cbd5e1"/><g stroke="#94a3b8" stroke-width="3" stroke-linecap="round"><path d="M12 38h24M16 44h20"/></g>',
  drizzle: WX_CLOUD_DARK + '<g fill="#38bdf8"><circle cx="17" cy="42" r="2"/><circle cx="25" cy="45" r="2"/><circle cx="33" cy="42" r="2"/></g>',
  rain: WX_CLOUD_DARK + '<g stroke="#0284c7" stroke-width="3" stroke-linecap="round"><path d="M17 40l-2 6M26 40l-2 6M35 40l-2 6"/></g>',
  snow: WX_CLOUD + '<g stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round"><path d="M17 40v7M13.8 41.8l6.4 3.4M20.2 41.8l-6.4 3.4M32 40v7M28.8 41.8l6.4 3.4M35.2 41.8l-6.4 3.4"/></g>',
  shower: '<circle cx="17" cy="15" r="6.5" fill="#fbbf24"/><path d="M18 36a7.5 7.5 0 1 1 1.5-14.8A10.5 10.5 0 0 1 40 25a7 7 0 0 1-2 13.8z" fill="#94a3b8"/><g stroke="#0284c7" stroke-width="3" stroke-linecap="round"><path d="M20 41l-2 6M30 41l-2 6"/></g>',
  thunder: WX_CLOUD_DARK + '<path d="M26 34l-7 10h5l-3 8 9-11h-5z" fill="#facc15"/>',
  thermo: '<rect x="21" y="6" width="6" height="26" rx="3" fill="#e2e8f0"/><circle cx="24" cy="38" r="7" fill="#f87171"/><rect x="22.6" y="20" width="2.8" height="16" fill="#f87171"/>'
};
function wxSvg(kind, size) {
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true" focusable="false">${WX_ICONS[kind] || WX_ICONS.thermo}</svg>`;
}
function weatherDescription(code) {
  if (code === 0) return ["晴朗", "sun"];
  if ([1, 2].includes(code)) return ["晴時多雲", "partly"];
  if (code === 3) return ["多雲", "cloud"];
  if ([45, 48].includes(code)) return ["有霧", "fog"];
  if ([51, 53, 55, 56, 57].includes(code)) return ["毛毛雨", "drizzle"];
  if ([61, 63, 65, 66, 67].includes(code)) return ["下雨", "rain"];
  if ([71, 73, 75, 77].includes(code)) return ["降雪", "snow"];
  if ([80, 81, 82].includes(code)) return ["陣雨", "shower"];
  if ([85, 86].includes(code)) return ["陣雪", "snow"];
  if ([95, 96, 99].includes(code)) return ["雷雨", "thunder"];
  return ["天氣資料", "thermo"];
}

function formatHour(value) {
  const date = new Date(value);
  return date.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function renderHourly(hourly, currentTime) {
  const host = $("weatherHourly");
  if (!host) return;
  const start = hourly.time.findIndex(time => time > currentTime);
  const first = start >= 0 ? start : 0;
  const mobile = window.matchMedia("(max-width: 760px)").matches;
  const visibleHours = mobile ? 6 : 12;
  const times = hourly.time.slice(first, first + visibleHours);
  const values = times.map((time, offset) => {
    const i = first + offset;
    return {
      time,
      temperature: Number(hourly.temperature_2m[i]),
      rain: hourly.precipitation_probability?.[i],
      code: hourly.weather_code[i]
    };
  }).filter(item => Number.isFinite(item.temperature));
  if (!values.length) {
    host.innerHTML = '<p class="weather-empty">天氣預報暫時無法載入。</p>';
    return;
  }
  const width = mobile ? 600 : 720;
  const height = mobile ? 218 : 214;
  const left = mobile ? 46 : 30, right = mobile ? 570 : 690;
  const top = 24, bottom = 124;
  const temps = values.map(item => item.temperature);
  const min = Math.floor(Math.min(...temps) - 2);
  const max = Math.ceil(Math.max(...temps) + 2) || min + 1;
  const span = Math.max(4, max - min);
  const x = index => left + (values.length === 1 ? 0 : index * (right - left) / (values.length - 1));
  const y = value => bottom - (value - min) / span * (bottom - top);
  const points = values.map((item, index) => [x(index), y(item.temperature)]);
  const path = points.map((point, index) => `${index ? "L" : "M"} ${point[0].toFixed(1)} ${point[1].toFixed(1)}`).join(" ");
  const grid = [0, 1, 2].map(step => {
    const gy = top + step * (bottom - top) / 2;
    const label = Math.round(max - step * span / 2);
    return `<line class="weather-chart-grid" x1="${left}" y1="${gy}" x2="${right}" y2="${gy}"/><text class="weather-chart-axis" x="2" y="${gy + 3}">${label}°</text>`;
  }).join("");
  const marks = values.map((item, index) => {
    const px = x(index), py = y(item.temperature);
    const rain = Number.isFinite(item.rain) ? Math.round(item.rain) + "%" : "—";
    const hour = formatHour(item.time).slice(0, 2);
    const [condition, icon] = weatherDescription(item.code);
    return `<g class="weather-chart-point"><title>${formatHour(item.time)} · ${Math.round(item.temperature)}° · ${condition} · 降雨 ${rain}</title><circle class="weather-chart-dot" cx="${px}" cy="${py}" r="${mobile ? 5 : 4}"/><text class="weather-chart-temp" x="${px}" y="${py - (mobile ? 13 : 10)}" text-anchor="middle">${Math.round(item.temperature)}°</text><svg x="${px - 11}" y="134" width="22" height="22" viewBox="0 0 48 48" aria-hidden="true">${WX_ICONS[icon] || WX_ICONS.thermo}</svg><text class="weather-chart-time" x="${px}" y="178" text-anchor="middle">${hour}時</text><text class="weather-chart-rain" x="${px}" y="202" text-anchor="middle">${rain}</text></g>`;
  }).join("");
  const updateLabel = $("weatherMessage")?.dataset.updatedAt || "";
  host.innerHTML = `<div class="weather-chart-wrap"><svg class="weather-chart${mobile ? " weather-chart--mobile" : ""}" viewBox="0 0 ${width} ${height}" role="img" aria-label="未來 ${visibleHours} 小時氣溫折線圖，點位另顯示天氣狀況與降雨機率">${grid}<path class="weather-chart-line" d="${path}"/>${marks}</svg></div>`;
   const updated = $("weatherUpdated");
   if (updated) updated.textContent = updateLabel ? `更新時間：${updateLabel}` : "";
}

const WX_CACHE_KEY = "lifehub-weather-cache";
function renderWeather(data, label) {
  const message = $("weatherMessage");
  const current = data.current;
  const [description, icon] = weatherDescription(current.weather_code);
  $("weatherLocation").textContent = label;
  $("weatherIcon").innerHTML = wxSvg(icon, 72);
  $("weatherTemperature").textContent = Math.round(current.temperature_2m) + "°";
  $("weatherDescription").textContent = description;
  $("weatherFeelsLike").textContent = Math.round(current.apparent_temperature) + "°";
  $("weatherHumidity").textContent = Math.round(current.relative_humidity_2m) + "%";
  $("weatherWind").textContent = Math.round(current.wind_speed_10m) + " km/h";
  $("weatherRain").textContent = Math.round(current.precipitation) + " mm";
  if (message) { message.dataset.updatedAt = formatHour(current.time); message.textContent = ""; }
  renderHourly(data.hourly, current.time);
}
async function loadWeather(position, label) {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(position.latitude),
    longitude: String(position.longitude),
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m",
    hourly: "temperature_2m,precipitation_probability,weather_code",
    forecast_days: "2",
    timezone: "Asia/Taipei"
  }).toString();
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("天氣服務暫時無法回應");
    const data = await response.json();
    renderWeather(data, label);
    try {
      localStorage.setItem(WX_CACHE_KEY, JSON.stringify({
        data, label, ts: Date.now(),
        pos: { latitude: position.latitude, longitude: position.longitude }
      }));
    } catch (e) {}
    return true;
  } catch (error) {
    const message = $("weatherMessage");
    if ($("weatherTemperature").textContent === "--°") {
      if (message) message.textContent = "目前無法取得天氣資料，請稍後重新整理。";
      $("weatherHourly").innerHTML = '<p class="weather-empty">天氣預報暫時無法載入。</p>';
    }
    return false;
  }
}
function readWeatherCache() {
  try {
    const c = JSON.parse(localStorage.getItem(WX_CACHE_KEY) || "null");
    if (c && c.data && Date.now() - c.ts < 3 * 3600 * 1000) return c;
  } catch (e) {}
  return null;
}

export function initWeatherModule() {
  const refresh = $("weatherRefreshButton");
  if (!refresh) return;
  let requestId = 0;
  const refreshWeather = (manual = false) => {
    const id = ++requestId;
    const cache = readWeatherCache();
    /* 先用上次位置（或預設位置）立刻抓，不等定位；定位回來且位置差異大再重抓 */
    const firstPos = (cache && cache.pos) || DEFAULT_LOCATION;
    const firstLabel = (cache && cache.label) || DEFAULT_LOCATION.label;
    loadWeather(firstPos, firstLabel);
    /* iOS PWA 定位授權不保留，開啟時主動定位會每次跳授權詢問；
       改為只有使用者按重新整理（manual）才定位，開啟時用上次位置 */
    if (!manual) {
      if (!cache) { const m = $("weatherMessage"); if (m) m.textContent = "顯示預設位置天氣，按重新整理可取得目前位置。"; }
      return;
    }
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      position => {
        if (id !== requestId) return;
        const pos = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        const moved = Math.abs(pos.latitude - firstPos.latitude) > 0.05
          || Math.abs(pos.longitude - firstPos.longitude) > 0.05;
        if (moved || firstLabel !== "目前裝置位置") loadWeather(pos, "目前裝置位置");
      },
      () => {},
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }
    );
  };
  refresh.addEventListener("click", () => refreshWeather(true));
  /* 秒開：先渲染上次天氣快取，背景再更新 */
  const cache = readWeatherCache();
  if (cache) { try { renderWeather(cache.data, cache.label); } catch (e) {} }
  refreshWeather();
}
