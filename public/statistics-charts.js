export const statisticNumber = new Intl.NumberFormat("ru-RU");
export function escapeStatisticsText(value) {
  return String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    .replaceAll('"',"&quot;").replaceAll("'","&#039;");
}
const colors={new:"var(--new)",learning:"var(--learn)",review:"var(--review)",young:"var(--review)",
  mature:"var(--stat-violet)",relearning:"var(--again)",again:"var(--again)",good:"var(--good)",easy:"var(--easy)",added:"var(--stat-violet)",introduced:"var(--blue)"};
export function statisticColor(key){return colors[key]||"var(--blue)";}
const count=value=>Math.max(0,Number.isFinite(Number(value))?Number(value):0);
export function shortStatisticsDate(date){return `${String(date).slice(8,10)}.${String(date).slice(5,7)}`;}

export function donutChart(items,{label="Состав",center=null,caption="карточек"}={}) {
  const total=items.reduce((sum,item)=>sum+count(item.count),0),circumference=2*Math.PI*42;
  let offset=0;
  const arcs=items.filter(i=>count(i.count)>0).map(item=>{
    const length=count(item.count)/total*circumference,start=offset;offset+=length;
    return `<circle cx="60" cy="60" r="42" fill="none" stroke="${statisticColor(item.key)}" stroke-width="9"
      stroke-dasharray="${length} ${circumference-length}" stroke-dashoffset="${-start}" transform="rotate(-90 60 60)" />`;
  }).join("");
  const summary=items.map(i=>`${i.label}: ${statisticNumber.format(count(i.count))}`).join(", ");
  const legends=items.map(i=>{
    const value=statisticNumber.format(count(i.count)),percent=total?(100*count(i.count)/total).toFixed(1):"0";
    const detail=`${i.label}: ${value} · ${percent}%`;
    return `<button type="button" class="stat-legend-row" data-stat-detail="${escapeStatisticsText(detail)}"><span class="stat-dot" style="background:${statisticColor(i.key)}"></span><span>${escapeStatisticsText(i.label)}</span><strong>${value}</strong></button>`;
  }).join("");
  return `<div class="stat-donut-layout"><svg class="stat-donut" viewBox="0 0 120 120" role="img" aria-label="${escapeStatisticsText(`${label}. ${summary}`)}">
    <circle cx="60" cy="60" r="42" fill="none" stroke="var(--surface-muted)" stroke-width="9" />${arcs}
    <text x="60" y="58" text-anchor="middle" class="stat-donut-value">${escapeStatisticsText(center??statisticNumber.format(total))}</text>
    <text x="60" y="74" text-anchor="middle" class="stat-donut-caption">${escapeStatisticsText(caption)}</text></svg><div class="stat-legend">${legends}</div></div>`;
}

export function barChart(rows,series,{label="Ответы",maxPoints=28}={}) {
  const grouped=groupStatisticsDays(rows,maxPoints,series.map(s=>s.key));
  const totals=grouped.map(r=>series.reduce((s,c)=>s+count(r[c.key]),0)),maximum=Math.max(1,...totals);
  const bars=grouped.map((row,index)=>{
    const total=totals[index];
    const title=`${row.start===row.end?row.start:`${row.start} — ${row.end}`}: ${series.map(s=>`${s.label} ${statisticNumber.format(count(row[s.key]))}`).join(", ")}`;
    const segments=series.map(s=>`<span style="height:${total?100*count(row[s.key])/total:0}%;background:${statisticColor(s.color||s.key)}"></span>`).join("");
    return `<button type="button" class="stat-bar" data-stat-detail="${escapeStatisticsText(title)}" aria-label="${escapeStatisticsText(title)}">
      <span class="stat-bar-total">${total?statisticNumber.format(total):""}</span><span class="stat-bar-stack" style="height:${total/maximum*130}px">${segments}</span>
      <span class="stat-bar-date">${shortStatisticsDate(row.start)}</span></button>`;
  }).join("");
  const legend=series.map(s=>`<span><i class="stat-dot" style="background:${statisticColor(s.color||s.key)}"></i>${escapeStatisticsText(s.label)}</span>`).join("");
  return `<div class="stat-series-legend">${legend}</div><div class="stat-chart-scroll"><div class="stat-bars" role="group" aria-label="${escapeStatisticsText(label)}">${bars}</div></div>`;
}

export function groupStatisticsDays(rows,maxPoints,keys) {
  const size=Math.max(1,Math.ceil(rows.length/Math.max(1,maxPoints))),groups=[];
  for(let i=0;i<rows.length;i+=size){
    const chunk=rows.slice(i,i+size),group={start:chunk[0].date,end:chunk.at(-1).date};
    for(const key of keys)group[key]=chunk.reduce((s,r)=>s+count(r[key]),0);
    groups.push(group);
  }
  return groups;
}

export function retentionLine(rows,{maxPoints=16}={}) {
  const grouped=groupStatisticsDays(rows,maxPoints,["passed","total"]);
  const points=grouped.map((r,i)=>({ ...r,x:28+i*644/Math.max(1,grouped.length-1),
    percent:r.total?100*r.passed/r.total:null }));
  const segments=[];let current=[];
  for(const p of points){if(p.percent===null){if(current.length)segments.push(current);current=[];}else current.push(p);}
  if(current.length)segments.push(current);
  const paths=segments.map(s=>`<polyline points="${s.map(p=>`${p.x},${130-p.percent}`).join(" ")}" fill="none" stroke="var(--stat-violet)" stroke-width="3" />`).join("");
  const dots=points.filter(p=>p.percent!==null).map(p=>{
    const detail=`${p.start===p.end?p.start:`${p.start} — ${p.end}`}: ${p.percent.toFixed(1)}% · ${p.passed} из ${p.total}`;
    return `<g role="button" tabindex="0" data-stat-detail="${escapeStatisticsText(detail)}" aria-label="${escapeStatisticsText(detail)}"><circle cx="${p.x}" cy="${130-p.percent}" r="14" fill="transparent"/><circle cx="${p.x}" cy="${130-p.percent}" r="4" fill="var(--stat-violet)"/></g>`;
  }).join("");
  return `<svg class="stat-line" viewBox="0 0 700 160" role="group" aria-label="Удержание: процент и число проверок по датам">
    <path d="M28 30H672M28 80H672M28 130H672" stroke="var(--line)" fill="none" stroke-dasharray="3 5" />
    <text x="0" y="34">100</text><text x="5" y="84">50</text><text x="10" y="134">0</text>${paths}${dots}</svg>`;
}
