import {createBatchView} from './note-batches.js';
import {createNoteQueueView} from './note-queue.js';
import {createAppSettingsView} from './app-settings.js';
import {isProduct,productRequest,downloadProductMedia,sessionVersion} from './product/session.js';
import {createProductBridge} from './product/bridge.js';
const productBridge=createProductBridge({request:productRequest,download:downloadProductMedia,version:sessionVersion,onUncertain:()=>lockProductForms(true),onSettled:()=>lockProductForms(false)});
function lockProductForms(locked){if(!isProduct())return;for(const input of document.querySelectorAll('main input,main select,main textarea'))input.inert=locked;for(const button of document.querySelectorAll('.app-header button'))if(button.textContent!=='Выйти')button.disabled=locked;}
function renderCardDocument(card,back=false){return isProduct()?(back?card.backDocument:card.frontDocument):cardDocument(back?card.backTemplate:card.frontTemplate,card.css,displayFields(card));}
const formId = value => isProduct() ? String(value) : Number(value);
import { cardDocument } from "./template-renderer.js";
import { createTypingInput } from "./typing-input.js";
import { createStatisticsView } from "./statistics-view.js";

const CARD_TYPE_LABELS = ["Cloze", "Recognition", "Reverse", "Ввод"];
const CARD_STATE_LABELS = ["Новая", "Изучение", "Повтор", "Переучивание"];
const VISIBLE_RATINGS = [
  { rating: 1, label: "Забыл" },
  { rating: 3, label: "Знаю" },
  { rating: 4, label: "Помню" },
];

const state = {
  screenRevision:0,
  romajiEnabled: readRomajiPreference(),
  decks: [],
  deckId: null,
  card: null,
  reviewedAt: null,
  ratings: null,
  answerShown: false,
  busy: false,
  typingSession: null,
  settingsDeckId: null,
  browser: {
    cards: [],
    card: null,
    deck: null,
    selectedCardId: null,
    side: "front",
    searchTimer: null,
    nextCursor:null, revision:0, detailRevision:0,
  },
};

const elements = {
  decksView: document.querySelector("#decksView"),
  appSettingsView: document.querySelector("#appSettingsView"),
  appSettingsButton: document.querySelector("#appSettingsButton"),
  studyView: document.querySelector("#studyView"),
  addNoteView: document.querySelector("#addNoteView"),
  deckSettingsView: document.querySelector("#deckSettingsView"),
  browserView: document.querySelector("#browserView"),
  statisticsView: document.querySelector("#statisticsView"),
  globalStatisticsButton: document.querySelector("#globalStatisticsButton"),
  deckList: document.querySelector("#deckList"),
  showCreateDeckButton: document.querySelector("#showCreateDeckButton"),
  createDeckForm: document.querySelector("#createDeckForm"),
  cancelCreateDeckButton: document.querySelector("#cancelCreateDeckButton"),
  deckName: document.querySelector("#deckName"),
  deckParent: document.querySelector("#deckParent"),
  createDeckError: document.querySelector("#createDeckError"),
  homeButton: document.querySelector("#homeButton"),
  globalAddNoteButton: document.querySelector("#globalAddNoteButton"),
  globalBrowseButton: document.querySelector("#globalBrowseButton"),
  backToDecksButton: document.querySelector("#backToDecksButton"),
  emptyBackButton: document.querySelector("#emptyBackButton"),
  studyDeckName: document.querySelector("#studyDeckName"),
  remainingCount: document.querySelector("#remainingCount"),
  studyEmpty: document.querySelector("#studyEmpty"),
  reviewPanel: document.querySelector("#reviewPanel"),
  templateName: document.querySelector("#templateName"),
  studyRomajiControl: document.querySelector("#studyRomajiControl"),
  studyRomajiToggle: document.querySelector("#studyRomajiToggle"),
  browserRomajiControl: document.querySelector("#browserRomajiControl"),
  browserRomajiToggle: document.querySelector("#browserRomajiToggle"),
  cardFrame: document.querySelector("#cardFrame"),
  showAnswerButton: document.querySelector("#showAnswerButton"),
  ratingButtons: document.querySelector("#ratingButtons"),
  typingControls: document.querySelector("#typingControls"),
  manualNoteBackButton: document.querySelector("#manualNoteBackButton"),
  manualNoteForm: document.querySelector("#manualNoteForm"),
  manualNoteDeck: document.querySelector("#manualNoteDeck"),
  manualNoteError: document.querySelector("#manualNoteError"),
  cancelManualNoteButton: document.querySelector("#cancelManualNoteButton"),
  deckSettingsBackButton: document.querySelector("#deckSettingsBackButton"),
  deckSettingsName: document.querySelector("#deckSettingsName"),
  deckSettingsForm: document.querySelector("#deckSettingsForm"),
  dailyNewLimit: document.querySelector("#dailyNewLimit"),
  deckSettingsError: document.querySelector("#deckSettingsError"),
  cancelDeckSettingsButton: document.querySelector("#cancelDeckSettingsButton"),
  browserBackButton: document.querySelector("#browserBackButton"),
  browserCount: document.querySelector("#browserCount"),
  browserSearch: document.querySelector("#browserSearch"),
  browserDeckFilter: document.querySelector("#browserDeckFilter"),
  browserCardList: document.querySelector("#browserCardList"),
  browserEmpty: document.querySelector("#browserEmpty"),
  browserDetail: document.querySelector("#browserDetail"),
  browserCardType: document.querySelector("#browserCardType"),
  browserWord: document.querySelector("#browserWord"),
  browserCardMeta: document.querySelector("#browserCardMeta"),
  editNoteButton: document.querySelector("#editNoteButton"),
  browserPreviewPanel: document.querySelector("#browserPreviewPanel"),
  previewFrontButton: document.querySelector("#previewFrontButton"),
  previewBackButton: document.querySelector("#previewBackButton"),
  browserCardFrame: document.querySelector("#browserCardFrame"),
  noteEditForm: document.querySelector("#noteEditForm"),
  editNoteHint: document.querySelector("#editNoteHint"),
  noteEditDeck: document.querySelector("#noteEditDeck"),
  noteEditError: document.querySelector("#noteEditError"),
  cancelNoteEditButton: document.querySelector("#cancelNoteEditButton"),
  deleteNoteButton: document.querySelector("#deleteNoteButton"),
  toast: document.querySelector("#toast"),
};

document.body.classList.toggle(
  "android-shell",
  navigator.userAgent.includes("MemoryLoopAndroid/"),
);

const typingInput=createTypingInput(elements.typingControls,{onAnswer:value=>beginTypingAnswer(value),onGiveUp:()=>beginTypingAnswer('',true),onContinue:continueTypingStudy});

elements.showCreateDeckButton.addEventListener("click", showCreateDeck);
elements.cancelCreateDeckButton.addEventListener("click", hideCreateDeck);
elements.createDeckForm.addEventListener("submit", submitDeck);
elements.homeButton.addEventListener("click", showDecks);
elements.globalAddNoteButton.addEventListener("click", () => openManualNote(null));
elements.globalBrowseButton.addEventListener("click", () => openBrowser(null));
const statisticsView = createStatisticsView({ root: elements.statisticsView, request: api,
  getDecks: () => state.decks, onBack: showDecks });
const batchAddRoot=document.querySelector('#batchAddRoot');
const batchView=createBatchView({root:batchAddRoot,request:api,getDecks:()=>state.decks,onReady:()=>{void loadDecks();},onManual:()=>{batchAddRoot.hidden=true;elements.manualNoteForm.hidden=false;document.querySelector('#returnToBatch').hidden=false;elements.manualNoteForm.elements.word.focus();}});
if(document.body.dataset.productClient!=='true')batchView.start();
document.querySelector('#returnToBatch').onclick=()=>{elements.manualNoteForm.hidden=true;document.querySelector('#returnToBatch').hidden=true;batchView.open(Number(elements.manualNoteDeck.value)||null);};
let inactiveRequest=0;
const inactiveList=document.createElement('div');inactiveList.className='inactive-note-list';elements.browserCardList.before(inactiveList);
async function loadInactive(parameters){
  if(document.body.dataset.productClient==='true'){inactiveList.hidden=true;return;}
  const revision=++inactiveRequest;
  try{const payload=await api('/api/inactive-notes'+(parameters.size?'?'+parameters:''));
    if(revision!==inactiveRequest)return;
    if(payload.notes.length)elements.browserCount.textContent+=` · ${payload.notes.length} неактивных`;
    inactiveList.replaceChildren(...payload.notes.map(note=>{const row=document.createElement('div');row.className='inactive-note-row';const title=document.createElement('strong');title.textContent=note.word+' — НЕАКТИВНА';const reason=document.createElement('p');reason.textContent=note.reason;const repair=document.createElement('button');repair.type='button';repair.textContent='Добавить новый кадр';repair.onclick=()=>{openManualNote(note.deckId);batchView.open(note.deckId,{word:note.word,mode:'upload',repairDraftId:note.id});};row.append(title,reason,repair);return row;}));
  }catch{inactiveList.textContent='Не удалось загрузить неактивные записи.';}
}
const noteQueuePanel=document.querySelector('#noteQueuePanel');
const noteQueueView=createNoteQueueView({root:noteQueuePanel,request:api,onReady:()=>{void loadDecks();},
  onPending:pending=>{if(document.body.dataset.productClient==='true')return;for(const input of elements.manualNoteForm.elements)input.disabled=pending;},
  onAccepted:job=>{elements.manualNoteForm.reset();populateManualDeckSelect(job.deckId);void loadDecks();showToast(`«${job.word}»: принято в очередь. Можно добавить следующее слово.`);}});
noteQueuePanel.hidden=document.body.dataset.productClient==='true';
if(!noteQueuePanel.hidden)noteQueueView.start();
const appSettingsView=createAppSettingsView({root:elements.appSettingsView,request:api,onBack:showDecks,onSaved:()=>{void showDecks();showToast('Настройки сохранены.');}});
elements.appSettingsButton.hidden=document.body.dataset.productClient==='true';
elements.appSettingsButton.addEventListener('click',()=>{showOnly(elements.appSettingsView);void appSettingsView.open();});
elements.globalStatisticsButton.addEventListener("click", () => {
  showOnly(elements.statisticsView);
  statisticsView.open();
});
elements.backToDecksButton.addEventListener("click", showDecks);
elements.emptyBackButton.addEventListener("click", showDecks);
elements.showAnswerButton.addEventListener("click", revealAnswer);
elements.manualNoteBackButton.addEventListener("click", showDecks);
elements.cancelManualNoteButton.addEventListener("click", showDecks);
elements.manualNoteForm.addEventListener("submit", submitManualNote);
elements.deckSettingsBackButton.addEventListener("click", showDecks);
elements.cancelDeckSettingsButton.addEventListener("click", showDecks);
elements.deckSettingsForm.addEventListener("submit", submitDeckSettings);
elements.browserBackButton.addEventListener("click", showDecks);
elements.browserDeckFilter.addEventListener("change", () => loadBrowserCards());
elements.browserSearch.addEventListener("input", scheduleBrowserSearch);
elements.previewFrontButton.addEventListener("click", () => showBrowserSide("front"));
elements.previewBackButton.addEventListener("click", () => showBrowserSide("back"));
elements.editNoteButton.addEventListener("click", startNoteEdit);
elements.cancelNoteEditButton.addEventListener("click", cancelNoteEdit);
elements.deleteNoteButton.addEventListener("click", deleteEditedNote);
elements.noteEditForm.addEventListener("submit", saveNoteEdit);
document.addEventListener("keydown", handleKeyboard);
for(const toggle of [elements.studyRomajiToggle,elements.browserRomajiToggle]) {
  toggle.checked=state.romajiEnabled;
  toggle.addEventListener("change",()=>setRomajiPreference(toggle.checked));
}

const moreButton=document.createElement('button');moreButton.className='button button-secondary';moreButton.textContent='Загрузить ещё';moreButton.hidden=true;elements.browserCardList.after(moreButton);moreButton.addEventListener('click',async()=>{moreButton.disabled=true;try{await loadBrowserCards(null,true);}finally{moreButton.disabled=false;}});
if(isProduct()){
 for(const frame of [elements.cardFrame,elements.browserCardFrame])frame.setAttribute('sandbox','allow-same-origin');
 window.addEventListener('memory-loop:account-clear',()=>{
  productBridge.clear();lockProductForms(false);statisticsView.close(true);clearTimeout(state.browser.searchTimer);state.browser.revision++;state.browser.detailRevision++;state.decks=[];state.card=null;state.deckId=null;state.browser.cards=[];state.browser.card=null;state.browser.deck=null;state.browser.selectedCardId=null;state.ratings=null;
  for(const frame of [elements.cardFrame,elements.browserCardFrame])frame.srcdoc='';
  for(const id of ['deckList','browserCardList','browserWord','browserCardMeta','studyDeckName','remainingCount','toast'])elements[id].replaceChildren();
  for(const form of document.querySelectorAll('main form'))form.reset();for(const select of document.querySelectorAll('main select'))select.replaceChildren();moreButton.hidden=true;elements.browserDetail.hidden=true;state.busy=false;
 });
 window.addEventListener('memory-loop:account-ready',()=>void showDecks());
}
await loadDecks();

async function loadDecks() {
  try {
    const payload = await api("/api/decks");
    state.decks = payload.decks;
    renderDecks();
  } catch (error) {
    elements.deckList.innerHTML = `<div class="empty-decks">${escapeHtml(error.message)}</div>`;
  }
}

function renderDecks() {
  if (!state.decks.length) {
    elements.deckList.innerHTML = '<div class="empty-decks">Создайте первую колоду.</div>';
    return;
  }
  elements.deckList.replaceChildren(
    ...state.decks.map((deck) => {
      const row = document.createElement("div");
      row.className = "deck-row";
      row.classList.toggle("deck-group-row", deck.has_children);
      row.style.setProperty("--deck-indent", `${Math.min(deck.depth, 6) * 18}px`);

      const studyButton = document.createElement("button");
      studyButton.className = "deck-study-button";
      studyButton.type = "button";
      studyButton.innerHTML = `
        <span class="deck-title">
          <span class="deck-name-line">
            <span class="deck-node-icon">${deck.has_children ? "▾" : "•"}</span>
            <strong>${escapeHtml(deck.display_name)}</strong>
          </span>
          <small>${deck.total_cards} ${isProduct()?"к занятию":"карточек"}</small>
          <small class="deck-limit-summary">${isProduct()?"Дневной лимит: "+deck.aggregate_daily_new_limit:deck.introduced_today+"/"+deck.aggregate_daily_new_limit+" новых карточек сегодня"}${deck.has_children ? " по ветке" : ""}</small>
        </span>
        <span class="deck-count new">${deck.new_count}</span>
        <span class="deck-count learning">${deck.learning_count}</span>
        <span class="deck-count review">${deck.review_count}</span>
      `;
      studyButton.addEventListener("click", () => startStudy(deck.id));

      const browseButton = document.createElement("button");
      browseButton.className = "deck-browse-button";
      browseButton.type = "button";
      browseButton.textContent = "Карточки";
      browseButton.addEventListener("click", () => openBrowser(deck.id));

      const actions = document.createElement("div");
      actions.className = "deck-actions";
      actions.append(browseButton);
      if (deck.can_set_limit) {
        const limitButton = document.createElement("button");
        limitButton.className = "deck-limit-button";
        limitButton.type = "button";
        limitButton.textContent = "Лимит";
        limitButton.addEventListener("click", () => openDeckSettings(deck.id));
        actions.append(limitButton);
      }

      row.append(studyButton, actions);
      return row;
    }),
  );
}

function showCreateDeck() {
  populateDeckParentSelect();
  elements.createDeckForm.hidden = false;
  elements.showCreateDeckButton.hidden = true;
  elements.deckName.focus();
}

function hideCreateDeck() {
  elements.createDeckForm.reset();
  elements.createDeckError.textContent = "";
  elements.createDeckForm.hidden = true;
  elements.showCreateDeckButton.hidden = false;
}

async function submitDeck(event) {
  event.preventDefault();
  elements.createDeckError.textContent = "";
  try {
    await api("/api/decks", {
      method: "POST",
      body: JSON.stringify({
        name: elements.deckName.value,
        parentId: elements.deckParent.value ? formId(elements.deckParent.value) : null,
      }),
    });
    hideCreateDeck();
    await loadDecks();
  } catch (error) {
    elements.createDeckError.textContent = error.message;
  }
}

function populateDeckParentSelect() {
  const rootOption = document.createElement("option");
  rootOption.value = "";
  rootOption.textContent = "В корне";
  const deckOptions = state.decks.map((deck) => deckOption(deck));
  elements.deckParent.replaceChildren(rootOption, ...deckOptions);
}

function openManualNote(deckId) {
  showOnly(elements.addNoteView);
  elements.manualNoteForm.reset();
  elements.manualNoteError.textContent = "";
  populateManualDeckSelect(deckId);
  if(document.body.dataset.productClient!=='true'){elements.manualNoteForm.hidden=true;document.querySelector('#returnToBatch').hidden=true;batchView.open(deckId);return;}
  elements.manualNoteForm.elements.namedItem("word").focus();
}

function populateManualDeckSelect(deckId) {
  const options = state.decks.map((deck) => deckOption(deck));
  elements.manualNoteDeck.replaceChildren(...options);
  const preferredId = deckId ?? state.decks[0]?.id;
  elements.manualNoteDeck.value = preferredId ? String(preferredId) : "";
}

async function submitManualNote(event) {
  event.preventDefault();
  elements.manualNoteError.textContent = "";
  const submitButton = elements.manualNoteForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  try {
    const values = Object.fromEntries(new FormData(elements.manualNoteForm));
    const deckId = formId(values.deckId);
    delete values.deckId;
    if (isProduct()) {
      const result = await api("/api/notes", {
        method: "POST",
        body: JSON.stringify({ deckId, fields: values }),
      });
      const createdWord = values.word.trim();
      elements.manualNoteForm.reset();
      populateManualDeckSelect(deckId);
      await loadDecks();
      showToast(result.warning
        ? `«${createdWord}»: карточки созданы. ${result.warning}`
        : `«${createdWord}»: созданы карточки со словарными данными.`);
    } else {
      await noteQueueView.submit({deckId,fields:values});
    }
    elements.manualNoteForm.elements.namedItem("word").focus();
  } catch (error) {
    elements.manualNoteError.textContent = error.message;
  } finally {
    submitButton.disabled = !isProduct() && Boolean(elements.manualNoteForm.elements.namedItem('word').disabled);
  }
}

function openDeckSettings(deckId) {
  const deck = state.decks.find((item) => item.id === deckId);
  if (!deck) return;
  state.settingsDeckId = deckId;
  elements.deckSettingsName.textContent = deck.display_name;
  elements.dailyNewLimit.value = String(deck.daily_new_limit);
  elements.deckSettingsError.textContent = "";
  showOnly(elements.deckSettingsView);
  elements.dailyNewLimit.focus();
  elements.dailyNewLimit.select();
}

async function submitDeckSettings(event) {
  event.preventDefault();
  if (!state.settingsDeckId) return;
  elements.deckSettingsError.textContent = "";
  const submitButton = elements.deckSettingsForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  try {
    await api(`/api/decks/${state.settingsDeckId}`, {
      method: "PUT",
      body: JSON.stringify({ dailyNewLimit: Number(elements.dailyNewLimit.value) }),
    });
    const updatedDeckId = state.settingsDeckId;
    state.settingsDeckId = null;
    showOnly(elements.decksView);
    await loadDecks();
    const updated = state.decks.find((item) => item.id === updatedDeckId);
    showToast(`${updated?.name || "Колода"}: ${updated?.daily_new_limit ?? 0} новых карточек за календарный день.`);
  } catch (error) {
    elements.deckSettingsError.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
}

async function showDecks() {
  state.deckId = null;
  state.card = null;
  state.browser.card = null;
  state.browser.selectedCardId = null;
  state.settingsDeckId = null;
  showOnly(elements.decksView);
  await loadDecks();
}

async function startStudy(deckId) {
  state.card=null;state.answerShown=false;elements.reviewPanel.hidden=true;
  state.deckId = deckId;
  showOnly(elements.studyView);
  await loadNextCard();
}

async function loadNextCard() {
  const revision=state.screenRevision,deckId=state.deckId;if(!deckId)return;
  setBusy(true);
  try {
    const payload = await api(`/api/study/next?deckId=${deckId}&typing=1`);
    if(revision!==state.screenRevision||deckId!==state.deckId)return;
    state.card = payload.card;
    state.typingSession=null;elements.typingControls.hidden=true;
    elements.studyRomajiControl.hidden=isProduct() || payload.card?.noteType!=="japanese_kiku";
    state.reviewedAt = payload.reviewedAt;
    state.ratings = payload.ratings;
    state.answerShown = false;
    const deck = state.decks.find((item) => item.id === state.deckId);
    elements.studyDeckName.textContent = deck?.display_name || payload.deck.name;
    elements.remainingCount.textContent = deck
      ? isProduct()?`Дневной лимит: ${deck.aggregate_daily_new_limit}`:`${deck.introduced_today}/${deck.aggregate_daily_new_limit} новых карточек сегодня`
      : "";
    if (!payload.card) {
      typingInput.reset();
      elements.reviewPanel.hidden = true;
      elements.studyEmpty.hidden = false;
      return;
    }
    elements.studyEmpty.hidden = true;
    elements.reviewPanel.hidden = false;
    elements.reviewPanel.classList.remove("answer-shown");
    elements.templateName.textContent = payload.card.templateName;
    elements.showAnswerButton.hidden = false;
    elements.ratingButtons.hidden = true;
    elements.cardFrame.srcdoc = renderCardDocument(payload.card);
    setupTypingStudy();
    renderRatingButtons();
  } catch (error) {
    if(revision===state.screenRevision)showToast(error.message);
  } finally {
    if(revision===state.screenRevision)setBusy(false);
  }
}

function isTypingStudy(){return state.card?.templateOrd===3&&Boolean(state.card.typing);}

function setupTypingStudy(){
  const active=isTypingStudy();elements.typingControls.hidden=!active;
  elements.reviewPanel.classList.toggle('typing-mode',active);state.typingSession=null;
  if(active){
    state.typingSession={cardId:state.card.id,version:state.card.typing.version,pending:null,result:null};
    elements.showAnswerButton.hidden=true;elements.ratingButtons.hidden=true;typingInput.start(state.card.typing);
  }else typingInput.reset();
}

function beginTypingAnswer(answer='',giveUp=false){
  const session=state.typingSession;if(!session||state.busy||session.result||session.pending)return;
  session.pending={answer,giveUp,version:session.version,requestId:crypto.randomUUID()};
  void sendTypingAnswer(session);
}

async function sendTypingAnswer(session){
  if(state.typingSession!==session||!session.pending)return;
  setBusy(true);
  try{
    const result=await api(`/api/cards/${session.cardId}/type-answer`,{method:'POST',body:JSON.stringify(session.pending)});
    if(state.typingSession!==session)return;
    session.pending=null;
    if(!result.recorded){setBusy(false);typingInput.wrong(result.message);return;}
    session.result=result;typingInput.saved(result);
    if(result.rating===1){
      state.answerShown=true;elements.cardFrame.srcdoc=cardDocument(state.card.backTemplate,state.card.css,displayFields(state.card));
      elements.reviewPanel.classList.add('answer-shown');
    }else{
      // Keep the confirmed green cells visible before opening the next card.
      await new Promise(resolve=>setTimeout(resolve,650));
      if(state.typingSession!==session)return;
      setBusy(false);await continueTypingStudy();
    }
  }catch(error){
    if(state.typingSession===session){
      setBusy(false);
      typingInput.failure(error.status===409?error.message:'Не удалось подтвердить сохранение. Повтори запрос.',()=>{
        if(error.status===409){state.typingSession=null;void loadNextCard();}
        else void sendTypingAnswer(session);
      });
    }
  }finally{if(state.typingSession===session)setBusy(false);}
}

async function continueTypingStudy(){
  const session=state.typingSession;if(!session?.result||state.busy)return;
  setBusy(true);
  try{await loadDecks();if(state.typingSession===session)await loadNextCard();}
  catch(error){if(state.typingSession===session)showToast(error.message);}
  finally{if(state.typingSession===session)setBusy(false);}
}

function revealAnswer() {
  if(isTypingStudy())return;
  if (!state.card || state.answerShown || state.busy) return;
  state.answerShown = true;
  elements.cardFrame.srcdoc = renderCardDocument(state.card,true);
  elements.showAnswerButton.hidden = true;
  elements.ratingButtons.hidden = false;
  elements.reviewPanel.classList.add("answer-shown");
}

function renderRatingButtons() {
  elements.ratingButtons.replaceChildren(
    ...VISIBLE_RATINGS.map(({ rating, label }) => {
      const preview = state.ratings[rating];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rating-button";
      button.dataset.rating = String(rating);
      button.innerHTML = `<strong>${label}</strong><span>${escapeHtml(preview.interval)}</span>`;
      button.addEventListener("click", () => submitRating(rating));
      return button;
    }),
  );
}

async function submitRating(rating) {
  if(isTypingStudy())return;
  if (!state.card || !state.answerShown || state.busy) return;
  const revision=state.screenRevision;
  setBusy(true);
  try {
    await api(`/api/cards/${state.card.id}/review`, {
      method: "POST",
      body: JSON.stringify({ rating, reviewedAt: state.reviewedAt }),
    });
    await loadDecks();
    if(revision===state.screenRevision)await loadNextCard();
  } catch (error) {
    if(revision===state.screenRevision)showToast(error.message);
  } finally {
    if(revision===state.screenRevision)setBusy(false);
  }
}

async function openBrowser(deckId) {
  showOnly(elements.browserView);
  elements.browserSearch.value = "";
  populateDeckFilter(deckId);
  state.browser.card = null;
  state.browser.selectedCardId = null;
  renderBrowserDetail();
  await loadBrowserCards();
}

function populateDeckFilter(deckId) {
  const allDecks = document.createElement("option");
  allDecks.value = "";
  allDecks.textContent = "Все колоды";
  const deckOptions = state.decks.map((deck) => {
    return deckOption(deck);
  });
  elements.browserDeckFilter.replaceChildren(allDecks, ...deckOptions);
  elements.browserDeckFilter.value = deckId === null ? "" : String(deckId);
}

function scheduleBrowserSearch() {
  clearTimeout(state.browser.searchTimer);
  state.browser.searchTimer = setTimeout(() => loadBrowserCards(), 250);
}

async function loadBrowserCards(preferredCardId = null, append = false) {
  const revision=++state.browser.revision;state.browser.detailRevision++;
  const parameters = new URLSearchParams();
  if (elements.browserDeckFilter.value) {
    parameters.set("deckId", elements.browserDeckFilter.value);
  }
  if(append&&state.browser.nextCursor)parameters.set("cursor",state.browser.nextCursor);
  const query = elements.browserSearch.value.trim();
  if (query) parameters.set("q", query);

  try {
    const suffix = parameters.size ? `?${parameters}` : "";
    const payload = await api(`/api/cards${suffix}`);
    if(revision!==state.browser.revision)return;
    state.browser.cards = append?[...state.browser.cards,...payload.cards]:payload.cards;
    state.browser.nextCursor=payload.nextCursor||null;moreButton.hidden=!isProduct()||!state.browser.nextCursor;
    elements.browserCount.textContent = `${state.browser.cards.length} карточек`;
    renderBrowserList();
    void loadInactive(parameters);

    const selectedId = preferredCardId ?? state.browser.selectedCardId;
    const selectedExists = state.browser.cards.some((card) => card.id === selectedId);
    const nextId = selectedExists ? selectedId : state.browser.cards[0]?.id;
    if (nextId) {
      await selectBrowserCard(nextId);
    } else {
      state.browser.card = null;
      state.browser.deck = null;
      state.browser.selectedCardId = null;
      renderBrowserDetail();
    }
  } catch (error) {
    if(revision!==state.browser.revision)return;
    state.browser.cards = [];
    elements.browserCount.textContent = "";
    elements.browserCardList.innerHTML = `<div class="browser-list-empty">${escapeHtml(error.message)}</div>`;
    showToast(error.message);
  }
}

function renderBrowserList() {
  if (!state.browser.cards.length) {
    elements.browserCardList.innerHTML = '<div class="browser-list-empty">Карточки не найдены.</div>';
    return;
  }

  elements.browserCardList.replaceChildren(
    ...state.browser.cards.map((card) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "browser-card-item";
      if (card.id === state.browser.selectedCardId) button.classList.add("active");

      const description = document.createElement("span");
      const word = document.createElement("strong");
      word.textContent = plainText(card.word) || "Без названия";
      const meta = document.createElement("small");
      const stateLabel = CARD_STATE_LABELS[card.state] || "Карточка";
      meta.textContent = `${card.deck_name} · ${stateLabel}`;
      description.append(word, meta);

      const type = document.createElement("em");
      type.textContent = CARD_TYPE_LABELS[card.template_ord] || card.template_name;
      button.append(description, type);
      button.addEventListener("click", () => selectBrowserCard(card.id));
      return button;
    }),
  );
}

async function selectBrowserCard(cardId) {
  const revision=++state.browser.detailRevision;
  try {
    const payload = await api(`/api/cards/${cardId}`);
    if(revision!==state.browser.detailRevision)return;
    state.browser.card = payload.card;
    state.browser.deck = payload.deck;
    state.browser.selectedCardId = payload.card.id;
    state.browser.side = "front";
    renderBrowserList();
    renderBrowserDetail(payload.deck);
  } catch (error) {
    showToast(error.message);
  }
}

function renderBrowserDetail(deck = state.browser.deck) {
  const card = state.browser.card;
  elements.browserEmpty.hidden = Boolean(card);
  elements.browserDetail.hidden = !card;
  if (!card) return;

  cancelNoteEdit();
  elements.browserRomajiControl.hidden=isProduct() || card.noteType!=="japanese_kiku";
  elements.browserCardType.textContent = CARD_TYPE_LABELS[card.templateOrd] || card.templateName;
  elements.browserWord.textContent = plainText(card.fields.Word) || "Без названия";
  const deckName = deck?.name || state.decks.find((item) => item.id === deck?.id)?.name || "Колода";
  const status = CARD_STATE_LABELS[card.scheduling.state] || "Карточка";
  const due = formatDate(card.scheduling.due);
  elements.browserCardMeta.textContent = `${deckName} · ${status} · срок ${due}`;
  showBrowserSide("front");
}

function showBrowserSide(side) {
  const card = state.browser.card;
  if (!card) return;
  state.browser.side = side;
  elements.previewFrontButton.classList.toggle("active", side === "front");
  elements.previewBackButton.classList.toggle("active", side === "back");
  const template = side === "front" ? card.frontTemplate : card.backTemplate;
  elements.browserCardFrame.srcdoc = renderCardDocument(card,side!=="front");
}

function displayFields(card) {
  return {...card.fields,ShowRomaji:state.romajiEnabled?"1":"",TypingPreview:!elements.browserView.hidden?"1":""};
}

function readRomajiPreference() {
  try{return localStorage.getItem("memory-loop-romaji")!=="off";}catch{return true;}
}

function setRomajiPreference(enabled) {
  state.romajiEnabled=enabled;
  try{localStorage.setItem("memory-loop-romaji",enabled?"on":"off");}catch{/* Настройка работает и без доступного хранилища. */}
  elements.studyRomajiToggle.checked=enabled;
  elements.browserRomajiToggle.checked=enabled;
  // Перерисовываем ту же сторону той же карточки. Новый запрос очереди здесь
  // недопустим: переключение подсказки не должно выбирать другое слово.
  if(state.card?.noteType==="japanese_kiku") {
    elements.cardFrame.srcdoc=renderCardDocument(state.card,state.answerShown);
  }
  if(state.browser.card?.noteType==="japanese_kiku")showBrowserSide(state.browser.side);
}

function startNoteEdit() {
  const card = state.browser.card;
  if (!card) return;
  const japanese = card.noteType === "japanese_kiku";
  const kana = card.noteType === "japanese_kana";
  elements.editNoteHint.textContent = kana
    ? "Это одна карточка каны. Чтение хранится в поле транскрипции, пояснение — в русском значении. Правки и перенос не сбрасывают FSRS."
    : japanese
    ? "Это основные поля одной японской Kiku-карточки. Смена колоды и правка текста не сбрасывают FSRS; furigana при ручной смене слова или предложения нужно проверить."
    : "Эти поля принадлежат одной заметке. Сохранение и смена колоды обновят все связанные карточки, не сбрасывая FSRS.";
  const fieldValues = {
    word: card.fields.Word,
    transcription: card.fields.Transcription,
    meaning_en: card.fields.MeaningEN,
    meaning_ru: card.fields.MeaningRU,
    sentence: card.fields.Sentence,
    extra: card.fields.RawExtra ?? card.fields.Extra,
    synonyms: card.fields.Synonyms,
    source: card.fields.RawSource ?? card.fields.Source,
  };
  for (const [name, value] of Object.entries(fieldValues)) {
    elements.noteEditForm.elements.namedItem(name).value = value ?? "";
  }
  elements.noteEditDeck.replaceChildren(...state.decks.map((deck) => deckOption(deck)));
  elements.noteEditDeck.value = String(card.deckId);
  elements.noteEditError.textContent = "";
  elements.browserPreviewPanel.hidden = true;
  elements.noteEditForm.hidden = false;
  elements.editNoteButton.hidden = true;
  elements.noteEditForm.elements.namedItem("word").focus();
}

function cancelNoteEdit() {
  elements.noteEditForm.reset();
  elements.noteEditError.textContent = "";
  elements.noteEditForm.hidden = true;
  elements.browserPreviewPanel.hidden = false;
  elements.editNoteButton.hidden = false;
}

async function saveNoteEdit(event) {
  event.preventDefault();
  const revision=state.screenRevision;
  const card = state.browser.card;
  if (!card) return;
  elements.noteEditError.textContent = "";
  const submitButton = elements.noteEditForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  try {
    const values = Object.fromEntries(new FormData(elements.noteEditForm));
    const deckId = formId(values.deckId);
    delete values.deckId;
    await api(`/api/notes/${card.noteId}`, {
      method: "PUT",
      body: JSON.stringify({ deckId, fields: values }),
    });
    if(revision!==state.screenRevision)return;
    cancelNoteEdit();
    await loadDecks();
    await loadBrowserCards(card.id);
    showToast(["japanese_kiku", "japanese_kana"].includes(card.noteType)
      ? "Японская карточка обновлена; FSRS сохранён."
      : "Заметка и связанные карточки обновлены; FSRS сохранён.");
  } catch (error) {
    elements.noteEditError.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
}

async function deleteEditedNote() {
  const card = state.browser.card;
  if (!card) return;
  const word = plainText(card.fields.Word) || "эту заметку";
  const cardCountText = isProduct()?"Связанные карточки будут удалены; общая статистика прошлых ответов сохранится.":["japanese_kiku", "japanese_kana"].includes(card.noteType)
    ? "Будет удалена японская карточка и её история повторений."
    : "Будут удалены все связанные карточки и их история повторений.";
  const confirmed = globalThis.confirm(
    `Удалить «${word}»? ${cardCountText} ${isProduct()?"Неиспользуемые медиа позднее удалит очистка.":"Изображение останется в резервных медиа."}`,
  );
  if (!confirmed) return;

  elements.noteEditError.textContent = "";
  elements.deleteNoteButton.disabled = true;
  try {
    const result = await api(`/api/notes/${card.noteId}`, {
      method: "DELETE",
      body: JSON.stringify({ confirm: true }),
    });
    state.browser.card = null;
    state.browser.deck = null;
    state.browser.selectedCardId = null;
    cancelNoteEdit();
    await loadDecks();
    await loadBrowserCards();
    showToast(`«${word}» удалено: ${result.cardsDeleted} связанные карточки.`);
  } catch (error) {
    elements.noteEditError.textContent = error.message;
  } finally {
    elements.deleteNoteButton.disabled = false;
  }
}

function handleKeyboard(event) {
  if(isTypingStudy())return;
  if (elements.studyView.hidden || state.busy) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "") || event.target?.isContentEditable) return;
  if (event.code === "Space" && !state.answerShown) {
    event.preventDefault();
    revealAnswer();
    return;
  }
  if (state.answerShown && ["1", "3", "4"].includes(event.key)) {
    event.preventDefault();
    submitRating(Number(event.key));
  }
}

function showOnly(view) {
  if(view!==elements.studyView){state.typingSession=null;typingInput.reset();}
  state.screenRevision++;
  for(const frame of [elements.cardFrame,elements.browserCardFrame])try{frame.contentDocument?.querySelectorAll("audio").forEach(a=>a.pause());}catch{}
  if(isProduct()&&view!==elements.studyView){elements.cardFrame.srcdoc="";setBusy(false);}
  if(isProduct()&&view!==elements.browserView)elements.browserCardFrame.srcdoc="";
  const studyActive = view === elements.studyView;
  document.body.classList.toggle("study-active", studyActive);
  const batchDock=document.querySelector('.batch-dock');if(batchDock){batchDock.hidden=studyActive||batchDock.dataset.hasBatches!=='true';document.body.classList.toggle('has-batch-dock',!batchDock.hidden);}
  if (studyActive) globalThis.scrollTo(0, 0);
  elements.decksView.hidden = view !== elements.decksView;
  noteQueuePanel.hidden=document.body.dataset.productClient==='true'||(view!==elements.decksView&&view!==elements.addNoteView);
  elements.appSettingsView.hidden = view !== elements.appSettingsView;
  if (view !== elements.appSettingsView) appSettingsView.close();
  elements.studyView.hidden = view !== elements.studyView;
  elements.addNoteView.hidden = view !== elements.addNoteView;
  elements.deckSettingsView.hidden = view !== elements.deckSettingsView;
  elements.browserView.hidden = view !== elements.browserView;
  elements.statisticsView.hidden = view !== elements.statisticsView;
  if (view !== elements.statisticsView) statisticsView.close();
}

function setBusy(busy) {
  state.busy = busy;
  typingInput.setBusy(busy);
  elements.globalStatisticsButton.disabled = busy;
  elements.showAnswerButton.disabled = busy;
  elements.ratingButtons.querySelectorAll("button").forEach((button) => {
    button.disabled = busy;
  });
}

async function api(path, options = {}) {
  if(isProduct())return productBridge.request(path,options);
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || `Ошибка ${response.status}`),{status:response.status});
  return payload;
}

function plainText(value) {
  const container = document.createElement("div");
  container.innerHTML = String(value ?? "");
  return container.textContent.trim();
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "неизвестен";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  clearTimeout(showToast.timeout);
  showToast.timeout = setTimeout(() => elements.toast.classList.remove("visible"), 3500);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function deckOption(deck) {
  const option = document.createElement("option");
  option.value = String(deck.id);
  option.textContent = `${"— ".repeat(deck.depth)}${deck.display_name}`;
  return option;
}
