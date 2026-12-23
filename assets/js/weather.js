const $ = id => document.getElementById(id);

const DEFAULT_LOCATION = { latitude: 25.064, longitude: 121.533, label: "台北市中山區（預設位置）" };

function weatherDescription(code) {
  if (code === 0) return ["晴朗", "☀️"];
  if ([1, 2].includes(code)) return ["晴時多雲", "🌤️"];
  if (code === 3) return ["多雲", "☁️"];
  if ([45, 48].includes(code)) return ["有霧", "🌫️"];
  if ([51, 53, 55, 56, 57].includes(code)) return ["毛毛雨", "🌦️"];
  if ([61, 63, 65, 66, 67].includes(code)) return ["下雨", "🌧️"];
  if ([71, 73, 75, 77].includes(code)) return ["降雪", "❄️"];
  if ([80, 81, 82].includes(code)) return ["陣雨", "🌧️"];
  if ([85, 86].includes(code)) return ["陣雪", "🌨️"];
  if ([95, 96, 99].includes(code)) return ["雷雨", "⛈️"];
  return ["天氣資料", "🌡️"];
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
  const height = mobile ? 218 : 190;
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
    return `<g class="weather-chart-point"><title>${formatHour(item.time)} · ${Math.round(item.temperature)}° · ${condition} · 降雨 ${rain}</title><circle class="weather-chart-dot" cx="${px}" cy="${py}" r="${mobile ? 5 : 4}"/><text class="weather-chart-temp" x="${px}" y="${py - (mobile ? 13 : 10)}" text-anchor="middle">${Math.round(item.temperature)}°</text><text class="weather-chart-icon" x="${px}" y="155" text-anchor="middle">${icon}</text><text class="weather-chart-time" x="${px}" y="178" text-anchor="middle">${hour}時</text><text class="weather-chart-rain" x="${px}" y="202" text-anchor="middle">${rain}</text></g>`;
  }).join("");
  const updateLabel = $("weatherMessage")?.dataset.updatedAt || "";\n  host.innerHTML = `<div class="weather-chart-wrap"><svg class="weather-chart${mobile ? " weather-chart--mobile" : ""}" viewBox="0 0 ${width} ${height}" role="img" aria-label="未來 ${visibleHours} 小時氣溫折線圖，點位另顯示天氣狀況與降雨機率">${grid}<path class="weather-chart-line" d="${path}"/>${marks}</svg></div><div class="weather-chart-legend"><span><i></i> 氣溫</span><span class="weather-chart-updated">${updateLabel ? `更新時間：${updateLabel}` : ""}</span></div>`;
}

async function loadWeather(position, label) {
  const message = $("weatherMessage");
  if (message) message.textContent = "正在更新天氣資訊…";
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
    const current = data.current;
    const [description, icon] = weatherDescription(current.weather_code);
    $("weatherLocation").textContent = label;
    $("weatherIcon").textContent = icon;
    $("weatherTemperature").textContent = Math.round(current.temperature_2m) + "°";
    $("weatherDescription").textContent = description;
    $("weatherFeelsLike").textContent = "體感 " + Math.round(current.apparent_temperature) + "°";
    $("weatherHumidity").textContent = Math.round(current.relative_humidity_2m) + "%";
    $("weatherWind").textContent = Math.round(current.wind_speed_10m) + " km/h";
    $("weatherRain").textContent = Math.round(current.precipitation) + " mm";
    renderHourly(data.hourly, current.time);
    if (message) { message.dataset.updatedAt = formatHour(current.time); message.textContent = ""; }\n    renderHourly(data.hourly, current.time);
  } catch (error) {
    if (message) message.textContent = "目前無法取得天氣資料，請稍後重新整理。";
    $("weatherHourly").innerHTML = '<p class="weather-empty">天氣預報暫時無法載入。</p>';
  }
}

export function initWeatherModule() {
  const refresh = $("weatherRefreshButton");
  if (!refresh) return;
  let requestId = 0;
  const refreshWeather = () => {
    const id = ++requestId;
    if (!navigator.geolocation) {
      loadWeather(DEFAULT_LOCATION, DEFAULT_LOCATION.label);
      return;
    }
    $("weatherMessage").textContent = "正在取得裝置位置…";
    navigator.geolocation.getCurrentPosition(
      position => {
        if (id !== requestId) return;
        loadWeather({ latitude: position.coords.latitude, longitude: position.coords.longitude }, "目前裝置位置");
      },
      () => {
        if (id !== requestId) return;
        loadWeather(DEFAULT_LOCATION, DEFAULT_LOCATION.label);
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }
    );
  };
  refresh.addEventListener("click", refreshWeather);
  refreshWeather();
}
