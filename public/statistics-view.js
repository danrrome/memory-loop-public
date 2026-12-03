import { barChart,donutChart,retentionLine,statisticColor,escapeStatisticsText,shortStatisticsDate } from "./statistics-charts.js";

export function createStatisticsView({ root, request, getDecks, onBack }) {
  const content = root.querySelector("#statisticsContent");
  const loading = root.querySelector("#statisticsLoading");
  const error = root.querySelector("#statisticsError");
  const errorText = root.querySelector("#statisticsErrorText");
  const scopeCaption = root.querySelector("#statisticsScopeCaption");
  const deck = root.querySelector("#statisticsDeck");
  const periods = [...root.querySelectorAll("[data-statistics-period]")];
  let period = "30", version = 0, abort = null, latest = null;
  root.querySelector("#statisticsBackButton").addEventListener("click",onBack);
  root.querySelector("#statisticsRetry").addEventListener("click",load);
  deck.addEventListener("change",load);
  for (const button of periods) button.addEventListener("click",() => {
    period=button.dataset.statisticsPeriod;
    for(const p of periods)p.setAttribute("aria-pressed",String(p===button));
    load();
  });
  function showDetail(target){
    const item=target.closest?.("[data-stat-detail]");
    const detail=item?.closest(".stat-panel")?.querySelector(".stat-chart-detail");
    if(detail)detail.textContent=item.dataset.statDetail;
  }
  root.addEventListener("click",e=>showDetail(e.target));
  root.addEventListener("focusin",e=>showDetail(e.target));
  root.addEventListener("mouseover",e=>showDetail(e.target));
  root.addEventListener("keydown",e=>{
    if(["Enter"," "].includes(e.key)&&e.target.matches?.(".stat-line [role=button]")){
      e.preventDefault();showDetail(e.target);
    }
  });
  async function load() {
    const current=++version;abort?.abort();abort=new AbortController();
    loading.hidden=false;error.hidden=true;content.hidden=true;
    scopeCaption.textContent="";
    root.setAttribute("aria-busy","true");
    try {
      const query=new URLSearchParams({period});if(deck.value)query.set("deckId",deck.value);
      const payload=await request(`/api/stats?${query}`,{signal:abort.signal});
      if(current!==version)return;
      scopeCaption.textContent=`${payload.statistics.scope.name} · ${payload.statistics.range.timeZone}`;
      latest=payload.statistics;
      content.innerHTML=renderStatistics(latest);content.hidden=false;
      const calendar=content.querySelector(".stat-calendar-scroll");
      if(calendar)calendar.scrollLeft=calendar.scrollWidth-calendar.clientWidth;
    } catch(e) {
      if(current!==version||e.name==="AbortError")return;
      errorText.textContent=e.message||"Не удалось загрузить статистику.";error.hidden=false;
    } finally {
      if(current===version){loading.hidden=true;root.setAttribute("aria-busy","false");}
    }
  }
  return { open() {
    const selected=deck.value;deck.replaceChildren(new Option("Вся коллекция",""));
    for(const d of getDecks())deck.add(new Option(`${"— ".repeat(d.depth)}${d.display_name}`,String(d.id)));
    if([...deck.options].some(o=>o.value===selected))deck.value=selected;
    return load();
  }, close(clear=false){version++;abort?.abort();root.setAttribute("aria-busy","false");if(clear){latest=null;content.replaceChildren();content.hidden=true;scopeCaption.textContent="";deck.replaceChildren();}} };
}

const number=new Intl.NumberFormat("ru-RU");
export function renderStatistics(stats) {
  const metrics=[["Ответов",stats.today.answers],["Карточек",stats.today.cards],
    ["Заметок",stats.today.notes],["Новых карточек",stats.today.introduced]];
  return `<section class="statistics-today"><h2>Сегодня</h2><div class="statistics-metrics">${metrics.map(([label,value])=>
    `<div class="statistics-metric"><strong>${number.format(value)}</strong><span>${label}</span></div>`).join("")}</div></section>
    <p class="statistics-caption">За период: ${number.format(stats.summary.answers)} ответов · ${number.format(stats.summary.cards)} карточек · ${number.format(stats.summary.notes)} заметок · ${number.format(stats.summary.activeDays)} активных дней.</p>
    ${stats.summary.answers?"":'<p class="statistics-empty-note">В этом периоде ещё нет ответов. Состав коллекции и назначенные даты показаны ниже.</p>'}
    <div class="statistics-grid">
      ${statisticsPanel("Календарь активности","Каждый день — один шаг вперёд",renderActivityCalendar(stats.daily),"stat-panel-wide")}
      ${statisticsPanel("Коллекция сейчас",`${number.format(stats.collection.notes)} заметок · ${number.format(stats.collection.startedNotes)} уже начато`,donutChart(stats.collection.composition,{label:"Состав текущих карточек"}))}
      ${statisticsPanel("Удержание","Первое отложенное припоминание карточки за день",renderRecall(stats.recall))}
      ${statisticsPanel("Ответы за период","Нажмите на столбец, чтобы увидеть даты и числа",barChart(stats.daily,[
        {key:"learning",label:"Обучение"},{key:"review",label:"Повторение"},{key:"relearning",label:"Переобучение"}
      ],{label:"Ответы по дням"}))}
      ${statisticsPanel("Ближайшие повторения","Уже назначенные даты на 30 дней",renderForecast(stats.forecast))}
      ${statisticsPanel("Твои оценки","Все ответы за выбранный период",renderRatings(stats.ratings))}
      ${statisticsPanel("Добавлено и начато","Заметки и карточки — разные единицы",renderAdded(stats))}
    </div>`;
}

const percent=value=>value===null?"—":`${new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1}).format(value)}%`;
function renderRecall(recall){
  const ring=donutChart([{key:"review",label:"Вспомнил",count:recall.passed},{key:"again",label:"Забыл",count:recall.failed}],
    {label:"Удержание",center:percent(recall.percent),caption:recall.total?"вспомнил":"нет проверок"});
  const groups=[["Молодые · до 21 дня",recall.young],["Зрелые · от 21 дня",recall.mature]];
  if(recall.unknown.total)groups.push(["Интервал неизвестен",recall.unknown]);
  return `${ring}<div class="stat-recall-groups">${groups.map(([label,g])=>`<div><span>${label}</span><strong>${percent(g.percent)}</strong><small>${number.format(g.total)} проверок</small></div>`).join("")}</div>
    ${recall.total?retentionLine(recall.daily):'<p class="stat-empty">Пока нет отложенных проверок. Первые показы и минутные учебные шаги сюда не входят.</p>'}`;
}
function renderForecast(forecast){
  return `<div class="stat-forecast-summary"><div><span>Просрочено</span><strong class="stat-overdue">${number.format(forecast.overdue)}</strong></div><div><span>На сегодня</span><strong>${number.format(forecast.today)}</strong></div><div><span>За 30 дней</span><strong>${number.format(forecast.scheduled)}</strong></div></div>
    ${barChart(forecast.days,[{key:"cards",label:"Назначено",color:"introduced"}],{label:"Даты назначенных повторений",maxPoints:30})}
    <p class="statistics-caption">Прокрутите график, чтобы увидеть все 30 дней.</p>
    ${forecast.beyond?`<p class="statistics-caption">Ещё ${number.format(forecast.beyond)} карточек назначено позже.</p>`:""}`;
}
function renderRatings(ratings){
  if(!ratings.some(r=>r.count))return '<p class="stat-empty">В этом периоде ещё нет ответов.</p>';
  return `<div class="stat-ratings">${ratings.map(r=>{
    const color=statisticColor(({1:"again",2:"learning",3:"good",4:"easy"})[r.rating]);
    const detail=`${r.label}: ${number.format(r.count)} ответов · ${percent(r.percent)}`;
    return `<button type="button" class="stat-rating-row" data-stat-detail="${escapeStatisticsText(detail)}"><span>${escapeStatisticsText(r.label)}</span><strong>${number.format(r.count)} <small>${percent(r.percent)}</small></strong><i><b style="width:${r.percent}%;background:${color}"></b></i></button>`;
  }).join("")}</div>`;
}
function renderAdded(stats){
  return `<h3 class="stat-subheading">Добавлено заметок · ${number.format(stats.added.reduce((s,d)=>s+d.notes,0))}</h3>
    ${barChart(stats.added,[{key:"notes",label:"Добавлено",color:"added"}],{label:"Добавленные заметки"})}
    <h3 class="stat-subheading">Впервые оценено карточек · ${number.format(stats.summary.introduced)}</h3>
    ${barChart(stats.daily,[{key:"introduced",label:"Первый ответ",color:"introduced"}],{label:"Впервые оценённые карточки"})}`;
}

export function statisticsPanel(title,description,body,className=""){
  return `<section class="stat-panel ${className}"><header><h2>${escapeStatisticsText(title)}</h2><p>${escapeStatisticsText(description)}</p></header>${body}<p class="stat-chart-detail" aria-live="polite">Нажмите на элемент диаграммы для подробностей.</p></section>`;
}

export function renderActivityCalendar(daily){
  const visible=daily.slice(-365),first=visible[0]?.date;
  if(!first)return '<p class="stat-empty">Пока нет данных.</p>';
  const max=Math.max(1,...visible.map(d=>d.answers));
  const lead=(new Date(`${first}T00:00:00Z`).getUTCDay()+6)%7;
  const placeholders=Array.from({length:lead},()=>'<span class="stat-calendar-placeholder"></span>').join("");
  const short=visible.length<=62;
  const cells=visible.map(d=>{
    const level=d.answers?Math.max(1,Math.ceil(d.answers/max*4)):0;
    const detail=`${d.date}: ${number.format(d.answers)} ответов, ${number.format(d.introduced)} новых карточек`;
    return `<button type="button" class="stat-calendar-cell stat-level-${level}" data-stat-detail="${escapeStatisticsText(detail)}" aria-label="${escapeStatisticsText(detail)}">${short?Number(d.date.slice(8,10)):""}</button>`;
  }).join("");
  return `<div class="stat-calendar-scroll"><div class="stat-calendar-shell ${short?"stat-calendar-short":""}"><div class="stat-weekdays" aria-hidden="true">${(short?["Пн","Вт","Ср","Чт","Пт","Сб","Вс"]:["Пн","","Ср","","Пт","","Вс"]).map(s=>`<span>${s}</span>`).join("")}</div><div class="stat-calendar">${placeholders}${cells}</div></div></div>
    <div class="stat-calendar-footer"><span>${shortStatisticsDate(first)} — ${shortStatisticsDate(visible.at(-1).date)}${daily.length>365?" · последние 365 дней":""}</span><span>Меньше <i class="stat-calendar-key stat-level-1"></i><i class="stat-calendar-key stat-level-2"></i><i class="stat-calendar-key stat-level-3"></i><i class="stat-calendar-key stat-level-4"></i> Больше</span></div>`;
}
