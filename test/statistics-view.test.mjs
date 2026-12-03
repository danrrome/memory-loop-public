import test from "node:test";
import assert from "node:assert/strict";
import { renderActivityCalendar,renderStatistics } from "../public/statistics-view.js";

test("calendar keeps zero days as real buttons and shows accessible detail",()=>{
  const html=renderActivityCalendar([{date:"2026-10-02",answers:0,introduced:0},{date:"2026-10-03",answers:7,introduced:2}]);
  assert.match(html,/2026-10-02: 0 ответов/);assert.match(html,/2026-10-03: 7 ответов, 2 новых карточек/);
  assert.equal((html.match(/class="stat-calendar-cell/g)||[]).length,2);
  assert.match(html,/stat-level-0/);assert.match(html,/stat-level-4/);
});

test("rendered activity separates answers, cards and notes",()=>{
  const stats={today:{answers:5,cards:3,notes:2,introduced:1},summary:{answers:5,cards:3,notes:2,activeDays:1},
    daily:[{date:"2026-10-02",answers:5,learning:1,review:3,relearning:1,introduced:1}],
    collection:{notes:2,startedNotes:1,composition:[{key:"new",label:"Новые",count:4}]},
    recall:{total:0,passed:0,failed:0,percent:null,young:{total:0,percent:null},mature:{total:0,percent:null},unknown:{total:0},daily:[]},
    forecast:{days:Array.from({length:30},(_,i)=>({date:new Date(Date.UTC(2026,9,2+i)).toISOString().slice(0,10),cards:i===0?3:i===1?7:0})),overdue:0,today:3,scheduled:10,beyond:0},
    ratings:[{rating:1,label:"Забыл",count:1,percent:20}],added:[{date:"2026-10-02",notes:2}]};
  const html=renderStatistics(stats);assert.match(html,/Ответов/);assert.match(html,/Новых карточек/);
  assert.match(html,/5 ответов · 3 карточек · 2 заметок/);
  assert.match(html,/Календарь активности/);assert.match(html,/Переобучение/);
  assert.match(html,/Коллекция сейчас/);assert.match(html,/Удержание/);
  assert.match(html,/нет проверок/);assert.match(html,/Ближайшие повторения/);
  assert.doesNotMatch(html,/Stability|Difficulty|Retrievability|Время занятий|Результаты по часам|История карточки/);
  assert.match(html,/aria-label="2026-10-02: Назначено 3"/);
  assert.match(html,/aria-label="2026-10-03: Назначено 7"/);
});
