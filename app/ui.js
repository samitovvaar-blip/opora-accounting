"use strict";

const screen = document.querySelector("#screen");
const dialog = document.querySelector("#review");
const taskDialog = document.querySelector("#task-composer");
const category = document.querySelector("#category");
const storageKey = "opora-accounting:bank:v1";
const taskStorageKey = "opora-accounting:tasks:v1";
const activityStorageKey = "opora-accounting:activity:v1";
const chatStorageKey = "opora-accounting:agent-chats:v1";
const amounts = new Intl.NumberFormat("ru-RU", {style: "currency", currency: "RUB"});
const dates = new Intl.DateTimeFormat("ru-RU", {timeZone: "UTC"});
let operations = [];
let filter = "all";
let query = "";
let selectedRows = new Set();
let selected = null;
let feedback = "";
let connectionFeedback = "";
let signedInUser = null;
let authError = "";
let authMessage = "";
let authEmail = "";
let authSending = false;
let connectionState = {saved: false, status: "not_checked"};
let sbisState = {status: "not_checked", keysSaved: false};
let diadocState = {status: "not_checked", keysSaved: false};

async function refreshOpenAIStatus() {
  try {
    const response=await fetch("/api/openai/status", {cache:"no-store"});
    const state=await response.json();
    if (!response.ok) throw new Error(state.error || "Не удалось получить статус.");
    const form=document.querySelector("#openai-form");
    if (form && state.agentId) form.elements.agentId.value=state.agentId;
    const fresh=state.checkedAt && Date.now()-new Date(state.checkedAt).getTime()<2*3600000;
    const label=!state.keySaved?"Не подключён":state.status==="error"?"Ошибка подключения":state.status==="connected"&&fresh?"Зам подключён":"Требует проверки";
    const card=document.querySelector("#openai-status-card");
    if (card) {
      card.className=`sbis-status-card ${label==="Зам подключён"?"connected":label==="Ошибка подключения"?"error":"pending"}`;
      card.querySelector("#openai-status-label").textContent=label;
      card.querySelector("#openai-status-time").textContent=state.agentName ? `${state.agentName} · ${state.model}` : "Агент пока не проверен";
      card.querySelector("#openai-status-detail").textContent=state.error || (state.checkedAt?`Последняя проверка: ${new Date(state.checkedAt).toLocaleString("ru-RU")}`:"API-ключ ещё не сохранён.");
      card.querySelector("#openai-check-status").disabled=!state.keySaved;
    }
    const row=document.querySelector('.integration-service[href="#connections-openai"] .integration-service-status');
    if (row) row.textContent=label;
  } catch(error) { const detail=document.querySelector("#openai-status-detail"); if(detail) detail.textContent=error.message; }
}

async function refreshTelegramStatus() {
  if (!["localhost","127.0.0.1"].includes(location.hostname)) return;
  try {
    const response=await fetch("/api/telegram/status",{cache:"no-store"});
    const state=await response.json();
    if (!response.ok) throw new Error(state.error || "Не удалось получить статус.");
    const status=document.querySelector("#telegram-status");
    if (status) status.textContent=state.error || (state.paired?`Подключено к @${state.username}. Сейчас отвечает ${state.mode}.`:state.connected?`Бот @${state.username} подключён. Привяжите личный чат.`:"Бот пока не подключён.");
    const pair=document.querySelector("#telegram-pair");
    if (pair) pair.innerHTML=state.connected&&!state.paired&&state.username&&state.pairCode
      ? `<a class="button" href="https://t.me/${encodeURIComponent(state.username)}?start=${encodeURIComponent(state.pairCode)}" target="_blank" rel="noopener noreferrer">Открыть бота и привязать чат</a><p>Нажмите Start в Telegram. После этого статус обновится здесь.</p>`:"";
  } catch(error) { const status=document.querySelector("#telegram-status"); if(status) status.textContent=error.message; }
}

async function refreshMailStatus() {
  const form=document.querySelector("#mail-form");
  if (!form) return;
  const projectId=form.elements.projectId.value;
  try {
    const response=await fetch(`/api/mail/status?projectId=${encodeURIComponent(projectId)}`, {cache:"no-store"});
    const state=await response.json();
    if (!response.ok) throw new Error(state.error || "Не удалось получить статус.");
    if (form.elements.projectId.value !== projectId) return;
    form.elements.provider.value=state.provider || "yandex";
    form.elements.address.value=state.address || "";
    const fresh=state.checkedAt && Date.now()-new Date(state.checkedAt).getTime()<2*3600000;
    const label=!state.passwordSaved?"Не подключена":state.status==="error"?"Ошибка подключения":state.status==="connected"&&fresh?"Подключена":"Требует проверки";
    const card=document.querySelector("#mail-status-card");
    card.className=`sbis-status-card ${label==="Подключена"?"connected":label==="Ошибка подключения"?"error":"pending"}`;
    card.querySelector("#mail-status-label").textContent=label;
    card.querySelector("#mail-status-time").textContent=state.address || "Ящик проекта не указан";
    card.querySelector("#mail-status-detail").textContent=state.error || (state.checkedAt?`Последняя проверка: ${new Date(state.checkedAt).toLocaleString("ru-RU")}`:"Проверка ещё не проводилась.");
    card.querySelector("#mail-check-status").disabled=!state.passwordSaved;
  } catch(error) { document.querySelector("#mail-status-detail").textContent=error.message; }
}

async function refreshDiadocStatus() {
  try {
    const response = await fetch("/api/diadoc/status", {cache:"no-store"});
    if (!response.ok) throw new Error();
    diadocState = await response.json();
  } catch { diadocState = {status:"error", keysSaved:false, error:"Локальный сервис недоступен."}; }
  const fresh = diadocState.checkedAt && Date.now() - new Date(diadocState.checkedAt).getTime() < 2 * 3600000;
  const label = !diadocState.keysSaved ? "Не подключён" : diadocState.status === "error" ? "Ошибка подключения" : diadocState.status === "connected" && fresh ? "Подключён" : "Требует проверки";
  const card = document.querySelector("#diadoc-status-card");
  if (card) {
    card.className = `sbis-status-card ${label === "Подключён" ? "connected" : label === "Ошибка подключения" ? "error" : "pending"}`;
    card.querySelector("#diadoc-status-label").textContent = label;
    card.querySelector("#diadoc-status-time").textContent = diadocState.checkedAt ? `Последняя проверка: ${new Date(diadocState.checkedAt).toLocaleString("ru-RU")}` : "Ещё не проверялось";
    card.querySelector("#diadoc-status-detail").textContent = diadocState.error || (label === "Подключён" ? "Авторизация и доступ к организациям работают." : "Для подключения нужны ключи API Диадока.");
    card.querySelector("#diadoc-check-status").disabled = !diadocState.keysSaved;
  }
  const row = document.querySelector('.integration-service[href="#connections-diadoc"] .integration-service-status');
  if (row) row.textContent = label;
  const list = document.querySelector("#diadoc-organizations");
  if (list) list.textContent = (diadocState.organizations || []).map(x => x.name).join(" · ") || "Организации пока не получены.";
}

function showSbisStatus() {
  const checked = sbisState.checkedAt ? new Date(sbisState.checkedAt).toLocaleString("ru-RU") : "ещё не проверялось";
  const fresh = sbisState.checkedAt && Date.now() - new Date(sbisState.checkedAt).getTime() < 2 * 3600000;
  const label = !sbisState.keysSaved ? "Не подключён" : sbisState.status === "error" ? "Ошибка подключения" : sbisState.status === "connected" && fresh ? "Подключён" : "Требует проверки";
  const tone = label === "Подключён" ? "connected" : label === "Ошибка подключения" ? "error" : "pending";
  const card = document.querySelector("#sbis-status-card");
  if (card) {
    card.className = `sbis-status-card ${tone}`;
    card.querySelector("#sbis-status-label").textContent = label;
    card.querySelector("#sbis-status-time").textContent = `Последняя проверка: ${checked}`;
    card.querySelector("#sbis-status-detail").textContent = sbisState.error || (label === "Подключён" ? "Авторизация и чтение документов работают." : "Нажмите «Проверить статус» для новой проверки.");
    card.querySelector("#sbis-check-status").disabled = !sbisState.keysSaved;
  }
  const row = document.querySelector('.integration-service[href="#connections-sbis"] .integration-service-status');
  if (row) row.textContent = label;
}

async function refreshSbisStatus() {
  try {
    const response = await fetch("/api/sbis/status", {cache:"no-store"});
    if (!response.ok) throw new Error();
    sbisState = await response.json();
  } catch { sbisState = {status:"error", keysSaved:false, error:"Локальный сервис недоступен."}; }
  showSbisStatus();
}
let tasks = [];
let taskRecipient = "";
let voiceRecorder = null;
let voiceChunks = [];
let voiceUrl = "";
let agentActivity = {Нейла: "idle"};
let selectedPeriod = "";
let activities = [];
let agentChats = {};
let cashAuditRunning = false;
let clientPreviewProjectId = null;
let expandedClientProjectId = null;
const clientProjectsKey = "opora-accounting:client-projects:v1";
const demoClientProject = {id:"demo-project", name:"Тестовый проект «Вектор»", email:"client-demo@example.ru", agents:["Кэш","Нейла"], integrations:["Google Диск"]};

// Оригинальные кляксы из дизайн-превью ИИ-бухгалтерии.
// Это не новая иллюстрация: контуры и палитра перенесены без изменений.
const avatarShapes = {
  Зам: {key: "zam", color: "#16304F", tint: "#DCE3F0", path: "M74.3 50.3 C74.3 58.7 63.4 72.6 57.3 76.7 C51.2 80.9 42.8 78.7 37.7 75.2 C32.5 71.6 26.2 63.7 26.3 55.3 C26.4 46.9 33.4 29.3 38.5 24.5 C43.7 19.7 51.2 22.2 57.1 26.5 C63.1 30.8 74.3 42.0 74.3 50.3Z", eyes: [[40,45],[54,45]]},
  Кэш: {key: "kesh", color: "#12A37A", tint: "#D7F2E8", path: "M83.4 56.5 C83.6 62.5 68.8 66.0 61.9 68.6 C55.0 71.3 48.2 74.0 42.2 72.5 C36.2 71.0 29.5 64.2 26.1 59.5 C22.7 54.8 19.7 49.4 21.9 44.5 C24.1 39.5 33.0 31.8 39.5 29.9 C46.0 28.0 53.6 28.6 60.9 33.0 C68.3 37.4 83.3 50.6 83.4 56.5Z", eyes: [[40,46.5],[54,46.5]]},
  Док: {key: "dok", color: "#F0533E", tint: "#FDE0DB", path: "M75.8 46.8 C76.6 54.6 71.4 68.4 66.0 73.3 C60.6 78.2 49.3 80.9 43.2 76.1 C37.0 71.3 29.5 52.9 28.9 44.5 C28.4 36.2 34.5 29.0 39.9 26.0 C45.2 23.0 55.2 22.9 61.2 26.4 C67.2 29.8 75.0 38.9 75.8 46.8Z", eyes: [[39.5,45],[53.5,45]]},
  ЗУП: {key: "zuper", color: "#F28B36", tint: "#FFF0DE", path: "M72.7 52.6 C73.9 58.9 72.5 63.8 67.2 67.9 C61.9 71.9 47.2 78.6 40.6 76.8 C34.0 74.9 29.4 62.5 27.5 56.7 C25.6 50.9 26.9 47.1 29.1 42.1 C31.3 37.1 35.3 28.8 40.5 26.7 C45.7 24.6 54.8 25.3 60.2 29.6 C65.6 33.9 71.5 46.2 72.7 52.6Z", eyes: [[41.5,44],[55.5,44]]},
  Тэкс: {key: "nalog", color: "#627EAE", tint: "#E5EBF6", path: "M78.9 51.3 C78.1 58.1 66.7 68.4 60.3 72.7 C53.9 77.0 45.4 79.4 40.2 77.1 C35.0 74.9 31.6 64.3 29.1 59.0 C26.7 53.8 22.6 51.0 25.6 45.8 C28.7 40.5 41.0 29.7 47.6 27.4 C54.2 25.2 60.0 28.0 65.2 32.0 C70.4 36.0 79.7 44.5 78.9 51.3Z", eyes: [[40.5,43.5],[54.5,43.5]]},
  Нейла: {key: "neila", color: "#2494D1", tint: "#DDF3FF", path: "M80.7 52.7 C80.9 59.8 73.6 71.9 66.6 76.1 C59.6 80.4 45.3 79.8 38.9 78.2 C32.6 76.6 30.6 73.6 28.5 66.4 C26.5 59.2 23.2 40.8 26.7 34.7 C30.2 28.7 43.0 30.3 49.4 30.1 C55.9 29.9 60.2 29.7 65.4 33.4 C70.6 37.2 80.5 45.5 80.7 52.7Z", eyes: [[42,44],[56,44]]},
};

function agentAvatar(name, extraClass = "") {
  const avatar = avatarShapes[name] || avatarShapes.Зам;
  const eyes = avatar.eyes.map(([x, y]) => `<rect x="${x}" y="${y}" width="6.2" height="6.8" rx="1.8"/>`).join("");
  return `<span class="agent-avatar ${avatar.key} ${extraClass}" aria-label="${escapeHtml(name)}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="50" fill="${avatar.tint}"/><path class="agent-avatar-body" d="${avatar.path}" fill="${avatar.color}"/><g class="agent-avatar-eyes" fill="#fff">${eyes}</g></svg></span>`;
}

const employees = [
  {name: "Кэш", role: "Деньги · навык Зама", status: "Почти готово", note: "Разносит банк и кассу по статьям по правилам каждого бизнеса и находит расхождения между деньгами и учётом.", href: "#neila", avatar: "К", point: "51 · банк · 50 · касса"},
  {name: "Нейла", role: "Финансист · субагент Зама", status: "Почти готово", note: "Финансист команды. Из данных бухгалтерии строит ДДС, ОПиУ и платёжный календарь, считает показатели и даёт рекомендации собственнику простыми словами.", href: "#finance", avatar: "Н", point: "ДДС · ОПиУ · платёжный календарь"},
  {name: "Док", role: "Документы · навык Зама", status: "Почти готово", note: "Распознаёт и готовит к проведению первичку, ведёт взаиморасчёты с поставщиками и покупателями и делает акты сверки.", href: "#marta", avatar: "Д", point: "Первичка · 60 · 62 · сверки"},
  {name: "ЗУП", role: "Зарплата · навык Зама", status: "Сбор регламентов", note: "Начисляет зарплату, считает НДФЛ и взносы, ведёт табель, отпуска и кадровые документы. Выплату отправляет человек.", href: "#lev", avatar: "З", point: "70 · 71 · кадры"},
  {name: "Тэкс", role: "Налоги · навык Зама", status: "Сбор регламентов", note: "Считает налоги, готовит декларации и отчётность, следит за сроками сдачи. Платёж в бюджет всегда отправляет человек.", href: "#rita", avatar: "Т", point: "68 · декларации · сроки"},
];

const agentProfiles = {
  Нейла: {title: "Управленческий учёт", subtitle: "Финансист команды: ДДС, ОПиУ и платёжный календарь простыми словами", accounts: "ДДС · ОПиУ · платёжный календарь", sources: "Данные бухгалтерии и подтверждённые источники компании", checks: ["Компания и период выбраны", "Охват исходных данных показан", "Показатели связаны с документами и регистрами", "Правила управленческого распределения указаны", "Исключения и недостающие данные вынесены отдельно"], workflow: ["Определяет доступный источник и показывает полноту данных", "Формирует ДДС, ОПиУ и платёжный календарь за выбранный период", "Считает показатели и сравнивает изменения по периодам", "Объясняет выводы простыми словами со ссылками на данные", "Передаёт собственнику рекомендации и главному бухгалтеру — вопросы по неполным данным"], queue: "Отклонения и показатели, требующие пояснения", tools: ["Подготовить управленческий отчёт", "Сравнить периоды"], handoff: "Передаёт Заму финансовую сводку, динамику показателей и риски неполных данных."},
  Док: {title: "Первичные документы и расчёты", subtitle: "Первичка из ЭДО, почты и сканов; счета 60 и 62", accounts: "60 · 62", sources: "1С · СБИС · Контур · Астрал · почта · сканы", checks: ["Документ распознан: реквизиты, строки, сумма и НДС", "Контрагент, договор и основание сопоставлены с 1С", "Нет дубля и необъяснённого расхождения", "Поступление или реализация создано и проведено по правилам", "Монитор сверки 60/62 проверен в конце месяца"], workflow: ["Собирает входящие и исходящие документы из ЭДО, почты и загрузок", "Распознаёт PDF, сканы и фотографии; извлекает реквизиты, строки, сумму и НДС", "Сопоставляет контрагента, договор, заказ и документ-основание в 1С", "Для поставщика готовит поступление; для клиента — реализацию", "Проводит однозначные совпадения по правилам компании; спорное оставляет бухгалтеру", "В конце месяца проверяет монитор сверки по 60 и 62, статусы и задолженности"], queue: "Документы и сверки, требующие решения", tools: ["Открыть входящие документы", "Проверить монитор сверки"], handoff: "Передаёт Кэшу подтверждённые документы и сведения о расчётах с контрагентами."},
  ЗУП: {title: "Зарплата, кадры и подотчёт", subtitle: "Участок зависит от базы: БП или ЗУП", accounts: "70 · 71", sources: "1С:БП · 1С:ЗУП · кадровые документы · чеки", checks: ["Сотрудник и его условия определены по 1С", "Зарплата рассчитана по данным кадрового учёта", "Ведомость и платёжный документ подготовлены", "Подотчётные расходы подтверждены первичными документами", "Авансовый отчёт создан по командировке и чекам", "Сальдо и расчёты по 70/71 проверены"], workflow: ["Определяет рабочую базу: Бухгалтерия предприятия или ЗУП", "В БП контролирует 70 и 71; в ЗУП ведёт кадровые данные и зарплатные начисления", "По переводу командировочных на 71 собирает чеки, документы по проживанию и другие подтверждения", "Сопоставляет расходы с сотрудником, назначением аванса и первичными документами", "Готовит авансовый отчёт и контролирует закрытие подотчёта по 71", "Берёт ставку и условия начисления из данных сотрудника в 1С и кадровых документов", "Рассчитывает зарплату, готовит ведомость и платёжный документ в 1С", "Спорные расходы, неполные подтверждения и расхождения передаёт бухгалтеру"], queue: "Начисления, кадровые и подотчётные исключения", tools: ["Проверить расчёты 70/71", "Подготовить авансовый отчёт"], handoff: "Передаёт Тэксу суммы начислений и налоговые данные для проверки."},
  Тэкс: {title: "Налоги и отчётность", subtitle: "Обязанности по режиму, декларации и сроки", accounts: "Налоговый профиль", sources: "1С или подтверждённые внешние регистры · ФНС", checks: ["Режим, объект и период подтверждены", "Обязанности определены по профилю и фактическим операциям", "Форма соответствует налоговому периоду", "Расчёт связан с источниками компании", "Проект согласован бухгалтером до отправки"], workflow: ["Определяет ИП/ООО, налоговый режим, объект, регион, НДС, сотрудников и операции", "Сверяет обязательства и сроки с актуальными официальными источниками ФНС", "Берёт суммы из 1С либо из подключённых книг и подтверждённых документов", "Формирует проект по версии формы, действующей для этого периода", "Показывает расчёт, источники, пропуски и контрольные соотношения", "Передаёт проект бухгалтеру; без согласования не подписывает и не отправляет", "После отдельной отправки проверяет квитанцию и статус приёма"], queue: "Налоги, сроки и проекты отчётности на согласование", tools: ["Определить налоговые обязанности", "Подготовить проект отчёта"], handoff: "Передаёт Заму календарь обязанностей, статус подготовки и вопросы по неполным данным."},
};

try {
  const stored = JSON.parse(localStorage.getItem(storageKey) || "[]");
  if (Array.isArray(stored)) operations = stored;
} catch {
  feedback = "Не удалось прочитать сохранённые операции.";
}
try { agentChats = JSON.parse(localStorage.getItem(chatStorageKey) || "{}"); } catch {}

function saveAgentChats() { localStorage.setItem(chatStorageKey, JSON.stringify(agentChats)); }

async function sendAiChat(chat, message) {
  const name = chat === "Команда" ? "Зам" : chat;
  let allowedAgents=[];
  try {
    const clientMode=localStorage.getItem("opora-accounting:workspace-mode:v1")==="client" || window.oporaRole!=="admin";
    if (clientMode) {
      const selected=localStorage.getItem("opora-accounting:selected-client:v1");
      allowedAgents=readClientProjects().find(project=>project.id===selected)?.agents || [];
    } else {
      allowedAgents=JSON.parse(localStorage.getItem("opora-accounting:project-agents:v1")||"{}").agents || ["Кэш","Док"];
    }
  } catch { allowedAgents=[]; }
  const previous = (agentChats[chat] || []).slice(-8).filter(item => item.from === "user" || item.from === "agent" && item.author !== "Система")
    .map(item => ({role:item.from === "user" ? "user" : "assistant", content:item.text}));
  agentChats[chat] = [...(agentChats[chat] || []), {from:"user", text:message}];
  saveAgentChats(); render();
  const taskId=crypto.randomUUID();
  saveTasks([{id:taskId,recipient:name,text:message,status:"working",createdAt:new Date().toISOString()}, ...tasks]);
  let answer, failed=false, usedSkills=[];
  try {
    if (name==="Нейла" && !allowedAgents.includes("Нейла")) throw new Error("Нейла не включена в проект.");
    if (!["localhost","127.0.0.1"].includes(location.hostname)) throw new Error("Рабочий ИИ-чат доступен в локальной версии ОПОРЫ.");
    const response=await fetch("/api/openai/chat", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({agent:name,message,history:previous,allowedAgents})});
    const result=await response.json();
    if (!response.ok) throw new Error(result.error || "Не удалось получить ответ агента.");
    usedSkills=result.skills || [];
    answer=(result.skills?.length ? `Навыки Зама: ${result.skills.join(", ")}\n\n` : "")+result.answer;
    agentChats[chat].push({from:"agent",author:name,text:answer});
    logActivity(`${name} ${name==="Зам"?"ответил":"ответила"} на поручение${usedSkills.length?` с навыками: ${usedSkills.join(", ")}`:""}. Данные 1С, ЭДО и почты не читались.`);
  } catch(error) { failed=true; answer=`Поручение не выполнено. ${error.message}`; }
  if (failed) agentChats[chat].push({from:"agent",author:"Система",text:answer});
  saveAgentChats();
  saveTasks(tasks.map(task => task.id===taskId ? {...task,status:failed?"error":"partial",result:answer,skills:usedSkills} : task));
  render();
}
try {
  const storedActivity = JSON.parse(localStorage.getItem(activityStorageKey) || "[]");
  if (Array.isArray(storedActivity)) activities = storedActivity;
} catch {}
try {
  const storedTasks = JSON.parse(localStorage.getItem(taskStorageKey) || "[]");
  if (Array.isArray(storedTasks)) tasks = storedTasks;
} catch {
  // Задачи не влияют на доступность рабочего места.
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function save(next) {
  localStorage.setItem(storageKey, JSON.stringify(next));
  operations = next;
}

function saveTasks(next) {
  localStorage.setItem(taskStorageKey, JSON.stringify(next));
  tasks = next;
}

function logActivity(text, level = "info", href = "") {
  activities = [{id: crypto.randomUUID(), text, level, href, at: new Date().toISOString()}, ...activities].slice(0, 200);
  localStorage.setItem(activityStorageKey, JSON.stringify(activities));
}

function periodMatches(row) {
  return !selectedPeriod || String(row.date || "").startsWith(selectedPeriod);
}

function periodControl() {
  return `<div class="period-control"><label>Период <input type="month" id="period" value="${selectedPeriod}"></label>${selectedPeriod ? '<button class="secondary" id="clear-period">Все периоды</button>' : '<span>Все периоды</span>'}</div>`;
}

function taskButton(name) {
  const count = tasks.filter(task => task.recipient === name && task.status === "new").length;
  return `<button class="task-fab" data-task-for="${escapeHtml(name)}" title="Дать задачу ${escapeHtml(name)}" aria-label="Дать задачу ${escapeHtml(name)}">＋${count ? `<span>${count}</span>` : ""}</button>`;
}

function employeeStatus(employee) {
  const openTasks = tasks.filter(task => task.recipient === employee.name && task.status === "new").length;
  if (["Док", "Кэш"].includes(employee.name)) return {label: "Почти готов", tone: "ready", note: employee.note};
  if (employee.name === "ЗУП" || employee.name === "Тэкс") return {label: "Сбор регламентов", tone: "building", note: employee.note};
  if (employee.name === "Нейла") return {label: "Почти готов", tone: "ready", note: employee.note};
  if (employee.name !== "Кэш") {
    if (openTasks) return {label: `Новая задача · ${openTasks}`, tone: "attention", note: "Ожидает запуска функционального модуля."};
    return {label: "В разработке", tone: "building", note: "Функциональный модуль ещё не включён."};
  }
  if (cashAuditRunning || agentActivity.Нейла === "working") return {label: "Работает в 1С", tone: "working", note: "Читает и сверяет документы; проведение и корректировки выполняются только по согласованной заявке."};
  if (connectionState.status === "error") return {label: "Ошибка подключения", tone: "error", note: "Нужно проверить подключение к 1С."};
  const report = [...(agentChats.Кэш || [])].reverse().find(message => message.report)?.report;
  const review = report ? report.warnings.length + report.issues.length : 0;
  if (review) return {label: `Нужна проверка · ${review}`, tone: "attention", note: `В отчёте за ${report.start} — ${report.end} есть замечания. Сверка с банком ещё не выполнена.`};
  if (openTasks) return {label: `Новая задача · ${openTasks}`, tone: "attention", note: "Готова взять задачу в работу."};
  return {label: connectionState.status === "connected" ? "Готов к проверке · 1С подключена" : "Ожидает подключения", tone: "ready", note: report ? "Результат чтения 1С готов. Для полной сверки нужна банковская выписка." : "Кэш ожидает запуск проверки счёта 51."};
}

function statusPill(employee) {
  const status = employeeStatus(employee);
  return `<span class="employee-status ${status.tone}">${status.label}</span>`;
}

function identity(row) {
  return JSON.stringify([row.date, row.direction, row.kopecks, row.counterparty, row.purpose, row.reference]);
}

function amount(row) {
  return (row.direction === "in" ? "+" : "−") + amounts.format(row.kopecks / 100);
}

function formatDate(date) {
  return dates.format(new Date(date));
}

function restoreLegacyTaskResults() {
  let changed = false;
  const latest = operations.filter(row => (row.account || "51") === "51").map(row => row.date).sort().at(-1);
  const repaired = tasks.map(task => {
    if (task.status !== "done" || task.result) return task;
    changed = true;
    const isCoverageQuestion = /до какого|загружен банк/i.test(task.text || "");
    return {...task, status: "completed", result: isCoverageQuestion && latest
      ? `Банк загружен до ${formatDate(latest)}. Это результат по данным, которые уже есть в рабочем месте Нейлы.`
      : "Предыдущий запуск был закрыт без сохранённого результата. Запустите поручение повторно, чтобы Нейла сформировала проверяемый вывод."};
  });
  if (changed) saveTasks(repaired);
}

function stats() {
  return Object.fromEntries(Object.keys(Bank.status).map(status => [status, operations.filter(row => row.status === status).length]));
}

function badge(status) {
  return `<span class="badge ${status}">${Bank.status[status]}</span>`;
}

function renderAuthGate() {
  const gate = document.querySelector("#auth-gate");
  if (!gate) return;
  if (signedInUser) { gate.hidden = true; gate.innerHTML = ""; return; }
  gate.hidden = false;
  const order = ["Зам", "Кэш", "Док", "ЗУП", "Тэкс", "Нейла"];
  if (location.protocol === "file:") {
    gate.innerHTML = '<section class="auth-card">'
      + '<div class="auth-agents" aria-label="ИИ-агенты">' + order.map((name,index)=>agentAvatar(name,"auth-agent auth-agent-"+(index+1))).join("") + '</div>'
      + '<h1>Бухгалтерия AI</h1>'
      + '<p class="auth-message">Вы открыли файл на компьютере. Вход по почте работает по адресу приложения.</p>'
      + '<a class="auth-enter auth-link" href="https://samitovvaar-blip.github.io/opora-accounting/">Открыть приложение</a>'
      + '<a class="auth-local-link" href="http://localhost:8787/">Открыть локальную версию</a>'
      + '</section>';
    return;
  }
  gate.innerHTML = [
    '<section class="auth-card">',
    '<div class="auth-agents" aria-label="ИИ-агенты">' + order.map((name,index)=>agentAvatar(name,"auth-agent auth-agent-"+(index+1))).join("") + '</div>',
    '<h1>Бухгалтерия AI</h1>',
    '<form id="auth-email-form"><label for="auth-email">Электронная почта</label><input id="auth-email" name="email" type="email" autocomplete="email" placeholder="name@example.ru" value="' + escapeHtml(authEmail) + '" required><label for="auth-password">Пароль</label><input id="auth-password" name="password" type="password" autocomplete="current-password" required><button class="auth-enter" id="auth-sign-in" type="submit"' + (authSending ? ' disabled' : '') + '>' + (authSending ? 'Входим…' : 'Войти') + '</button></form><button class="auth-local-link" type="button" id="auth-reset-password">Задать или восстановить пароль</button>',
    authMessage ? '<p class="auth-message" role="status">' + escapeHtml(authMessage) + '</p>' : '',
    authError ? '<p class="auth-error" role="alert">' + escapeHtml(authError) + '</p>' : '',
    '</section>'
  ].join("");
}

function renderAccount() {
  const account = document.querySelector("#account");
  if (!account) return;
  renderAuthGate();
  if (signedInUser) {
    const local=location.hostname==="localhost" || location.hostname==="127.0.0.1";
    account.innerHTML = `<span class="account-name">${escapeHtml(signedInUser.name)}</span><span class="account-email">${escapeHtml(signedInUser.email)}</span>${local?'':'<button class="secondary" id="sign-out">Выйти</button>'}`;
    return;
  }
  account.innerHTML = "";
}

async function refreshConnectionStatus() {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) {
    connectionState = {status:"error", error:"На GitHub Pages рабочий сервис 1С недоступен. Откройте локальное рабочее место для проверки базы."};
    render(); return;
  }
  try {
    const response = await fetch("/api/1c/status", {cache: "no-store"});
    if (!response.ok) return;
    connectionState = await response.json();
    // Статус подключения влияет на действия Нейлы и ссылку в 1С на всех её вкладках.
    render();
  } catch {
    connectionState = {status:"error", error:"Рабочий сервис недоступен"};
    render();
  }
}

function nonBank(page) {
  const counts = stats();
  if (page === "team-chat") return teamChatPage();
  if (page === "team") return `
    <div class="breadcrumb">Рабочее пространство <span aria-hidden="true">/</span> ИИ-сотрудники</div>
    <header class="hero"><div><h1>ИИ-сотрудники</h1><p>Единый формат работы: контрольная точка → очередь → решение → журнал.</p></div></header>
    <section class="employee-grid" aria-label="Сотрудники ОПОРЫ">
      ${employees.map(employee => `<article class="card employee employee-card agent-${avatarShapes[employee.name]?.key || "zam"}">
        <a class="avatar-link" href="${employee.href}" aria-label="Открыть кабинет ${employee.name}">${agentAvatar(employee.name, "avatar employee-avatar")}</a>
        <div class="employee-body"><div class="employee-title"><div><h2>${employee.name}</h2><p>${employee.role}</p></div>${statusPill(employee)}</div>
        <p class="muted">${employeeStatus(employee).note}</p></div>
        <small class="checkpoint">${employee.point}</small><div class="employee-actions">${taskButton(employee.name)}</div>
      </article>`).join("")}
    </section>`;
  const isChat = page.endsWith("-chat");
  const employee = employees.find(item => item.name.toLowerCase() === page.replace("-chat", "") || (item.name === "Нейла" && page.replace("-chat", "") === "finance"));
  if (employee) {
    const profile = agentProfiles[employee.name];
    if (isChat && profile) return agentChatPage(employee, profile);
    if (!profile) return `
    <div class="breadcrumb"><a href="#home">Главная</a><span aria-hidden="true">/</span> ${employee.name}</div>
      <header class="hero"><div class="profile">${agentAvatar(employee.name, "avatar")}<div><h1>${employee.name}</h1><p>ИИ-бухгалтер: ${employee.role}</p></div></div>${statusPill(employee)}</header>
    <section class="card agent-brief"><div class="heading"><h2>Контрольная точка</h2>${taskButton(employee.name)}</div><strong>${employee.point}</strong><p>${employee.note}</p><p class="muted">Интерфейс уже использует тот же цикл, что и у Нейлы: показатели периода, очередь исключений, разбор решения и журнал. Функциональные источники 1С подключим после утверждения правил этого сотрудника.</p></section>`;
    return `<div class="breadcrumb"><a href="#home">Главная</a><span aria-hidden="true">/</span> ${employee.name}</div>
      <header class="hero"><div class="profile">${agentAvatar(employee.name, "avatar")}<div><h1>${employee.name}</h1><p>${profile.subtitle}</p><div class="hero-status">${statusPill(employee)}</div></div></div><div class="hero-actions">${taskButton(employee.name)}</div></header>
      <nav class="subnav"><a href="#${employee.name === "Нейла" ? "finance" : page}" aria-current="page">Кабинет</a><a href="#${employee.name === "Нейла" ? "finance-chat" : `${page}-chat`}">Рабочий чат</a></nav>
      <section class="metrics agent-profile-metrics"><div class="card metric"><span>Контур контроля</span><strong class="metric-value">${escapeHtml(profile.accounts)}</strong></div><div class="card metric"><span>Источники</span><strong class="metric-value">${escapeHtml(profile.sources)}</strong></div><div class="card metric"><span>Статус</span><strong class="metric-value">${employeeStatus(employee).label}</strong></div><div class="card metric"><span>Очередь</span><strong class="metric-value">0</strong></div></section>
      ${employee.name === "Нейла" ? `<section class="control-note"><strong>Нейла пока не запущена</strong><span>Чат и сохранённое поручение не означают, что выполнен расчёт. Запуск будет подтверждён только после чтения выбранного источника и появления отчёта с периодом, охватом данных и ссылками на исходные показатели.</span></section>` : ""}
      <section class="task-columns"><section class="card agent-brief"><div class="heading"><h2>Что проверяет ${employee.name}</h2></div><ul class="agent-checks">${profile.checks.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section><section class="card agent-brief"><h2>Текущая очередь</h2><strong>${escapeHtml(profile.queue)}</strong><p class="muted">Пока не подключена. Здесь появятся исключения после того, как вместе оцифруем правила проверки.</p></section></section>
      ${profile.workflow ? `<section class="card agent-brief"><h2>Порядок работы</h2><ol class="agent-checks">${profile.workflow.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ol>${employee.name === "Док" ? '<p class="muted">Статусы акта сверки: проведена/подтверждена, не проведена, на рассмотрении. По счетам 60 и 62 Док отдельно показывает задолженность и её сторону.</p>' : employee.name === "ЗУП" ? '<p class="muted">Подготовка ведомости и платёжного документа в 1С не означает отправку денег в банк.</p>' : ""}</section>` : ""}
      <section class="card agent-brief"><div class="heading"><h2>Рабочие действия</h2>${taskButton(employee.name)}</div><div class="action-links">${profile.tools.map(label => `<span class="secondary disabled-button">${escapeHtml(label)} · скоро</span>`).join("")}</div><p class="muted">Сначала фиксируем твой регламент и результат, который должен видеть главный бухгалтер; затем подключаем 1С и внешние источники.</p></section>
      <section class="card agent-brief"><h2>Связь с командой</h2><strong>${escapeHtml(profile.handoff)}</strong><p class="muted">Здесь сотрудник будет давать понятный вывод, передавать исключение нужному коллеге и ждать ответ. На главной заместитель главбуха увидит всю цепочку.</p></section>`;
  }
  return `
    <div class="breadcrumb">Рабочее пространство</div>
    <header class="hero">
      <div><h1>Главная</h1><p>Рабочее место заместителя главного бухгалтера</p></div>
    </header>
    <section class="metrics" aria-label="Ситуация по периоду"><a class="card metric metric-link" href="#neila-control"><span>Операций в контроле</span><strong>${operations.length}</strong></a><a class="card metric metric-link" href="#neila-bank"><span>Требуют решения</span><strong>${counts.review + counts.unknown}</strong></a><a class="card metric metric-link" href="#neila-bank"><span>Расхождения с 1С</span><strong>${operations.filter(row => row.syncState === "missing").length}</strong></a><div class="card metric"><span>ИИ-сотрудников</span><strong>${employees.length}</strong></div></section>
    <section class="chief-summary"><div><h2>Сводка заместителя главбуха</h2><p>Сначала разберите исключения по 50 / 51, затем переходите к первичке, взаиморасчётам и отчётности. Общая оборотка станет единым источником контрольных точек для всех сотрудников.</p></div><a class="button" href="#neila-control">Анализ ОСВ</a></section>
    <section class="employee-grid" aria-label="Статусы ИИ-сотрудников">${employees.map(employee => `<article class="card employee employee-card agent-${avatarShapes[employee.name]?.key || "zam"}"><a class="avatar-link" href="${employee.href}" aria-label="Открыть кабинет ${employee.name}">${agentAvatar(employee.name, "avatar employee-avatar")}</a><div class="employee-body"><div class="employee-title"><div><h2>${employee.name}</h2><p>${employee.role}</p></div>${statusPill(employee)}</div><p class="checkpoint">${employee.point}</p><p class="muted">${employeeStatus(employee).note}</p></div><div class="employee-actions">${taskButton(employee.name)}${employee.name === "Нейла" ? "" : '<span class="secondary disabled-button">Подключить сотрудника</span>'}</div></article>`).join("")}</section>`;
}

function teamChatPage() {
  const messages = agentChats.Команда || [{from: "agent", author: "Команда ОПОРЫ", text: "Мы на связи. Напишите задачу или исключение — определим ответственного, зависимого сотрудника и ожидаемый результат."}];
  return `<div class="breadcrumb">Рабочее пространство <span aria-hidden="true">/</span> Командный чат</div><header class="hero"><div><h1>Командный чат</h1><p>Единый канал работы главбуха и ИИ-сотрудников</p></div></header>
    <section class="card chat-panel"><div class="chat-stream">${messages.map(message => `<article class="chat-message ${message.from === "user" ? "from-user" : "from-agent"}"><strong>${escapeHtml(message.author || (message.from === "user" ? "Вы" : "Команда ОПОРЫ"))}</strong><p>${escapeHtml(message.text)}</p></article>`).join("")}</div><form id="agent-chat-form" data-agent="Команда"><textarea name="message" maxlength="2000" placeholder="Например: Лев, почему акт сверки с ООО «Вектор» нельзя подтвердить?" required></textarea><button>Отправить команде</button></form></section>`;
}

function agentChatPage(employee, profile) {
  const welcome = employee.name === "Нейла" ? "Кабинет управленческого учёта готовится. Пока исполнитель не подключён, поэтому я не могу читать данные или обещать расчёт. После запуска здесь появятся выбранная компания, период, источник и фактический результат." : `${employee.name} на связи. ${profile.handoff} Опишите задачу или исключение — я отвечу, что проверю и какой результат верну.`;
  const messages = agentChats[employee.name] || [{from: "agent", text: welcome}];
  const route = employee.name === "Нейла" ? "finance" : employee.name.toLowerCase();
  return `<div class="breadcrumb"><a href="#${route}">${employee.name}</a><span aria-hidden="true">/</span> Рабочий чат</div>
    <header class="hero"><div><h1>${employee.name} · рабочий чат</h1><p>Поручения, выводы и передача задач между сотрудниками</p></div></header>
    <nav class="subnav"><a href="#${route}">Кабинет</a><a href="#${route}-chat" aria-current="page">Рабочий чат</a></nav>
    <section class="card chat-panel"><div class="chat-stream">${messages.map(message => `<article class="chat-message ${message.from === "user" ? "from-user" : "from-agent"}"><strong>${message.from === "user" ? "Вы" : employee.name}</strong><p>${escapeHtml(message.text)}</p></article>`).join("")}</div><form id="agent-chat-form" data-agent="${employee.name}"><textarea name="message" maxlength="2000" placeholder="Например: проверь, почему акт сверки с ООО «Вектор» не подтверждается" required></textarea><button>Отправить ${employee.name}</button></form></section>`;
}

function operationTable(rows) {
  if (!rows.length) return `<div class="empty"><strong>${operations.length ? "В этой очереди пока пусто" : "Выписок пока нет"}</strong><p>${operations.length ? "Все загруженные записи доступны во вкладке «Все операции»." : "Загрузите банковскую выписку или попробуйте демонстрационный файл."}</p></div>`;
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Список банковских операций"><table>
    <thead><tr><th scope="col"><input id="select-visible" type="checkbox" aria-label="Выбрать все показанные операции" ${rows.length && rows.every(({index}) => selectedRows.has(index)) ? "checked" : ""}></th><th scope="col">Дата</th><th scope="col">Контрагент и назначение</th><th scope="col">Сумма</th><th scope="col">Категория</th><th scope="col">Статус</th><th scope="col"><span class="sr-only">Действие</span></th></tr></thead>
    <tbody>${rows.map(({row, index}) => `<tr>
      <td><input class="row-select" type="checkbox" data-select="${index}" aria-label="Выбрать операцию" ${selectedRows.has(index) ? "checked" : ""}></td>
      <td class="nowrap">${formatDate(row.date)}</td>
      <td><strong>${escapeHtml(row.counterparty || "Контрагент не указан")}</strong><small>${escapeHtml(row.purpose || "Назначение не указано")}</small><small>Документ: ${escapeHtml(row.origin || "Загруженная выписка")}</small></td>
      <td class="nowrap amount ${row.direction}">${amount(row)}</td>
      <td>${escapeHtml(row.category || "—")}${row.score === null ? "" : `<small>Уверенность ${row.score}%</small>`}<small>Источник: ${escapeHtml(row.source || "Правило Нейлы")}</small></td>
      <td>${badge(row.status)}${row.syncState === "matched" ? `<small class="sync-found">1С: документ № ${escapeHtml(row.syncDocumentNumber || "найден")}</small>` : row.syncState === "missing" ? '<small class="sync-missing">1С: документ не найден</small>' : '<small>1С: не сверено</small>'}</td>
      <td><button class="secondary" data-review="${index}">${["review", "unknown"].includes(row.status) ? "Разобрать" : "Открыть"}</button></td>
    </tr>`).join("")}</tbody>
  </table></div>`;
}

function money(kopecks) {
  return amounts.format(kopecks / 100);
}

function monthlyRows(account) {
  const months = new Map();
  operations.filter(row => (row.account || "51") === account && periodMatches(row)).forEach(row => {
    const month = row.date.slice(0, 7);
    const summary = months.get(month) || {month, incoming: 0, outgoing: 0, count: 0, review: 0, missing: 0};
    if (row.direction === "in") summary.incoming += row.kopecks;
    else summary.outgoing += row.kopecks;
    summary.count++;
    if (["review", "unknown"].includes(row.status)) summary.review++;
    if (row.syncState === "missing") summary.missing++;
    months.set(month, summary);
  });
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}

function monthLabel(value) {
  const [year, month] = value.split("-");
  return new Intl.DateTimeFormat("ru-RU", {month: "long", year: "numeric", timeZone: "UTC"})
    .format(new Date(`${year}-${month}-01T00:00:00Z`));
}

function analyticsTable(account) {
  const rows = monthlyRows(account);
  if (!rows.length) return `<div class="empty"><strong>За этот счёт пока нет данных</strong><p>Нейла заполнит контроль после импорта выписки или чтения документов 1С.</p></div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Месяц</th><th>Поступления</th><th>Расходы</th><th>Операций</th><th>На проверке</th><th>Расхождения с 1С</th></tr></thead><tbody>${rows.map(row => `<tr><td><strong>${escapeHtml(monthLabel(row.month))}</strong></td><td class="amount in">+${money(row.incoming)}</td><td class="amount">−${money(row.outgoing)}</td><td>${row.count}</td><td>${row.review || "—"}</td><td>${row.missing ? `<span class="sync-missing">${row.missing}</span>` : "—"}</td></tr>`).join("")}</tbody></table></div>`;
}

function neilaTabs(active) {
  const tabs = [["neila-bank", "Операции"], ["neila-cash", "Касса"], ["neila-control", "Контроль 50 / 51"], ["neila-tasks", "Задачи"], ["neila-archive", "Архив поручений"], ["neila-history", "Действия Нейлы"]];
  return `<nav class="subnav" aria-label="Разделы Нейлы">${tabs.map(([href, label]) => `<a href="#${href}" ${active === href ? 'aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;
}

function taskStatus(task) {
  return ["done", "completed", "archived"].includes(task.status) ? "Выполнена" : task.status === "working" ? "В работе" : "Новая";
}

function oneCLink() {
  return connectionState.status === "connected" && connectionState.url ? connectionState.url : "";
}

function approvalCandidates() {
  return operations.map((operation, index) => ({operation, index})).filter(({operation}) =>
    !operation.approval && (["review", "unknown"].includes(operation.status) || operation.syncState === "missing"));
}

function approvalsPage() {
  const candidates = approvalCandidates();
  const canOpen1C = oneCLink();
  return `<div class="breadcrumb">Рабочее пространство <span aria-hidden="true">/</span> Согласования</div>
    <header class="hero compact-hero"><div><h1>Согласования</h1><p>Единая очередь действий Нейлы перед внесением изменений в 1С.</p></div><div class="hero-actions">${canOpen1C ? `<a class="button" target="opora-1c" rel="noopener" href="${escapeHtml(canOpen1C)}">Открыть 1С</a>` : '<a class="button" href="#connections">Подключить 1С</a>'}</div></header>
    <section class="control-note"><strong>Как это работает</strong><span>Нейла готовит действие по каждой операции. Выберите несколько однотипных действий, проверьте их и подтвердите одним нажатием. Проведение в 1С будет доступно после подключения рабочего контура записи.</span></section>
    <section class="card approval-list"><div class="heading"><h2>Ожидают решения</h2><span class="employee-status attention">${candidates.length}</span></div>${candidates.length ? candidates.map(({operation, index}) => `<article class="approval-row"><label><input type="checkbox" class="approval-select" data-approval="${index}"><span><strong>${operation.syncState === "missing" ? "Создать документ в 1С" : "Проверить и скорректировать документ"}</strong><small>${escapeHtml(operation.counterparty || "Контрагент не указан")} · ${formatDate(operation.date)} · ${amount(operation)}</small><small>${escapeHtml(operation.purpose || "Назначение не указано")}</small></span></label><div class="approval-actions"><button class="secondary" data-review="${index}">Проверить</button>${canOpen1C ? `<a class="secondary button" target="opora-1c" rel="noopener" href="${escapeHtml(canOpen1C)}">Открыть 1С</a>` : ""}</div></article>`).join("") : '<div class="empty"><strong>Нет действий на согласование</strong><p>После сверки Нейла добавит сюда только операции, по которым требуется решение.</p></div>'}<div class="approval-footer">${candidates.length ? '<button id="approve-actions" disabled>Согласовать выбранные</button><span id="approval-count">Выберите действия</span>' : ""}</div></section>`;
}

function taskAction(task, routine = "") {
  if (["done", "completed"].includes(task?.status)) return `<button class="secondary task-start" data-open-result="${escapeHtml(task.id)}">Открыть результат</button>`;
  if (task?.status === "working") return '<span class="employee-status working">В работе</span>';
  const id = task?.id || routine;
  return `<button class="secondary task-start" data-start-task="${escapeHtml(id)}" data-routine="${escapeHtml(routine)}">Запустить</button>`;
}

function neilaTasksPage() {
  const neilaTasks = tasks.filter(task => ["Кэш", "Нейла"].includes(task.recipient) && task.status !== "archived");
  const routine = ["Загрузить и сверить банковскую выписку", "Проверить остатки и движения по 50 / 51", "Разобрать неверные статьи и операции без документа"];
  return `<div class="breadcrumb"><a href="#neila">Нейла</a><span aria-hidden="true">/</span> Задачи</div><header class="hero"><div><h1>Задачи Нейлы</h1><p>Очередь поручений и регламентных проверок</p></div><div class="hero-actions">${taskButton("Нейла")}</div></header>${neilaTabs("neila-tasks")}
    <section class="task-columns"><section class="card task-list"><div class="heading"><h2>Поручения</h2><span>${neilaTasks.length}</span></div>${neilaTasks.length ? neilaTasks.map(task => `<article class="task-row"><div><strong>${escapeHtml(task.text)}</strong><small>${new Date(task.createdAt).toLocaleString("ru-RU")}${task.hasVoice ? " · голосовое" : ""}</small>${task.result ? `<p class="task-result">${escapeHtml(task.result)}</p>` : ""}</div><div class="task-actions"><span class="employee-status ${["done", "completed"].includes(task.status) ? "ready" : task.status === "working" ? "working" : "attention"}">${taskStatus(task)}</span>${taskAction(task)}</div></article>`).join("") : '<div class="empty"><strong>Нет новых поручений</strong><p>Нажмите круглый плюс, чтобы поставить задачу.</p></div>'}</section>
    <section class="card task-list"><div class="heading"><h2>Ежедневный регламент</h2><span>Каждый день</span></div>${routine.map((item, index) => `<article class="task-row"><div><strong>${item}</strong><small>${index === 0 ? "Читает выписку и документы 1С" : index === 1 ? "ОСВ 50 / 51 и контроль оборотов" : "Очередь исключений"}</small></div><div class="task-actions"><span class="employee-status ${agentActivity.Нейла === "working" ? "working" : "attention"}">${agentActivity.Нейла === "working" ? "В работе" : "Ожидает запуска"}</span>${taskAction(null, `daily-${index}`)}</div></article>`).join("")}</section></section>
    <section class="card agent-brief visible-work"><h2>Как видеть работу в 1С</h2><p>Нажмите «Запустить»: Нейла зафиксирует каждый этап здесь и в «Истории». Для фонового чтения OData кликов в интерфейсе 1С нет — это прямой безопасный обмен. Ссылка «Открыть 1С» использует одну рабочую вкладку 1С, чтобы сразу проверить результат.</p>${oneCLink() ? `<a class="button" target="opora-1c" rel="noopener" href="${escapeHtml(oneCLink())}">Открыть 1С</a>` : '<a class="button" href="#connections">Подключить 1С</a>'}</section>
    <section class="card agent-brief"><h2>Ежемесячный регламент</h2><p>Сверка оборотов 50 / 51, разбор неразнесённых операций, контроль кассовой дисциплины, итоговый отчёт главному бухгалтеру.</p></section>`;
}

function neilaArchivePage() {
  const archived = tasks.filter(task => ["Кэш", "Нейла"].includes(task.recipient) && task.status === "archived");
  return `<div class="breadcrumb"><a href="#neila">Нейла</a><span aria-hidden="true">/</span> Архив поручений</div><header class="hero"><div><h1>Архив поручений</h1><p>Просмотренные результаты выполненных задач</p></div></header>${neilaTabs("neila-archive")}
    <section class="card history-list">${archived.length ? archived.map(task => `<article><strong>${escapeHtml(task.text)}</strong><small>Выполнено: ${new Date(task.completedAt || task.createdAt).toLocaleString("ru-RU")}</small><p class="task-result"><strong>Результат:</strong> ${escapeHtml(task.result || "Результат не зафиксирован.")}</p>${task.resultLink ? `<a class="history-link" target="_blank" rel="noopener" href="${escapeHtml(task.resultLink)}">Открыть 1С</a>` : ""}</article>`).join("") : '<div class="empty"><strong>Архив пока пуст</strong><p>Выполненное поручение попадёт сюда после просмотра результата.</p></div>'}</section>`;
}

function neilaHistoryPage() {
  const entries = activities.filter(item => (item.text.includes("Нейла") || item.text.includes("1С")) && !item.text.startsWith("Новая задача") && !item.text.startsWith("Нейла начала задачу") && !item.text.startsWith("Нейла завершила задачу"));
  return `<div class="breadcrumb"><a href="#neila">Нейла</a><span aria-hidden="true">/</span> История</div><header class="hero"><div><h1>История действий</h1><p>Что Нейла делала в 1С и в рабочей очереди</p></div></header>${neilaTabs("neila-history")}
    <section class="card history-list">${entries.length ? entries.map(item => `<article><strong>${escapeHtml(item.text)}</strong><small>${new Date(item.at).toLocaleString("ru-RU")}</small>${item.href ? `<a class="history-link" target="_blank" rel="noopener" href="${escapeHtml(item.href)}">Открыть 1С</a>` : ""}</article>`).join("") : '<div class="empty"><strong>История пока пуста</strong><p>Здесь появятся загрузки, сверки, решения и выполненные задачи.</p></div>'}</section>`;
}

function neilaHub() {
  const waiting = operations.filter(row => ["review", "unknown"].includes(row.status)).length;
  return `
    <div class="breadcrumb"><a href="#home">Зам</a><span aria-hidden="true">/</span> Кэш</div>
    <header class="hero"><div class="profile">${agentAvatar("Кэш", "avatar")}<div><h1>Кэш</h1><p>ИИ-бухгалтерия · деньги</p><div class="hero-status">${statusPill(employees[0])}</div></div></div><div class="hero-actions">${taskButton("Кэш")}<a class="button hero-link" href="#neila-control">Контроль денег</a></div></header>
    ${neilaTabs("hub")}
    <section class="metrics"><div class="card metric"><span>Операций в контроле</span><strong>${operations.length}</strong></div><div class="card metric"><span>На проверке</span><strong>${waiting}</strong></div><div class="card metric"><span>Счёт 51</span><strong>${operations.filter(row => (row.account || "51") === "51").length}</strong></div><div class="card metric"><span>Счёт 50</span><strong>${operations.filter(row => row.account === "50").length}</strong></div></section>
    <section class="card agent-brief"><h2>Зона ответственности Нейлы</h2><p>Корректность движения по 51 и 50: наличие документа, статья движения, контрагент, назначение, совпадение с выпиской и кассовыми ордерами.</p><div class="action-links"><a href="#neila-bank">Банк · 51</a><a href="#neila-cash">Касса · 50</a><a href="#neila-control">Контроль счетов</a></div></section>`;
}

function analyticsPage() {
  const bank = monthlyRows("51").reduce((sum, row) => sum + row.incoming - row.outgoing, 0);
  const cash = monthlyRows("50").reduce((sum, row) => sum + row.incoming - row.outgoing, 0);
  const flagged = operations.filter(row => ["review", "unknown"].includes(row.status) || row.syncState === "missing").length;
  const isSecureWorkspace = ["localhost", "127.0.0.1"].includes(location.hostname);
  return `
    <div class="breadcrumb"><a href="#neila">Нейла</a><span aria-hidden="true">/</span> Контроль 50 / 51</div>
    <header class="hero"><div><h1>Нейла · Банк и касса</h1><p>Ежемесячный контроль операций по счетам 50 и 51</p></div><div class="hero-actions">${taskButton("Нейла")}${isSecureWorkspace ? '<button id="load-1c-months">Обновить из 1С</button>' : ""}</div></header>
    ${neilaTabs("neila-control")}
    ${periodControl()}
    <section class="metrics" aria-label="Итоги контроля"><div class="card metric"><span>Чистый поток · 51</span><strong>${money(bank)}</strong></div><div class="card metric"><span>Чистый поток · 50</span><strong>${money(cash)}</strong></div><div class="card metric"><span>Операций в контроле</span><strong>${operations.length}</strong></div><div class="card metric"><span>Требуют внимания</span><strong>${flagged}</strong></div></section>
    <section class="control-note"><strong>Что делает Нейла</strong><span>Собирает банковские документы и кассовые ордера из 1С, классифицирует статьи, показывает обороты по месяцам и выделяет операции без документа или решения.</span></section>
    <section class="card analytics-card"><div class="ledger-heading"><div><h2>Счёт 51 · Расчётные счета</h2><p class="muted">Источник: поступления и списания с расчётного счёта в 1С, либо загруженная банковская выписка.</p></div></div>${analyticsTable("51")}</section>
    <section class="card analytics-card"><div class="ledger-heading"><div><h2>Счёт 50 · Касса</h2><p class="muted">Источник: приходные и расходные кассовые ордера 1С. Данные ОФД — вспомогательный источник для сверки, не замена кассовых документов.</p></div></div>${analyticsTable("50")}</section>
    <section class="card data-map"><h2>Контур данных Нейлы</h2><div><strong>51 · Банк:</strong> API банка / файл выписки → документы 1С → Нейла → сверка, статьи, проект действия → согласование бухгалтера → проведение или корректировка в 1С.</div><div><strong>50 · Касса:</strong> ПКО и РКО 1С → Нейла → контроль статей и расхождений. В будущем: Мой ОФД → сверка фискальных чеков с кассой.</div><p class="muted">Нейла не действует автоматически: проведение нового документа или корректировка существующего документа выполняется только после явного согласования бухгалтера и записывается в журнал действий.</p></section>`;
}

function bankPage(account = "51") {
  const isCash = account === "50";
  const scope = operations.filter(row => (row.account || "51") === account && periodMatches(row));
  const counts = Object.fromEntries(Object.keys(Bank.status).map(status => [status, scope.filter(row => row.status === status).length]));
  const queueSize = counts.review + counts.unknown;
  const rate = operations.length ? `${new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 1}).format(counts.auto / operations.length * 100)}%` : "—";
  const pending = row => ["review", "unknown"].includes(row.status);
  const needle = query.trim().toLowerCase().replace(/\s/g, "");
  const found = row => !needle || [row.counterparty, row.purpose, row.category, String(row.kopecks / 100).replace(".", ",")]
    .some(value => String(value || "").toLowerCase().replace(/\s/g, "").includes(needle));
  const rows = operations.map((row, index) => ({row, index}))
    .filter(({row}) => (row.account || "51") === account && periodMatches(row) && (filter === "all" || pending(row)) && found(row))
    .sort((a, b) => b.row.date.localeCompare(a.row.date));
  const metrics = [["Всего операций", scope.length], ["Распознано автоматически", counts.auto], ["В очереди на проверку", queueSize], ["Доля автораспознавания", rate]];
  const sync = scope.reduce((result, row) => {
    result[row.syncState || "unchecked"]++;
    return result;
  }, {matched: 0, missing: 0, unchecked: 0});
  const isSecureWorkspace = ["localhost", "127.0.0.1"].includes(location.hostname);
  return `
    <div class="breadcrumb"><a href="#neila">Нейла</a><span aria-hidden="true">/</span> ${isCash ? "Касса" : "Банк"}</div>
    <header class="hero">
      <div class="profile">${agentAvatar("Кэш", "avatar")}<div><h1>${isCash ? "Касса · 50" : "Банк · 51"}</h1><p>Кэш · ИИ-бухгалтер по банку и кассе</p><div class="hero-status">${statusPill(employees[0])}</div></div></div>
      <div class="hero-actions">${taskButton("Нейла")}${isCash ? "" : '<button id="upload">+ Загрузить выписку</button>'}</div>
      <input type="file" id="file" accept=".txt,.csv" hidden aria-label="Файл банковской выписки">
    </header>
    ${neilaTabs(isCash ? "neila-cash" : "neila-bank")}
    ${periodControl()}
    <div class="import-info"><span>${isCash ? "Источник: ПКО и РКО в 1С; Мой ОФД будет добавлен как сверочный источник." : "CSV по образцу или TXT в формате 1С"}</span>${isCash ? "" : '<a href="examples/vypiska.csv" download>Скачать образец CSV</a><button class="text-button" id="demo">Открыть демо</button>'}</div>
    <p class="feedback" role="status">${escapeHtml(feedback)}</p>
    <section class="metrics" aria-label="Итоги обработки">${metrics.map(([label, value]) => `<div class="card metric"><span>${label}</span><strong>${value}</strong></div>`).join("")}</section>
    ${selectedPeriod && !scope.length ? '<div class="control-note"><strong>За выбранный месяц документы ещё не загружены в рабочее место</strong><span>Это не означает нулевые обороты в 1С. Нажмите «Обновить из 1С» на вкладке «Контроль 50 / 51», чтобы Нейла прочитала документы за период.</span></div>' : ""}
    <section class="card ledger" aria-labelledby="ledger-title">
      <div class="ledger-heading"><div><h2 id="ledger-title">${isCash ? "Кассовые операции" : "Банковские операции"}</h2><p class="muted">${isCash ? "Нейла контролирует ПКО, РКО и статьи движения по кассе." : "Нейла классифицирует выписку, сверяет её с 1С и готовит проекты действий."} После согласования бухгалтера она сможет провести новый документ или внести согласованную корректировку.</p></div>
        <div class="filters" aria-label="Фильтр операций">
          <button class="secondary" aria-pressed="${filter === "all"}" data-filter="all">Все операции</button>
          <button class="secondary" aria-pressed="${filter === "queue"}" data-filter="queue">На проверку · ${queueSize}</button>
        </div>
      </div>
      <div class="reconciliation" aria-label="Статус сверки с 1С">
        <strong>Сверка с 1С</strong><span class="sync-found">Совпало: ${sync.matched}</span><span class="sync-missing">Нет документа: ${sync.missing}</span><span class="sync-unchecked">Не сверено: ${sync.unchecked}</span>
        <p>${isSecureWorkspace ? "Сравнение идёт по дате, направлению и сумме. Сверка не меняет 1С; проведение и корректировки будут запускаться только из согласованной бухгалтером заявки." : "Сверка и подготовка проектов действий доступны в защищённом рабочем контуре, где подключена 1С. Здесь можно просматривать и разбирать выписки."}</p>
      </div>
      <div class="ledger-tools"><input id="operation-search" type="search" placeholder="Поиск по назначению, контрагенту или сумме" value="${escapeHtml(query)}" aria-label="Поиск операций">${isSecureWorkspace ? `<button class="secondary" id="reconcile">${selectedRows.size ? `Сверить выбранные · ${selectedRows.size}` : "Сверить с 1С"}</button>` : ""}<span>${selectedRows.size ? `Выбрано: ${selectedRows.size}` : ""}</span>${selectedRows.size ? '<button class="secondary" id="clear-selection">Снять выделение</button>' : ""}</div>
      ${operationTable(rows)}
    </section>`;
}

function settingsOverviewPage() {
  const role=signedInUser?.role==="admin"?"Администратор":"Клиент";
  const local=location.hostname==="localhost" || location.hostname==="127.0.0.1";
  return '<section class="account-settings"><article class="settings-ios-group"><div class="account-settings-profile"><span class="account-settings-avatar" aria-hidden="true">А</span><div><h1>Рабочий аккаунт</h1><p>'+escapeHtml(signedInUser?.email || "Локальная версия для тестирования интеграций")+'</p></div></div><dl class="account-settings-details"><div><dt>Кабинет</dt><dd>'+role+'</dd></div><div><dt>Способ входа</dt><dd>'+(local?'Только на этом компьютере':'Почта и пароль')+'</dd></div></dl></article>'+(local?'':'<button type="button" class="secondary account-sign-out" data-account-sign-out>Выйти из аккаунта</button>')+'</section>';
}

function connectionsPage() {
  const state=connectionState;
  const isLocal=location.hostname==="localhost" || location.hostname==="127.0.0.1";
  const oneCLabel=state.status==="connected"?"Подключено":state.status==="error"?"Есть ошибка":state.saved?"Нужно проверить":"Не подключено";
  const oneCDetail=state.checkedAt?new Date(state.checkedAt).toLocaleString("ru-RU"):"Проверка соединения с базой";
  const service=(icon,title,detail,status,href)=>`<a class="integration-service" href="${href}"><span class="integration-service-icon">${icon}</span><span><strong>${title}</strong><small>${detail}</small></span><span class="integration-service-status">${status}</span><b>›</b></a>`;
  return `<section class="integration-hub"><header class="integration-hub-heading"><h1>Интеграции</h1><p>Подключайте только те источники, которые нужны вашему проекту.</p></header>
    ${isLocal?'<section class="integration-service-group"><h2>Тестовое рабочее место</h2><p>Вы работаете в локальной версии на этом компьютере. Здесь можно проверять подключение 1С.</p></section>':'<section class="integration-service-group"><h2>Тестирование интеграций</h2><p>Для подключения 1С на вашем компьютере откройте локальное рабочее место. Оно должно быть запущено на этом компьютере.</p><a class="button" href="http://localhost:8787/#connections" target="_blank" rel="noopener noreferrer">Перейти на локальную версию</a></section>'}
    <section class="integration-service-group"><h2>Учётная система</h2>${service("1С","1С:Предприятие","База, остатки и документы",oneCLabel+" · "+oneCDetail,"#connections-1c")}</section>
    <section class="integration-service-group"><h2>Электронный документооборот</h2>${service("С","СБИС","Входящие и исходящие документы","Подключение не настроено","#connections-sbis")}${service("Д","Диадок","Входящие и исходящие документы","Подключение не настроено","#connections-diadoc")}</section>
    <section class="integration-service-group"><h2>Почта клиентов</h2>${service("@","Электронная почта","Яндекс Почта или Gmail · отдельный ящик для каждого проекта","Проверка подключения","#connections-mail")}</section>
    <section class="integration-service-group"><h2>ИИ-команда</h2>${service("AI","OpenAI · Зам","Подключение главного агента и команды","Проверка подключения","#connections-openai")}</section>
    <section class="integration-service-group"><h2>Связь с командой</h2>${service("TG","Telegram","Личный чат с Замом и Нейлой","Подключение в локальной версии","#connections-telegram")}</section>
    <p class="integration-security-note">Подключения и секретные ключи настраиваются администратором. Токен Telegram нельзя вводить в эту опубликованную страницу.</p></section>`;
}
function openAIConnectionPage() {
  const local=["localhost","127.0.0.1"].includes(location.hostname);
  return `<section class="edo-integration-page"><a class="integration-back" href="#connections">← Все интеграции</a><header><span class="integration-service-icon">AI</span><div><h1>ИИ-команда · Зам</h1><p>Один API-ключ для приложения и отдельные навыки специалистов</p></div></header>${local ? `<section id="openai-status-card" class="sbis-status-card pending"><span class="sbis-status-dot" aria-hidden="true"></span><div><h2 id="openai-status-label">Проверяем статус…</h2><p id="openai-status-time"></p><p id="openai-status-detail"></p></div><button type="button" class="secondary" id="openai-check-status">Проверить статус</button></section><div class="edo-connection-layout"><form id="openai-form" class="edo-status-card"><h2>Подключить Зама</h2><p>Введите ключ только здесь, в локальной версии. Он сохраняется в Связке ключей Mac и не отправляется на GitHub.</p><label>ID агента Зама<input name="agentId" autocomplete="off" required placeholder="agent_…"></label><label>API-ключ OpenAI<input name="apiKey" type="password" autocomplete="new-password" placeholder="sk-…"></label><button type="submit" class="button">Подключить и проверить</button><p id="openai-feedback" role="status">Проверка прочитает сохранённое определение Зама в вашем проекте OpenAI.</p></form><article class="edo-next-steps"><h2>Что будет дальше</h2><ol><li>Проверим, что ключ видит сохранённого Зама.</li><li>Создадим специалистов из файлов навыков ОПОРЫ.</li><li>Подключим чаты и функции СБИС, почты и 1С через сервер ОПОРЫ.</li></ol><p>Зелёный статус подтверждает доступ к Заму. В локальной версии поручения принимает Зам и применяет включённые навыки. Чтение 1С, ЭДО и почты в этом ИИ-маршруте ещё не включено.</p></article></div>` : `<article class="edo-status-card"><h2>Подключение в локальной версии</h2><p>API-ключ вводится только на вашем компьютере.</p><a class="button" href="http://localhost:8787/#connections-openai" target="_blank" rel="noopener noreferrer">Открыть локальную версию</a></article>`}</section>`;
}
function telegramConnectionPage() {
  const local=["localhost","127.0.0.1"].includes(location.hostname);
  return `<section class="edo-integration-page"><a class="integration-back" href="#connections">← Все интеграции</a><header><span class="integration-service-icon">TG</span><div><h1>Telegram · чат с агентами</h1><p>Ваш существующий бот Нейлы для личного чата с ОПОРОЙ</p></div></header>${local
    ? `<section class="sbis-status-card pending"><span class="sbis-status-dot" aria-hidden="true"></span><div><h2 id="telegram-status">Проверяем подключение…</h2><p>Бот отвечает, пока запущена локальная ОПОРА.</p></div><button type="button" class="secondary" id="telegram-check">Проверить статус</button></section><div class="edo-connection-layout"><form id="telegram-form" class="edo-status-card"><h2>Подключить существующего бота</h2><p>Токен хранится только в Связке ключей Mac. Не вставляйте его в чат и на GitHub.</p><label>Токен бота из BotFather<input name="token" type="password" autocomplete="new-password" placeholder="Оставьте пустым, если токен уже сохранён"></label><button type="submit" class="button">Подключить бота</button><p id="telegram-feedback" role="status">После проверки появится кнопка привязки вашего личного чата.</p><div id="telegram-pair"></div></form><article class="edo-next-steps"><h2>Как общаться</h2><ol><li>Вставьте токен уже созданного бота Нейлы.</li><li>Откройте бота по кнопке и нажмите Start — привяжется только этот личный чат.</li><li>Пишите сообщение Нейле. Команда /zam переключает на Зама, /neila возвращает к Нейле.</li></ol><p>Через этот чат ИИ пока не читает 1С, ЭДО и почту. Для ответов нужен доступный API-баланс OpenAI.</p></article></div>`
    : `<article class="edo-status-card"><h2>Настройка на вашем Mac</h2><p>Откройте локальную ОПОРУ и подключите существующего бота Нейлы там.</p><a class="button" href="http://localhost:8787/#connections-telegram" target="_blank" rel="noopener noreferrer">Открыть локальную версию</a></article>`}</section>`;
}

function mailConnectionPage() {
  const local=["localhost","127.0.0.1"].includes(location.hostname);
  const projects=readClientProjects();
  return `<section class="edo-integration-page"><a class="integration-back" href="#connections">← Все интеграции</a><header><span class="integration-service-icon">@</span><div><h1>Почта клиентов</h1><p>Документы из вложений для агента Док</p></div></header>${local ? `<section id="mail-status-card" class="sbis-status-card pending"><span class="sbis-status-dot" aria-hidden="true"></span><div><h2 id="mail-status-label">Выберите проект</h2><p id="mail-status-time"></p><p id="mail-status-detail">Ящик подключается отдельно для каждого клиента.</p></div><button type="button" class="secondary" id="mail-check-status">Проверить статус</button></section><div class="edo-connection-layout"><form id="mail-form" class="edo-status-card"><h2>Подключить ящик проекта</h2><p>Для чтения писем нужен пароль приложения почты. Он хранится только в Связке ключей этого Mac.</p><label>Проект<select name="projectId" id="mail-project">${projects.map(p=>`<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("")}</select></label><label>Сервис<select name="provider"><option value="yandex">Яндекс Почта</option><option value="gmail">Gmail</option></select></label><label>Адрес почты<input name="address" type="email" autocomplete="off" required placeholder="docs@example.ru"></label><label>Пароль приложения<input name="appPassword" type="password" autocomplete="new-password" placeholder="Не пароль от аккаунта"></label><button type="submit" class="button">Подключить и проверить</button><p id="mail-feedback" role="status">Выберите проект и введите данные почты.</p></form><article class="edo-next-steps"><h2>Как подключить</h2><ol><li>Создайте отдельный пароль приложения в настройках Яндекс Почты или Google.</li><li>Разрешите доступ по IMAP для этого ящика.</li><li>Выберите проект и проверьте соединение.</li></ol><p>Проверка пока только подтверждает доступ к входящим. Сбор вложений и сверку с 1С добавим следующим шагом.</p><a href="https://yandex.ru/support/yandex-360/customers/mail/ru/mail-clients/others" target="_blank" rel="noopener">Инструкция Яндекса ↗</a><br><a href="https://support.google.com/mail/answer/185833?hl=ru" target="_blank" rel="noopener">Инструкция Google ↗</a></article></div>` : `<article class="edo-status-card"><h2>Подключение в локальной версии</h2><p>Выберите проект и введите данные почты только на своём компьютере.</p><a class="button" href="http://localhost:8787/#connections-mail" target="_blank" rel="noopener noreferrer">Открыть локальную версию</a></article>`}</section>`;
}
function edoConnectorPage(provider) {
  const isSbis=provider==="СБИС";
  if (isSbis) {
    const local=["localhost","127.0.0.1"].includes(location.hostname);
    return `<section class="edo-integration-page"><a class="integration-back" href="#connections">← Все интеграции</a><header><span class="integration-service-icon">С</span><div><h1>СБИС</h1><p>Документы для агента Док</p></div></header>${local ? `<div class="edo-connection-layout"><form id="sbis-form" class="edo-status-card"><h2>Подключение СБИС</h2><p>Создайте приложение с сервисной авторизацией в кабинете Saby. Ключи сохраняются только в Связке ключей этого Mac.</p><label>ID приложения<input name="clientId" autocomplete="off" required placeholder="app_client_id"></label><label>Защищённый ключ<input name="appSecret" type="password" autocomplete="new-password" placeholder="app_secret"></label><label>Сервисный ключ<input name="serviceKey" type="password" autocomplete="new-password" placeholder="secret_key"></label><button type="submit" class="button">Подключить и проверить</button><p id="sbis-feedback" role="status">Проверяем сохранённое подключение…</p></form><article class="edo-next-steps"><h2>Как получить ключи</h2><ol><li>В СБИС откройте настройки интеграции и добавьте приложение.</li><li>Включите сервисную авторизацию и права на чтение API ЭДО.</li><li>Скопируйте три параметра в форму слева.</li></ol><a href="https://saby.ru/help/integration/api/auth/service" target="_blank" rel="noopener">Инструкция СБИС ↗</a></article></div><section class="edo-journal"><div class="heading"><h2>Документы СБИС</h2><button type="button" class="secondary" id="sbis-load-documents">Обновить список</button></div><p>Только чтение: поступления, реализации, счета и акты сверки.</p><div id="sbis-documents" class="empty-state">Сначала подключите СБИС.</div></section>` : `<article class="edo-status-card"><h2>Подключение в локальной версии</h2><p>Введите ключи СБИС только в локальном рабочем месте на вашем компьютере.</p><a class="button" href="http://localhost:8787/#connections-sbis" target="_blank" rel="noopener noreferrer">Открыть локальную версию</a></article>`}</section>`;
  }
  const local=["localhost","127.0.0.1"].includes(location.hostname);
  return `<section class="edo-integration-page"><a class="integration-back" href="#connections">← Все интеграции</a><header><span class="integration-service-icon">Д</span><div><h1>Диадок</h1><p>Документы для агента Док</p></div></header>${local ? `<section id="diadoc-status-card" class="sbis-status-card pending"><span class="sbis-status-dot" aria-hidden="true"></span><div><h2 id="diadoc-status-label">Проверяем статус…</h2><p id="diadoc-status-time"></p><p id="diadoc-status-detail"></p></div><button type="button" class="secondary" id="diadoc-check-status">Проверить статус</button></section><div class="edo-connection-layout"><form id="diadoc-form" class="edo-status-card"><h2>Подключение Диадока</h2><p>Ключи сохраняются только в Связке ключей этого Mac. Проверка получает список доступных организаций.</p><label>Client ID<input name="clientId" autocomplete="off" required placeholder="ID приложения"></label><label>API-ключ (Client Secret)<input name="clientSecret" type="password" autocomplete="new-password" placeholder="Ключ приложения"></label><label>Refresh Token<input name="refreshToken" type="password" autocomplete="new-password" placeholder="Токен доступа к Диадоку"></label><button type="submit" class="button">Подключить и проверить</button><p id="diadoc-feedback" role="status">Введите ключи из Кабинета интегратора.</p></form><article class="edo-next-steps"><h2>Как получить доступ</h2><ol><li>Подайте заявку на API Диадока и получите доступ к Кабинету интегратора.</li><li>Создайте приложение, выпустите API-ключ.</li><li>В разделе «Выпуск токенов» получите Refresh Token с правом Diadoc.PublicAPI для нужного пользователя.</li></ol><a href="https://integrations.kontur.ru/" target="_blank" rel="noopener">Кабинет интегратора ↗</a><br><a href="https://developer.kontur.ru/doc/diadoc-api/howtostart/integration" target="_blank" rel="noopener">Инструкция Контура ↗</a></article></div><section class="edo-journal"><div class="heading"><h2>Доступные организации</h2></div><div id="diadoc-organizations" class="empty-state">Подключение пока не проверено.</div></section>` : `<article class="edo-status-card"><h2>Подключение в локальной версии</h2><p>Введите ключи Диадока только на своём компьютере.</p><a class="button" href="http://localhost:8787/#connections-diadoc" target="_blank" rel="noopener noreferrer">Открыть локальную версию</a></article>`}</section>`;
}

function oneCConnectionPage() {
  const state = connectionState;
  const label = state.status === "connected" ? "Подключено" : state.status === "error" ? "Ошибка подключения" : state.saved ? "Сохранено, ещё не проверено" : "Не подключено";
  const detail = state.status === "error" ? state.error : state.checkedAt ? `Последняя проверка: ${new Date(state.checkedAt).toLocaleString("ru-RU")}` : "";
  return `
    <div class="breadcrumb">Настройки</div>
    <nav class="subnav settings-tabs" aria-label="Разделы настроек">
      <a href="#connections" ${location.hash === "#connections" ? 'aria-current="page"' : ""}>Подключение 1С</a>
      <a href="#regulations" ${location.hash === "#regulations" ? 'aria-current="page"' : ""}>Регламенты и навыки</a>
      <a href="#projects" ${location.hash === "#projects" ? 'aria-current="page"' : ""}>Проекты</a>
    </nav>
    <header class="hero compact-hero">
      <div><h1>Подключение 1С</h1><p>Один канал обмена для 1С:Фреш и локальной базы</p></div>
    </header>
    <section class="connection-grid">
      <form id="connection-form" class="card connection-form">
        <fieldset>
          <legend>Где находится база</legend>
          <label class="radio"><input type="radio" name="kind" value="fresh" ${state.kind !== "local" ? "checked" : ""}> 1С:Фреш</label>
          <label class="radio"><input type="radio" name="kind" value="local" ${state.kind === "local" ? "checked" : ""}> Локальная база</label>
        </fieldset>
        <label>Адрес приложения 1С
          <input name="url" type="url" value="${escapeHtml(state.url || "")}" placeholder="https://1cfresh.com/a/bs/12345" autocomplete="url" required>
        </label>
        <label>Служебный пользователь
          <input name="username" value="${escapeHtml(state.username || "")}" autocomplete="username" required>
        </label>
        <label>Пароль
          <input name="password" type="password" placeholder="${state.passwordSaved ? "Сохранён в Связке ключей macOS" : "Введите пароль"}" autocomplete="current-password" ${state.passwordSaved ? "" : "required"}>
        </label>
        <label class="remember"><input type="checkbox" name="remember" ${state.passwordSaved ? "checked" : ""}> Сохранить пароль в Связке ключей этого Mac</label>
        <div class="connection-status ${state.status}"><strong>${label}</strong>${detail ? `<span>${escapeHtml(detail)}</span>` : ""}</div>
        <button type="submit" name="action" value="verify">${state.passwordSaved ? "Проверить сохранённое подключение" : "Проверить подключение"}</button>
        <button class="secondary" type="submit" name="action" value="preview">Проверить Нейлу на 10 операциях</button>
        <p class="feedback connection-feedback" role="status">${escapeHtml(connectionFeedback)}</p>
      </form>
      <aside class="card setup-guide">
        <h2>Что настроить в 1С</h2>
        <ol>
          <li>Откройте «Настройки стандартного интерфейса OData».</li>
          <li>Создайте отдельного служебного пользователя.</li>
          <li>Разрешите только банковские документы и нужные справочники.</li>
          <li>Скопируйте адрес приложения и проверьте соединение.</li>
        </ol>
        <p class="muted">Адрес, логин и статус сохраняются локально. Пароль хранится только в Связке ключей macOS — не в браузере, не в 1С и не в файлах проекта.</p>
      </aside>
    </section>`;
}

function regulationsPage() {
  const agents = [
    {name: "Зам", role: "Главный бухгалтер", url: "skills/zam-chief-accountant/SKILL.md", label: "Открыть регламент"},
    {name: "Кэш", role: "Навык Зама · банк и касса", url: "https://docs.google.com/spreadsheets/d/1Un8bMSGxyCfg5rTccMi9nyMg1e1epC6x1GipC5xCoPY/edit", label: "Открыть регламент"},
    {name: "Док", role: "Навык Зама · первичные документы", url: "docs/doc-regulation.md", label: "Открыть регламент"},
    {name: "ЗУП", role: "Навык Зама · зарплата и кадры", url: "docs/zup-regulation.md", label: "Открыть регламент"},
    {name: "Тэкс", role: "Навык Зама · налоги и отчётность", url: "docs/teks-regulation.md", label: "Открыть регламент"},
    {name: "Нейла", role: "Финансист", url: "docs/neila-startup-plan.md", label: "План запуска"},
  ];
  return `
    <div class="breadcrumb">Настройки</div>
    <nav class="subnav settings-tabs" aria-label="Разделы настроек">
      <a href="#connections">Интеграции</a>
      <a href="#regulations" aria-current="page">Регламенты и навыки</a>
      <a href="#projects">Проекты</a>
    </nav>
    <header class="hero compact-hero"><div><h1>Регламенты и навыки</h1><p>Правила Зама, его навыков и финансиста Нейлы</p></div></header>
    <section class="card regulation-links" aria-label="Регламенты и навыки">
      ${agents.map(agent => `<article class="regulation-link-row">${["Зам","Нейла"].includes(agent.name)?agentAvatar(agent.name, "regulation-avatar"):'<span class="skill-mark" aria-hidden="true">✓</span>'}<div><h2>${escapeHtml(agent.name)}</h2><p>${escapeHtml(agent.role)}</p></div>${agent.url ? `<a class="button secondary" href="${agent.url}" target="_blank" rel="noopener">${agent.label}</a>` : '<span class="muted">Ссылка будет добавлена</span>'}</article>`).join("")}
    </section>`;
}

function readClientProjects() {
  try {
    const saved = JSON.parse(localStorage.getItem(clientProjectsKey) || "null");
    return Array.isArray(saved) && saved.length ? saved : [{...demoClientProject, agents:[...demoClientProject.agents], integrations:[...demoClientProject.integrations]}];
  } catch {
    return [{...demoClientProject, agents:[...demoClientProject.agents], integrations:[...demoClientProject.integrations]}];
  }
}

function projectsPage() {
  const projects = readClientProjects();
  const project = projects.find(item => item.id === clientPreviewProjectId);
  const tabs = "";
  if (project) {
    return `
      <div class="breadcrumb">Настройки / Проекты / Вид клиента</div>${tabs}
      <header class="hero compact-hero"><div><h1>${escapeHtml(project.name)}</h1><p>Предпросмотр кабинета клиента · ${escapeHtml(project.email)}</p></div><button class="secondary" id="project-view-back">Вернуться к проектам</button></header>
      <section class="client-preview-shell">
        <div class="client-preview-brand"><span class="mark spiral" aria-hidden="true"><i></i><i></i><i></i></span><strong>ИИ Бухгалтерия</strong></div>
        <h2>Рабочее пространство</h2><p class="muted">Клиент видит только выданные ему разделы и может передавать рабочие материалы.</p>
        <div class="client-preview-agents">${project.agents.map(name => { const employee=employees.find(item=>item.name===name); return employee ? `<article>${agentAvatar(name,"setup-avatar")}<span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(employee.role)}</small></span></article>` : ""; }).join("") || '<p class="muted">Агенты пока не подключены.</p>'}</div>
        <section class="client-preview-materials"><h3>Рабочие материалы</h3><p>Передайте документы и данные для работы выбранных сотрудников.</p><span class="optional-badge">Предпросмотр интерфейса</span></section>
      </section>
      <p class="muted project-prototype-note">Это тестовый вид. Кабинет и доступы клиента пока не создаются в Firebase.</p>`;
  }
  return `
    <div class="breadcrumb">Настройки</div>${tabs}
    <header class="hero compact-hero"><div><h1>Проекты клиентов</h1><p>Для каждого клиента настраиваются свои агенты и интеграции.</p></div></header>
    <section class="card projects-create"><div><h2>Добавить клиента</h2><p class="muted">Создайте проект и настройте его команду.</p></div>
      <form id="project-create-form"><label>Название проекта<input name="projectName" maxlength="120" placeholder="Например, ООО «Вектор»" required></label><label>Почта клиента<input name="clientEmail" type="email" placeholder="client@example.ru" required></label><button type="submit">Добавить проект</button></form>
    </section>
    <section class="projects-list" aria-label="Проекты клиентов">${projects.map(item => `
      <article class="card project-card">
        <div class="project-card-heading"><div><span class="optional-badge">${item.id === "demo-project" ? "Тестовый проект" : "Черновик проекта"}</span><h2>${escapeHtml(item.name)}</h2><p class="muted">${escapeHtml(item.email)}</p></div><div class="project-card-actions"><button class="secondary" data-project-settings="${escapeHtml(item.id)}">${expandedClientProjectId === item.id ? "Свернуть настройки" : "Настроить проект"}</button><button data-project-view="${escapeHtml(item.id)}">Вид клиента</button></div></div>
        <div class="project-summary"><span>Агенты: ${item.agents.length ? escapeHtml(item.agents.join(", ")) : "не выбраны"}</span><span>Интеграции: ${item.integrations.length ? escapeHtml(item.integrations.join(", ")) : "не выбраны"}</span></div>
        ${expandedClientProjectId === item.id ? `<div class="project-editor"><section><h3>Навыки Зама и финансист Нейла</h3>${employees.filter(e=>e.name!=="Зам").map(e=>`<label class="project-option"><input type="checkbox" data-client-agent="${escapeHtml(item.id)}" value="${escapeHtml(e.name)}" ${item.agents.includes(e.name)?"checked":""}><span>${e.name==="Нейла"?agentAvatar(e.name,"setup-avatar"):""}<span><strong>${escapeHtml(e.name)}</strong><small>${escapeHtml(e.role)}</small></span></span></label>`).join("")}</section><section><h3>Интеграции</h3>${["1С","Google Диск","ЭДО","Банк","ФНС"].map(integration=>`<label class="project-integration"><input type="checkbox" data-client-integration="${escapeHtml(item.id)}" value="${integration}" ${item.integrations.includes(integration)?"checked":""}><span>${integration}</span><small>${integration==="1С"?"Подключение настраивает администратор":"Доступ включается отдельно для проекта"}</small></label>`).join("")}</section></div><p class="project-prototype-note">Настройки пока сохраняются в этом браузере. Приглашение по почте и реальные интеграции ещё не включены.</p>` : ""}
      </article>`).join("")}</section>
    `;
}

function auditReportHTML(report) {
  const rub = value => amounts.format(value / 100);
  return `<div class="audit-result"><p><strong>${escapeHtml(report.source)}</strong> · ${escapeHtml(report.start)} — ${escapeHtml(report.end)}</p>
    <p>Последний документ: ${escapeHtml(report.latestDocumentDate || "не найден")}. Это не подтверждает полноту загрузки банка.</p>
    <div class="audit-table"><table><thead><tr><th>Месяц / организация / счёт</th><th>На начало</th><th>Дебет</th><th>Кредит</th><th>На конец</th></tr></thead><tbody>${report.months.map(m => `<tr><th>${escapeHtml(m.month)}</th><td>${rub(m.opening)}</td><td>${rub(m.debit)}</td><td>${rub(m.credit)}</td><td>${rub(m.closing)}</td></tr>${m.accounts.map(a => `<tr><td>${escapeHtml(a.organization)}<br>${escapeHtml(a.bank)}</td><td>${rub(a.opening)}</td><td>${rub(a.debit)}</td><td>${rub(a.credit)}</td><td>${rub(a.closing)}</td></tr>`).join("")}`).join("")}</tbody></table></div>
    <details><summary>Замечания по оборотам · ${report.warnings.length}</summary>${report.warnings.map(w => `<p>${escapeHtml(w.month)} · ${escapeHtml(w.organization)} · ${escapeHtml(w.bank)}: ${escapeHtml(w.reason)}</p>`).join("") || "По выполненным проверкам замечаний нет."}</details>
    <details><summary>Документы для проверки · ${report.issues.length}</summary>${report.issues.map(d => `<p>${escapeHtml(d.date)} · № ${escapeHtml(d.number)} · ${rub(d.amount)} — ${escapeHtml(d.reason)}</p>`).join("") || "Непроведённых и помеченных на удаление документов не найдено."}</details>
    <p><strong>Ещё не проверено</strong></p><ul>${report.limitations.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul>
    ${/^https:\/\/[^/]*1cfresh\.com\//.test(report.baseUrl) ? `<a target="_blank" rel="noopener" href="${escapeHtml(report.baseUrl)}">Открыть базу 1С</a>` : ""}</div>`;
}

function acceptCashReport(report) {
  if ((agentChats.Кэш || []).some(m => m.report?.id === report.id)) return;
  agentChats.Кэш = [...(agentChats.Кэш || []), {from:"agent", text:report.summary, report}];
  saveAgentChats();
  const taskText = `Проверить счёт 51 за ${report.start} — ${report.end}`;
  saveTasks(tasks.map(t => t.recipient === "Кэш" && t.status === "working" && t.text === taskText ? {...t,status:"partial",result:report.summary,reportId:report.id} : t));
}

async function restoreCashReport() {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) return;
  try {
    const response = await fetch("/api/1c/cash-audit/latest", {cache:"no-store"});
    if (!response.ok) return;
    const data = await response.json();
    if (data.report) { acceptCashReport(data.report); render(); }
  } catch { /* No fabricated result when the service is unavailable. */ }
}

async function runCashAudit(start, end) {
  if (cashAuditRunning) return;
  const id = crypto.randomUUID();
  const text = `Проверить счёт 51 за ${start} — ${end}`;
  cashAuditRunning = true;
  saveTasks([{id,recipient:"Кэш",text,status:"working",createdAt:new Date().toISOString()}, ...tasks]);
  agentChats.Кэш = [...(agentChats.Кэш || []), {from:"user",text}, {from:"agent",text:"Проверяю связь с 1С, читаю остатки и обороты регистра по месяцам, затем банковские документы. Учёт не изменяется."}];
  saveAgentChats(); render();
  try {
    if (!["localhost", "127.0.0.1"].includes(location.hostname)) throw new Error("На GitHub Pages сервис 1С недоступен. Запустите проверку в локальном рабочем месте.");
    const response = await fetch("/api/1c/cash-audit", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({start,end})});
    const data = await response.json();
    if (!response.ok || !data.report) throw new Error(data.error || "Не удалось получить отчёт 1С");
    acceptCashReport(data.report);
    saveTasks(tasks.map(t => t.id === id ? {...t,status:"partial",result:data.report.summary,reportId:data.report.id} : t));
    logActivity(`Кэш: ${data.report.summary}`);
  } catch (error) {
    agentChats.Кэш.push({from:"agent",text:`Проверка не завершена: ${error.message}`});
    saveAgentChats();
    saveTasks(tasks.map(t => t.id === id ? {...t,status:"error",result:error.message} : t));
  } finally {
    cashAuditRunning = false;
    await refreshConnectionStatus(); render();
  }
}

function render() {
  if (!signedInUser) { screen.innerHTML = ""; renderAuthGate(); return; }
  const conversations = {home: "Зам", neila: "Кэш", "neila-chat": "Кэш", marta: "Док", "marta-chat": "Док", finance: "Нейла", "finance-chat": "Нейла", lev: "ЗУП", "lev-chat": "ЗУП", rita: "Тэкс", "rita-chat": "Тэкс", "team-chat": "Команда"};
  const route = location.hash.slice(1) || "home";
  if (["team","neila","neila-chat","marta","marta-chat","lev","lev-chat","rita","rita-chat"].includes(route)) {
    location.hash="home";
    return;
  }
  if (["profile-neila","profile-marta","profile-lev","profile-rita"].includes(route)) {
    location.hash="profile-home";
    return;
  }
  const extraPage = window.OporaWorkspacePages?.render(route,{user:signedInUser,employees,agentProfiles,agentAvatar,activities});
  if (extraPage != null) { screen.innerHTML = extraPage; renderAccount(); return; }
  const selectedChat = conversations[route];
  const employee = employees.find(item => item.name === selectedChat);
  const selectedLabel = selectedChat === "Команда" ? "Общий чат" : selectedChat;
  document.querySelectorAll(".sidebar nav a").forEach(link => {
    link.toggleAttribute("aria-current", link.hash === `#${route}` || (route.startsWith("neila-") && link.hash === "#neila") || (["finance-chat", "finance"].includes(route) && link.hash === "#finance"));
    if (link.hasAttribute("aria-current")) link.setAttribute("aria-current", "page");
    const name = link.dataset.agent;
    if (name) link.innerHTML = `${agentAvatar(name, "nav-avatar")}<span>${name}</span>`;
  });
  document.querySelectorAll(".sidebar nav a").forEach(link => {
    const employee = employees.find(item => item.name === link.dataset.agent);
    if (employee && employee.name !== "Зам") link.innerHTML += `<small class="nav-status ${employeeStatus(employee).tone}">${employeeStatus(employee).label}</small>`;
  });
  if (selectedChat) {
    const primary = employees.filter(e => e.name !== "Зам");
    const connected = connectionState.status === "connected";
    const status = connected ? "1С подключена" : connectionState.status === "error" ? "Ошибка подключения 1С" : "1С ещё не проверена";
    const checked = connectionState.checkedAt ? new Date(connectionState.checkedAt).toLocaleString("ru-RU") : "нет свежей проверки";
    screen.innerHTML = `<section class="messenger ${selectedChat === "Зам" ? "" : "individual"}">
      ${selectedChat === "Зам" ? `<aside class="card process-list"><h2>Процессы команды</h2>${primary.map(e => `<article class="agent-brief"><a class="profile" href="${e.href}">${agentAvatar(e.name, "nav-avatar")}<strong>${e.name}</strong><span class="employee-status ${employeeStatus(e).tone}">${employeeStatus(e).label}</span></a><p>${escapeHtml(e.role)}</p><p>${escapeHtml(employeeStatus(e).note)}</p>${tasks.filter(t => t.recipient === e.name).slice(0,3).map(t => `<p>${escapeHtml(t.text)} · ${escapeHtml(({working:"Выполняется",completed:"Результат готов",new:"Ожидает запуска",error:"Не выполнено",partial:"Частичный результат"})[t.status] || t.status)}</p>`).join("")}</article>`).join("")}</aside>` : ""}
      <section class="card chat-panel"><header class="ledger-heading"><div class="profile">${agentAvatar(selectedChat === "Команда" ? "Зам" : selectedChat, "chat-avatar")}<div><h2>${selectedLabel}</h2><p>${selectedChat === "Команда" ? "Общий чат команды" : selectedChat === "Кэш" ? "Банк и касса · контроль 50 / 51 / 55 / 57" : selectedChat === "Нейла" ? "Финансист · субагент Зама" : selectedChat === "Док" ? "Первичные документы и взаиморасчёты" : selectedChat === "ЗУП" ? "Зарплата и кадры" : selectedChat === "Тэкс" ? "Налоги и отчётность" : "Бухгалтер · руководитель команды"}</p></div></div></header>
      ${selectedChat === "Кэш" ? `<a class="connection-strip" href="#connections"><strong>${status}</strong><span>Проверено: ${escapeHtml(checked)}</span><small>${escapeHtml(connectionState.error || "Проверка каждый час, пока рабочий сервис запущен")}</small></a>` : ""}
      ${selectedChat === "Нейла" ? `<div class="agent-context"><span>ДДС</span><span>ОПиУ</span><span>Платёжный календарь</span><small>${escapeHtml(employee?.note || "")}</small></div>` : ""}
      ${selectedChat === "Кэш" ? `<form id="cash-audit" class="audit-launch"><label>С <input name="start" type="date" value="${new Date().getFullYear()}-01-01" required></label><label>По <input name="end" type="date" value="${new Date().toLocaleDateString('sv-SE')}" required></label><button ${cashAuditRunning ? "disabled" : ""}>${cashAuditRunning ? "Кэш читает 1С…" : "Проверить счёт 51"}</button></form><p class="muted audit-note">Результат появится здесь. Сверка с банковской выпиской требует отдельного источника банка; отсутствие дебета само по себе не доказывает ошибку.</p>` : ""}
      <div class="chat-stream" aria-live="polite">${(agentChats[selectedChat] || []).map(m => `<article class="chat-message ${m.from === "user" ? "from-user" : "from-agent"}"><strong>${m.from === "user" ? "Вы" : selectedChat === "Команда" ? (m.author || "Команда") : selectedChat}</strong><p>${escapeHtml(m.text)}</p>${m.report ? auditReportHTML(m.report) : ""}</article>`).join("") || '<p class="muted">Напишите поручение. Здесь будут переписка, этапы проверки и результат.</p>'}</div>
      <form id="workspace-chat" data-agent="${selectedChat}" class="ledger-tools"><input name="message" required maxlength="4000" placeholder="${selectedChat === "Команда" ? "Написать в общий чат…" : "Написать сотруднику…"}" aria-label="Сообщение"><button>Отправить</button></form></section></section>`;
    renderAccount();
    return;
  }
  const page = ["team", "team-chat", "bank", "analytics", "settings", "connections", "connections-1c", "connections-sbis", "connections-diadoc", "connections-mail", "connections-openai", "connections-telegram", "regulations", "projects", "approvals", "neila", "neila-bank", "neila-cash", "neila-control", "neila-tasks", "neila-archive", "neila-history", "finance", "finance-chat", "marta", "marta-chat", "lev", "lev-chat", "rita", "rita-chat"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "home";
  document.querySelectorAll("nav a").forEach(link => {
    const neilaActive = page.startsWith("neila-") && link.hash === "#neila";
    if (link.hash === `#${page}` || neilaActive) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.querySelector(".settings-link")?.toggleAttribute("aria-current", ["settings", "connections", "connections-1c", "connections-sbis", "connections-diadoc", "connections-mail", "connections-openai", "connections-telegram", "regulations", "projects"].includes(page));
  document.body.classList.toggle("settings-mode", ["settings", "connections", "connections-1c", "connections-sbis", "connections-diadoc", "connections-mail", "connections-openai", "connections-telegram", "regulations", "projects"].includes(page));
  screen.innerHTML = page === "settings" ? settingsOverviewPage() : page === "bank" || page === "neila-bank" ? bankPage("51") : page === "neila-cash" ? bankPage("50") : page === "analytics" || page === "neila-control" ? analyticsPage() : page === "approvals" ? approvalsPage() : page === "neila-tasks" ? neilaTasksPage() : page === "neila-archive" ? neilaArchivePage() : page === "neila-history" ? neilaHistoryPage() : page === "neila" ? neilaHub() : page === "connections" ? connectionsPage() : page === "connections-1c" ? oneCConnectionPage() : page === "connections-sbis" ? edoConnectorPage("СБИС") : page === "connections-diadoc" ? edoConnectorPage("Диадок") : page === "connections-mail" ? mailConnectionPage() : page === "connections-openai" ? openAIConnectionPage() : page === "connections-telegram" ? telegramConnectionPage() : page === "regulations" ? regulationsPage() : page === "projects" ? projectsPage() : ["marta","lev","rita"].includes(page) ? agentWorkspaceChat(({marta:"Док",lev:"ЗУП",rita:"Тэкс"})[page]) : nonBank(page);
  renderAccount();
  if (page === "connections-mail" && ["localhost","127.0.0.1"].includes(location.hostname)) refreshMailStatus();
  if (page === "connections-openai" && ["localhost","127.0.0.1"].includes(location.hostname)) refreshOpenAIStatus();
  if (page === "connections-telegram" && ["localhost","127.0.0.1"].includes(location.hostname)) refreshTelegramStatus();
  if (page === "connections-sbis" && ["localhost","127.0.0.1"].includes(location.hostname)) {
    document.querySelector(".edo-integration-page>header")?.insertAdjacentHTML("afterend", '<section id="sbis-status-card" class="sbis-status-card pending"><span class="sbis-status-dot" aria-hidden="true"></span><div><h2 id="sbis-status-label">Проверяем статус…</h2><p id="sbis-status-time"></p><p id="sbis-status-detail"></p></div><button type="button" class="secondary" id="sbis-check-status">Проверить статус</button></section>');
  }
  if (["connections", "connections-sbis"].includes(page) && ["localhost","127.0.0.1"].includes(location.hostname)) refreshSbisStatus();
  if (["connections", "connections-diadoc"].includes(page) && ["localhost","127.0.0.1"].includes(location.hostname)) {
    refreshDiadocStatus().then(() => {
      const form = document.querySelector("#diadoc-form");
      if (form && diadocState.clientId) form.elements.clientId.value = diadocState.clientId;
    });
  }
  if (page === "connections-sbis" && ["localhost","127.0.0.1"].includes(location.hostname)) {
    fetch("/api/sbis/status", {cache:"no-store"}).then(r=>r.json()).then(state=>{
      const form=document.querySelector("#sbis-form");
      if (!form) return;
      form.elements.clientId.value=state.clientId || "";
      document.querySelector("#sbis-feedback").textContent=state.keysSaved ? `Ключи сохранены. ${state.status === "connected" ? "Последняя проверка прошла успешно." : "Нажмите «Подключить и проверить»."}` : "Ключи пока не сохранены.";
    }).catch(()=>{ const line=document.querySelector("#sbis-feedback"); if(line) line.textContent="Локальный сервис недоступен. Перезапустите локальное рабочее место."; });
  }
}

screen.addEventListener("change", event => {
  if (event.target.id === "mail-project") {
    const form=document.querySelector("#mail-form");
    form.elements.appPassword.value="";
    document.querySelector("#mail-feedback").textContent="Подключение этого проекта ещё не проверено.";
    refreshMailStatus();
  }
});

screen.addEventListener("submit", async event => {
  if (event.target.id === "telegram-form") {
    event.preventDefault();
    const form=event.target, line=form.querySelector("#telegram-feedback"), button=form.querySelector('button[type="submit"]');
    button.disabled=true; line.textContent="Проверяем бота…";
    try {
      const response=await fetch("/api/telegram/connect",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({token:form.elements.token.value.trim()})});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error||"Не удалось подключить Telegram.");
      form.elements.token.value="";
      line.textContent="Бот подключён. Привяжите ваш личный чат кнопкой ниже.";
      await refreshTelegramStatus();
    } catch(error) { line.textContent=error.message; }
    button.disabled=false; return;
  }
  if (event.target.id === "openai-form") {
    event.preventDefault();
    const form=event.target, line=form.querySelector("#openai-feedback"), button=form.querySelector('button[type="submit"]');
    button.disabled=true; line.textContent="Проверяем доступ к Заму…";
    try {
      const payload=Object.fromEntries(new FormData(form));
      const response=await fetch("/api/openai/connect", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось подключить OpenAI.");
      form.elements.apiKey.value="";
      line.textContent=`Зам найден: ${result.agentName}. Ключ сохранён в Связке ключей Mac.`;
      await refreshOpenAIStatus();
    } catch(error) { line.textContent=error.message; }
    button.disabled=false; return;
  }
  if (event.target.id === "mail-form") {
    event.preventDefault();
    const form=event.target, line=form.querySelector("#mail-feedback"), button=form.querySelector('button[type="submit"]');
    button.disabled=true; line.textContent="Проверяем доступ к почте…";
    try {
      const payload=Object.fromEntries(new FormData(form));
      const response=await fetch("/api/mail/connect", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось подключить почту.");
      form.elements.appPassword.value="";
      line.textContent="Почта подключена к выбранному проекту. Доступ к входящим подтверждён.";
      await refreshMailStatus();
    } catch(error) { line.textContent=error.message; }
    button.disabled=false; return;
  }
  if (event.target.id === "diadoc-form") {
    event.preventDefault();
    const form = event.target, line = form.querySelector("#diadoc-feedback"), button = form.querySelector('button[type="submit"]');
    button.disabled = true; line.textContent = "Проверяем доступ к Диадоку…";
    try {
      const payload = Object.fromEntries(new FormData(form));
      const response = await fetch("/api/diadoc/connect", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось подключить Диадок.");
      form.elements.clientSecret.value = ""; form.elements.refreshToken.value = "";
      line.textContent = "Диадок подключён. Ключи сохранены в Связке ключей Mac.";
      await refreshDiadocStatus();
    } catch (error) { line.textContent = error.message; }
    button.disabled = false; return;
  }
  if (event.target.id === "sbis-form") {
    event.preventDefault();
    const form=event.target;
    const line=form.querySelector("#sbis-feedback");
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true; line.textContent="Проверяем доступ к СБИС…";
    try {
      const payload=Object.fromEntries(new FormData(form)); payload.save=true;
      const response=await fetch("/api/sbis/connect", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
      const result=await response.json();
      if(!response.ok) throw new Error(result.error || "Не удалось подключить СБИС.");
      form.elements.appSecret.value=""; form.elements.serviceKey.value="";
      line.textContent="СБИС подключён. Ключи сохранены в Связке ключей Mac. Теперь можно прочитать список документов.";
      await refreshSbisStatus();
    } catch(error) { line.textContent=error.message; }
    button.disabled=false; return;
  }
  if (event.target.id === "project-create-form") {
    event.preventDefault();
    const data = new FormData(event.target);
    const projects = readClientProjects();
    projects.push({id:crypto.randomUUID(), name:String(data.get("projectName")).trim(), email:String(data.get("clientEmail")).trim(), agents:[], integrations:[]});
    localStorage.setItem(clientProjectsKey, JSON.stringify(projects));
    expandedClientProjectId = projects.at(-1).id;
    render();
    return;
  }
  if (event.target.id === "cash-audit") {
    event.preventDefault();
    const data = new FormData(event.target);
    await runCashAudit(data.get("start"), data.get("end"));
    return;
  }
  if (event.target.id === "workspace-chat") {
    event.preventDefault();
    const agent = event.target.dataset.agent;
    const message = new FormData(event.target).get("message").trim();
    if (!message) return;
    if (["Зам","Нейла","Команда"].includes(agent)) {
      await sendAiChat(agent,message);
      return;
    }
    if (agent === "Команда") {
      agentChats.Команда = [...(agentChats.Команда || []), {from:"user", text:message}];
      saveAgentChats();
      logActivity(`Сообщение в общем чате: ${message}`);
      render();
      return;
    }
    agentChats[agent] = [...(agentChats[agent] || []), {from:"user", text:message}];
    saveAgentChats();
    saveTasks([{id:crypto.randomUUID(),recipient:agent,text:message,status:"new",createdAt:new Date().toISOString()}, ...tasks]);
    agentChats[agent].push({from:"agent",text: agent === "Кэш" ? "Поручение сохранено. Выберите период и нажмите «Проверить счёт 51». Эта кнопка запускает проверку документов; свободный диалог с ИИ ещё не подключён." : "Поручение сохранено. Исполнитель этого агента ещё не подключён; задача ожидает запуска."});
    saveAgentChats();
    render();
    return;
  }
  if (event.target.id === "agent-chat-form") {
    event.preventDefault();
    const form = event.target;
    const agent = form.dataset.agent;
    const message = new FormData(form).get("message").trim();
    if (!message) return;
    if (["Зам","Нейла","Команда"].includes(agent)) {
      await sendAiChat(agent,message);
      return;
    }
    const profile = agentProfiles[agent];
    const response = agent === "Команда"
      ? "Марта: проверю первичные документы и ЭДО. Лев: после ответа Марты сверю влияние на 60/62. Рита: отмечу последствия для 68 и отчётности. Нейла: проверю связанные движения банка и кассы."
      : agent === "Нейла"
        ? "Поручение сохранено, но исполнитель Нейлы пока не подключён: расчёт не выполнялся и данные компании ещё не читались. Для запуска нужно выбрать организацию, период, управленческий отчёт и источник данных. После чтения здесь появятся этапы и проверяемый результат."
        : `${agent}: приняла. Проверю: ${profile.checks.slice(0, 2).join("; ")}. Если обнаружу исключение, зафиксирую причину, передам её нужному сотруднику и верну результат в этот чат.`;
    agentChats[agent] = [...(agentChats[agent] || []), {from: "user", text: message}, {from: "agent", author: agent === "Команда" ? "Команда ОПОРЫ" : agent, text: response}];
    saveAgentChats();
    logActivity(`${agent} получила поручение в рабочем чате: ${message}`);
    render();
    return;
  }
  if (event.target.id !== "connection-form") return;
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  connectionFeedback = "Проверяем доступ к OData…";
  form.querySelector(".connection-feedback").textContent = connectionFeedback;
  const data = Object.fromEntries(new FormData(form));
  const preview = event.submitter?.value === "preview";
  try {
    const response = await fetch(preview ? "/api/1c/bank-preview" : "/api/1c/test", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Не удалось проверить подключение.");
    if (preview) {
      const additions = (result.operations || []).map(operationFrom1C).filter(Boolean).map(Bank.classify);
      if (!additions.length) throw new Error("1С не вернула подходящих банковских операций для теста.");
      save([...operations, ...additions]);
      feedback = `Нейла прочитала ${additions.length} операций из 1С. Ничего в базе не изменено.`;
      connectionFeedback = "Тест Нейлы завершён. Откройте рабочее место банка, чтобы посмотреть решения.";
      await refreshConnectionStatus();
      location.hash = "bank";
      return;
    }
    const resources = [...(result.bankDocuments || []), ...(result.cashDocuments || [])];
    const documents = resources.length
      ? ` Найдены ресурсы банка и кассы: ${resources.join(", ")}.`
      : " Соединение работает, ресурсы банка и кассы пока не открыты в составе OData.";
    connectionFeedback = `Подключение работает. Доступно объектов: ${result.entityCount}.${documents}`;
    await refreshConnectionStatus();
  } catch (error) {
    connectionFeedback = error.message;
    connectionState = {...connectionState, status: "error", error: connectionFeedback};
  }
  if (location.hash === "connections") {
    form.querySelector('input[name="password"]').value = "";
    form.querySelector(".connection-feedback").textContent = connectionFeedback;
  }
  button.disabled = false;
});

function operationFrom1C(operation) {
  const rawDate = String(operation.date || "");
  const timestamp = rawDate.match(/\/Date\((-?\d+)/);
  const date = timestamp
    ? new Date(Number(timestamp[1])).toISOString().slice(0, 10)
    : rawDate.slice(0, 10);
  const rawAmount = String(operation.amount || "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(rawAmount) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return {
    date,
    kopecks: Math.round(Number(rawAmount) * 100),
    direction: operation.direction,
    counterparty: operation.counterparty || "Контрагент не указан",
    purpose: operation.purpose || `Документ 1С № ${operation.number || "без номера"}`,
    reference: `1С:${operation.number || ""}:${date}`,
    origin: `1С: ${operation.title || (operation.direction === "in" ? "Поступление на расчётный счёт" : "Списание с расчётного счёта")}`,
    account: operation.account === "50" ? "50" : "51",
  };
}

async function importStatement(read, origin = "Загруженная выписка") {
  const initialPage = location.hash;
  const upload = screen.querySelector("#upload");
  const demo = screen.querySelector("#demo");
  upload.disabled = demo.disabled = true;
  try {
    const rows = Bank.parse(await read());
    const known = new Map();
    const seen = new Map();
    for (const row of operations) {
      const key = identity(row);
      known.set(key, (known.get(key) || 0) + 1);
    }
    const additions = rows.filter(row => {
      const key = identity(row);
      const count = (seen.get(key) || 0) + 1;
      seen.set(key, count);
      return count > (known.get(key) || 0);
    }).map(row => Bank.classify({...row, origin}));
    if (additions.length) save([...operations, ...additions]);
    feedback = `Добавлено операций: ${additions.length}. Уже в списке: ${rows.length - additions.length}.`;
    filter = "all";
  } catch (error) {
    feedback = error.name === "QuotaExceededError" || error.name === "SecurityError"
      ? "Браузер не смог сохранить выписку."
      : `Не удалось загрузить выписку. ${error.message}`;
  }
  if (location.hash === initialPage) render();
}

function openItem(index) {
  selected = index;
  const row = operations[index];
  document.querySelector("#details").innerHTML = `
    <p class="detail-amount">${amount(row)}</p>
    <p><strong>${escapeHtml(row.counterparty || "Контрагент не указан")}</strong> · ${formatDate(row.date)}</p>
    <p class="purpose">${escapeHtml(row.purpose || "Назначение не указано")}</p>
    <p>${badge(row.status)} ${row.score === null ? "" : `<span class="muted">Уверенность ${row.score}%</span>`}</p>
    <p class="muted">${escapeHtml(row.reason)}</p><p id="review-error" role="status"></p>`;
  category.innerHTML = '<option value="">Выберите категорию</option>' +
    Bank.categories.map(name => `<option>${escapeHtml(name)}</option>`).join("");
  category.value = row.category;
  dialog.showModal();
}

function openTaskComposer(recipient) {
  taskRecipient = recipient;
  voiceUrl = "";
  document.querySelector("#task-recipient").textContent = `Получатель: ${recipient}`;
  document.querySelector("#task-text").value = "";
  document.querySelector("#voice-preview").hidden = true;
  document.querySelector("#voice-status").textContent = "";
  document.querySelector("#record-voice").textContent = "● Записать голосовое";
  taskDialog.showModal();
}

async function toggleVoiceRecording() {
  const button = document.querySelector("#record-voice");
  const status = document.querySelector("#voice-status");
  if (voiceRecorder?.state === "recording") {
    voiceRecorder.stop();
    button.disabled = true;
    status.textContent = "Сохраняем запись…";
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({audio: true});
    voiceChunks = [];
    voiceRecorder = new MediaRecorder(stream);
    voiceRecorder.addEventListener("dataavailable", event => { if (event.data.size) voiceChunks.push(event.data); });
    voiceRecorder.addEventListener("stop", () => {
      const blob = new Blob(voiceChunks, {type: voiceRecorder.mimeType || "audio/webm"});
      voiceUrl = URL.createObjectURL(blob);
      const player = document.querySelector("#voice-preview");
      player.src = voiceUrl;
      player.hidden = false;
      status.textContent = "Голосовое прикреплено к задаче в этом рабочем месте.";
      button.disabled = false;
      button.textContent = "● Перезаписать голосовое";
      stream.getTracks().forEach(track => track.stop());
    });
    voiceRecorder.start();
    button.textContent = "■ Остановить запись";
    status.textContent = "Идёт запись…";
  } catch {
    status.textContent = "Не удалось включить микрофон. Проверьте разрешение браузера.";
  }
}

screen.addEventListener("click", event => {
  if (event.target.closest("#telegram-check")) {
    const button=event.target.closest("#telegram-check"); button.disabled=true;
    fetch("/api/telegram/check",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})
      .then(async response=>{const result=await response.json();if(!response.ok)throw new Error(result.error||"Проверка не удалась.");await refreshTelegramStatus();})
      .catch(error=>{const line=document.querySelector("#telegram-feedback");if(line)line.textContent=error.message;})
      .finally(()=>{button.disabled=false;});
    return;
  }
  if (event.target.closest("#openai-check-status")) {
    const button=event.target.closest("#openai-check-status"), form=document.querySelector("#openai-form");
    button.disabled=true;
    fetch("/api/openai/check", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({agentId:form.elements.agentId.value})})
      .then(async response=>{ const result=await response.json(); if(!response.ok) throw new Error(result.error); document.querySelector("#openai-feedback").textContent="Доступ к Заму подтверждён."; })
      .catch(error=>{ document.querySelector("#openai-feedback").textContent=error.message; })
      .finally(async()=>{ await refreshOpenAIStatus(); button.disabled=false; });
    return;
  }
  if (event.target.closest("#mail-check-status")) {
    const button=event.target.closest("#mail-check-status"), form=document.querySelector("#mail-form");
    button.disabled=true;
    fetch("/api/mail/check", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({projectId:form.elements.projectId.value})})
      .then(async response=>{ const result=await response.json(); if(!response.ok) throw new Error(result.error); document.querySelector("#mail-feedback").textContent="Подключение работает."; })
      .catch(error=>{ document.querySelector("#mail-feedback").textContent=error.message; })
      .finally(async()=>{ await refreshMailStatus(); button.disabled=false; });
    return;
  }
  if (event.target.closest("#diadoc-check-status")) {
    const button = event.target.closest("#diadoc-check-status");
    button.disabled = true;
    fetch("/api/diadoc/check", {method:"POST", headers:{"Content-Type":"application/json"}, body:"{}"})
      .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error); return refreshDiadocStatus(); })
      .catch(error => { const line = document.querySelector("#diadoc-feedback"); if (line) line.textContent = error.message; refreshDiadocStatus(); })
      .finally(() => { button.disabled = false; });
    return;
  }
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "sbis-check-status") {
    button.disabled = true;
    const detail = document.querySelector("#sbis-status-detail");
    if (detail) detail.textContent = "Проверяем авторизацию и чтение документов…";
    fetch("/api/sbis/check", {method:"POST", headers:{"Content-Type":"application/json"}, body:"{}"})
      .then(async response => { const result=await response.json(); if(!response.ok) throw new Error(result.error || "Проверка не прошла."); })
      .catch(error => { const line=document.querySelector("#sbis-feedback"); if(line) line.textContent=error.message; })
      .finally(async () => { await refreshSbisStatus(); button.disabled=false; });
    return;
  }
  if (button.id === "sbis-load-documents") {
    const target=document.querySelector("#sbis-documents");
    button.disabled=true; target.textContent="Читаем документы СБИС…";
    Promise.all(["ДокОтгрВх","ДокОтгрИсх","СчетВх","СчетИсх","АктСверкиДок"].map(async type=>{
      const direction=type.endsWith("Исх") ? "Исходящий" : "Входящий";
      const response=await fetch("/api/sbis/documents", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type,direction})});
      const data=await response.json(); if(!response.ok) throw new Error(data.error || "Не удалось прочитать документы.");
      return data.documents || [];
    })).then(groups=>{
      const documents=groups.flat().sort((a,b)=>{ const date=s=>s.split(".").reverse().join(""); return date(b.Дата).localeCompare(date(a.Дата)); }).slice(0,40);
      target.innerHTML=documents.length ? documents.map(item=>`<div class="sbis-document"><strong>${escapeHtml(item.Название || item.Тип)} № ${escapeHtml(item.Номер)}</strong><span>${escapeHtml(item.Дата)} · ${escapeHtml(item.Направление)} · ${escapeHtml(item.Сумма)}</span></div>`).join("") : "Документов по выбранным типам пока нет.";
    }).catch(error=>{target.textContent=error.message;}).finally(()=>{button.disabled=false;});
    return;
  }
  if (button.dataset.projectView) {
    const project = readClientProjects().find(item => item.id === button.dataset.projectView);
    const routes = {"Кэш":"neila","Нейла":"finance","Док":"marta","ЗУП":"lev","Тэкс":"rita"};
    const firstAgent = project?.agents?.find(name => routes[name]);
    if (!project || !firstAgent) { feedback = "Сначала подключите проекту хотя бы одного агента."; render(); return; }
    localStorage.setItem("opora-accounting:selected-client:v1", project.id);
    localStorage.setItem("opora-accounting:workspace-mode:v1", "client");
    location.hash = routes[firstAgent];
    return;
  }
  if (button.id === "project-view-back") { clientPreviewProjectId = null; location.hash = "projects"; return; }
  if (button.dataset.projectSettings) { expandedClientProjectId = expandedClientProjectId === button.dataset.projectSettings ? null : button.dataset.projectSettings; render(); return; }
  if (button.id === "upload") screen.querySelector("#file").click();
  if (button.id === "demo") importStatement(async () => {
    const response = await fetch("examples/vypiska.csv");
    if (!response.ok) throw new Error("Демонстрационный файл недоступен.");
    return response.arrayBuffer();
  }, "Демонстрационная выписка");
  if (button.id === "reconcile") reconcileWith1C(button);
  if (button.id === "load-1c-months") loadMonthlyControl(button);
  if (button.dataset.startTask) startNeilaTask(button.dataset.startTask, button.dataset.routine);
  if (button.dataset.openResult) archiveTaskAfterReview(button.dataset.openResult);
  if (button.dataset.taskFor) openTaskComposer(button.dataset.taskFor);
  if (button.dataset.filter) {
    filter = button.dataset.filter;
    render();
    screen.querySelector(`[data-filter="${filter}"]`).focus();
  }
  if (button.dataset.review !== undefined) openItem(Number(button.dataset.review));
  if (button.id === "approve-actions") {
    const approved = [...screen.querySelectorAll(".approval-select:checked")].map(input => Number(input.dataset.approval));
    if (!approved.length) return;
    save(operations.map((row, index) => approved.includes(index) ? {...row, approval: "approved", approvedAt: new Date().toISOString()} : row));
    logActivity(`Нейла: бухгалтер согласовал ${approved.length} действий. Проведение в 1С ожидает включения контура записи.`, "info", oneCLink());
    feedback = `Согласовано действий: ${approved.length}.`;
    render();
  }
  if (button.id === "clear-selection") { selectedRows.clear(); render(); }
  if (button.id === "clear-period") { selectedPeriod = ""; render(); }
});


screen.addEventListener("change", event => {
  const agentBox = event.target.closest("[data-client-agent]");
  const integrationBox = event.target.closest("[data-client-integration]");
  if (!agentBox && !integrationBox) return;
  const projectId = (agentBox || integrationBox).dataset.clientAgent || (agentBox || integrationBox).dataset.clientIntegration;
  const projects = readClientProjects().map(project => {
    if (project.id !== projectId) return project;
    if (agentBox) {
      const agents = new Set(project.agents);
      agentBox.checked ? agents.add(agentBox.value) : agents.delete(agentBox.value);
      return {...project, agents:[...agents]};
    }
    const integrations = new Set(project.integrations);
    integrationBox.checked ? integrations.add(integrationBox.value) : integrations.delete(integrationBox.value);
    return {...project, integrations:[...integrations]};
  });
  localStorage.setItem(clientProjectsKey, JSON.stringify(projects));
  render();
});

async function reconcileWith1C(button) {
  if (!operations.length) return;
  const selectedOperations = selectedRows.size
    ? [...selectedRows].sort((a, b) => a - b).map(index => operations[index])
    : operations;
  button.disabled = true;
  agentActivity.Нейла = "working";
  logActivity(`Нейла начала сверку ${selectedOperations.length} операций с 1С.`);
  feedback = `Сверяем с документами 1С: ${selectedOperations.length} операций…`;
  render();
  try {
    const response = await fetch("/api/1c/reconcile", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({operations: selectedOperations.map(row => ({
        reference: row.reference,
        date: row.date,
        direction: row.direction,
        kopecks: row.kopecks,
      }))}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Не удалось выполнить сверку.");
    const matches = new Map((result.results || []).map(item => [String(item.reference || ""), item]));
    let foundCount = 0;
    save(operations.map(row => {
      const match = matches.get(String(row.reference || ""));
      if (!match) return row;
      if (match.state === "matched") foundCount++;
      return {...row, syncState: match.state, syncDocumentNumber: match.documentNumber || ""};
    }));
    feedback = `Сверка завершена: совпало с документами 1С — ${foundCount}; не найдено — ${selectedOperations.length - foundCount}.`;
    logActivity(`Нейла завершила сверку с 1С: совпало ${foundCount}, не найдено ${selectedOperations.length - foundCount}.`);
  } catch (error) {
    feedback = error.message;
    logActivity(`Ошибка Нейлы при сверке с 1С: ${feedback}`, "error");
  }
  agentActivity.Нейла = "idle";
  render();
}

async function loadMonthlyControl(button) {
  if (button) button.disabled = true;
  agentActivity.Нейла = "working";
  logActivity("Нейла: открыла контур 1С и начала чтение банковских и кассовых документов.", "info", oneCLink());
  feedback = "Загружаем банковские и кассовые документы из 1С…";
  render();
  try {
    const start = selectedPeriod ? `${selectedPeriod}-01` : "";
    const [year, month] = selectedPeriod ? selectedPeriod.split("-").map(Number) : [];
    const end = selectedPeriod ? `${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, "0")}-01` : "";
    const response = await fetch("/api/1c/monthly-preview", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({start, end})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Не удалось загрузить документы 1С.");
    const additions = (result.operations || []).map(operationFrom1C).filter(Boolean).map(Bank.classify);
    const unique = new Map(operations.map(row => [identity(row), row]));
    additions.forEach(row => unique.set(identity(row), row));
    save([...unique.values()]);
    feedback = `Из 1С загружено для контроля: ${additions.length} документов. Ничего в 1С не изменено.`;
    logActivity(`Нейла: прочитала из 1С ${additions.length} документов для контроля 50 / 51. В 1С ничего не изменено.`, "info", oneCLink());
    return {ok: true, count: additions.length, latestBankDate: additions.filter(item => item.account === "51").map(item => item.date).sort().at(-1) || ""};
  } catch (error) {
    feedback = error.message;
    logActivity(`Ошибка Нейлы при загрузке из 1С: ${feedback}`, "error");
    return {ok: false, error: feedback};
  }
  agentActivity.Нейла = "idle";
  render();
}

async function startNeilaTask(taskId, routine) {
  const task = tasks.find(item => item.id === taskId);
  if (task?.recipient === "Нейла") {
    const result = "Не запущено: модуль управленческого расчёта ещё не подключён. Нейла не читала данные и не формировала отчёт.";
    saveTasks(tasks.map(item => item.id === taskId ? {...item, status: "error", result} : item));
    agentChats.Нейла = [...(agentChats.Нейла || []), {from: "agent", text: `${result} Для пилота нужны компания, период, отчёт и источник данных.`}];
    saveAgentChats();
    logActivity(`Нейла: задача не запущена — отсутствует контур управленческого расчёта. ${task.text}`, "error");
    render();
    return;
  }
  if (task) {
    saveTasks(tasks.map(item => item.id === taskId ? {...item, status: "working", startedAt: new Date().toISOString()} : item));
    logActivity(`Нейла начала задачу: ${task.text}`, "info", oneCLink());
  } else {
    logActivity(`Нейла запустила ежедневный регламент: ${routine === "daily-0" ? "загрузка и сверка выписки" : routine === "daily-1" ? "контроль 50 / 51" : "разбор исключений"}.`, "info", oneCLink());
  }
  agentActivity.Нейла = "working";
  render();
  // Первый регламент уже выполняет безопасное действие: читает документы
  // по OData и не создаёт и не изменяет записи в 1С.
  let outcome;
  if (routine === "daily-0" || task) {
    outcome = await loadMonthlyControl(null);
  } else {
    feedback = "Задача запущена. Нейла готовит контроль ОСВ 50 / 51; результаты появятся после подключения регистра бухгалтерии.";
    logActivity("Нейла зафиксировала задачу контроля ОСВ 50 / 51. Ожидается подключение регистра бухгалтерии 1С.", "info", oneCLink());
    agentActivity.Нейла = "idle";
  }
  if (task) {
    const coverage = outcome?.latestBankDate ? `Банк загружен до ${formatDate(outcome.latestBankDate)}.` : "Банковские документы за доступный период не найдены. Проверьте загрузку выписки в 1С.";
    const result = outcome?.ok
      ? `${coverage} Нейла прочитала ${outcome.count} документов из 1С; документы в 1С не изменялись.`
      : `Поручение не выполнено: ${outcome?.error || "не удалось получить данные из 1С"}.`;
    saveTasks(tasks.map(item => item.id === taskId ? {...item, status: outcome?.ok ? "completed" : "new", completedAt: outcome?.ok ? new Date().toISOString() : "", result, resultLink: oneCLink()} : item));
    logActivity(outcome?.ok ? `Нейла завершила задачу: ${task.text}. ${result}` : `Нейла не завершила задачу: ${task.text}. ${result}`, outcome?.ok ? "info" : "error", oneCLink());
  }
  render();
}

function archiveTaskAfterReview(taskId) {
  const task = tasks.find(item => item.id === taskId);
  if (!task) return;
  saveTasks(tasks.map(item => item.id === taskId ? {...item, status: "archived", viewedAt: new Date().toISOString()} : item));
  logActivity(`Результат поручения просмотрен и перенесён в архив: ${task.text}`);
  location.hash = "neila-archive";
}

window.addEventListener("opora-auth", event => {
  signedInUser = event.detail?.user || null;
  window.oporaRole = signedInUser?.role || "";
  authError = event.detail?.error || "";
  authMessage = event.detail?.message || "";
  renderAccount();
  render();
});
document.addEventListener("submit", async event => {
  if (event.target.id !== "auth-email-form") return;
  event.preventDefault();
  authEmail = event.target.elements.email.value.trim();
  const password = event.target.elements.password.value;
  if (authSending) return;
  if (!window.NeilaAuth?.password) {
    authError = "Служба входа ещё загружается. Подождите немного и повторите.";
    authMessage = "";
    renderAuthGate();
    return;
  }
  authSending = true; authError = ""; authMessage = "";
  renderAuthGate();
  try { await window.NeilaAuth.password(authEmail, password); }
  catch (error) { console.error("Ошибка формы входа:", error); authError = "Не удалось отправить запрос из приложения. Обновите страницу и повторите попытку."; }
  finally { authSending = false; renderAuthGate(); }
});
document.addEventListener("click", async event => {
  if (event.target.id !== "auth-reset-password") return;
  const address = document.querySelector("#auth-email")?.value.trim();
  if (!address) { authError = "Сначала введите почту."; renderAuthGate(); return; }
  authEmail = address;
  await window.NeilaAuth?.resetPassword(address);
});

document.querySelector(".sidebar").addEventListener("click", event => {
  if (event.target.closest("#sign-out")) window.NeilaAuth?.signOut();
});

screen.addEventListener("change", event => {
  if (event.target.id === "select-visible") {
    const visible = [...screen.querySelectorAll(".row-select")].map(input => Number(input.dataset.select));
    visible.forEach(index => event.target.checked ? selectedRows.add(index) : selectedRows.delete(index));
    render();
    return;
  }
  if (event.target.matches(".row-select")) {
    const index = Number(event.target.dataset.select);
    event.target.checked ? selectedRows.add(index) : selectedRows.delete(index);
    const count = screen.querySelector(".ledger-tools span");
    if (count) count.textContent = selectedRows.size ? `Выбрано: ${selectedRows.size}` : "";
    return;
  }
  const file = event.target.id === "file" && event.target.files[0];
  if (!file) return;
  importStatement(() => {
    if (file.size > 10 * 1024 * 1024) throw new Error("Максимальный размер файла — 10 МБ.");
    return file.arrayBuffer();
  }, `Выписка: ${file.name}`);
});

screen.addEventListener("input", event => {
  if (event.target.id !== "operation-search") return;
  query = event.target.value;
  render();
  screen.querySelector("#operation-search")?.focus();
});

screen.addEventListener("change", event => {
  if (event.target.matches(".approval-select")) {
    const selected = screen.querySelectorAll(".approval-select:checked").length;
    const button = screen.querySelector("#approve-actions");
    if (button) button.disabled = !selected;
    const label = screen.querySelector("#approval-count");
    if (label) label.textContent = selected ? `Выбрано: ${selected}` : "Выберите действия";
    return;
  }
  if (event.target.id !== "period") return;
  selectedPeriod = event.target.value;
  render();
});

document.querySelector("#close").addEventListener("click", () => dialog.close());
document.querySelector("#close-task").addEventListener("click", () => taskDialog.close());
document.querySelector("#record-voice").addEventListener("click", toggleVoiceRecording);
document.querySelector("#task-form").addEventListener("submit", event => {
  event.preventDefault();
  const text = document.querySelector("#task-text").value.trim();
  if (!text || !taskRecipient) return;
  saveTasks([{id: crypto.randomUUID(), recipient: taskRecipient, text, hasVoice: Boolean(voiceUrl), status: "new", createdAt: new Date().toISOString()}, ...tasks]);
  logActivity(`Новая задача для ${taskRecipient}: ${text}`);
  feedback = `Задача для ${taskRecipient} добавлена в очередь.${voiceUrl ? " Голосовое прикреплено в текущем рабочем месте." : ""}`;
  taskDialog.close();
  render();
});
document.querySelector("#review-form").addEventListener("submit", event => {
  event.preventDefault();
  try {
    save(operations.map((row, index) => index === selected
      ? {...row, category: category.value, score: null, status: "confirmed", source: "Подтверждено бухгалтером", reason: "Категория подтверждена бухгалтером."}
      : row));
  } catch {
    document.querySelector("#review-error").textContent = "Браузер не смог сохранить решение.";
    return;
  }
  dialog.close();
  feedback = "Решение сохранено.";
  render();
  (screen.querySelector(`[data-review="${selected}"]`) || screen.querySelector('[data-filter="queue"]')).focus();
});

window.addEventListener("hashchange", () => {
  if (dialog.open) dialog.close();
  render();
  screen.focus();
});
document.addEventListener("click", event => {
  if (event.target.closest("[data-account-sign-out]")) window.NeilaAuth?.signOut();
});
renderAccount();
restoreLegacyTaskResults();
render();
refreshConnectionStatus();

restoreCashReport();
// Poll the service's recorded heartbeat; only the backend contacts 1C hourly.
setInterval(() => { if (!document.querySelector('#workspace-chat input:focus')) refreshConnectionStatus(); }, 60000);
setInterval(() => { if (location.hash==="#connections-telegram") refreshTelegramStatus(); }, 5000);
