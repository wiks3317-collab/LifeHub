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
  const times = hourly.time.slice(first, first + 12);
  host.innerHTML = times.map((time, offset) => {
    const i = first + offset;
    const [label, icon] = weatherDescription(hourly.weather_code[i]);
    const rain = hourly.precipitation_probability?.[i];
    return `<div class="weather-hour"><span class="weather-hour-time">${formatHour(time)}</span><span class="weather-hour-icon" aria-hidden="true">${icon}</span><strong>${Math.round(hourly.temperature_2m[i])}°</strong><small>${label}</small><small>降雨 ${Number.isFinite(rain) ? rain + "%" : "—"}</small></div>`;
  }).join("");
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
    if (message) message.textContent = "資料更新時間：" + formatHour(current.time) + " · 未來 12 小時預報";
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
