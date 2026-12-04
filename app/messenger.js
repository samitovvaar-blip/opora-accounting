(() => {
  "use strict";

  const projectKey = "opora-accounting:project-agents:v1";
  const clientProjectsKey = "opora-accounting:client-projects:v1";
  const workspaceModeKey = "opora-accounting:workspace-mode:v1";
  const selectedClientKey = "opora-accounting:selected-client:v1";
  const workspaceMode = () => window.oporaRole !== "admin" || localStorage.getItem(workspaceModeKey) === "client" ? "client" : "admin";
  const selectedClient = () => { try { const list=JSON.parse(localStorage.getItem(clientProjectsKey)||"[]"); return list.find(item=>item.id===localStorage.getItem(selectedClientKey)) || null; } catch { return null; } };
  const agentRoutes = {"Кэш":"neila","Нейла":"finance","Док":"marta","ЗУП":"lev","Тэкс":"rita"};
  const agents = [
    ["Кэш", "Банк, касса и деньги", "#neila"],
    ["Нейла", "Управленческий учёт", "#finance"],
    ["Док", "Первичные документы", "#marta"],
    ["ЗУП", "Зарплата и кадры", "#lev"],
    ["Тэкс", "Налоги и отчётность", "#rita"],
  ];
  const escape = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  let currentChatFilter = "all";
  let currentChatFolder = "Команда";
  const avatarFor = name => document.querySelector(`.sidebar nav a[data-agent="${name}"] .agent-avatar`)?.outerHTML || `<div class="avatar-placeholder">${name.slice(0,1)}</div>`;
  const readSetup = () => {
    try { return JSON.parse(localStorage.getItem(projectKey)) || {agents: agents.map(a => a[0]), oneCAgents: []}; }
    catch { return {agents: agents.map(a => a[0]), oneCAgents: []}; }
  };
  const routeAgent = () => {
    const map = {home:"Зам",neila:"Кэш","neila-chat":"Кэш",marta:"Док","marta-chat":"Док",finance:"Нейла","finance-chat":"Нейла",lev:"ЗУП","lev-chat":"ЗУП",rita:"Тэкс","rita-chat":"Тэкс","team-chat":"Команда"};
    return map[location.hash.slice(1) || "home"] || "";
  };
  const createMenu = () => {
    let menu = document.querySelector("#messenger-menu");
    if (!menu) {
      menu = document.createElement("dialog");
      menu.id = "messenger-menu";
      menu.className = "messenger-menu";
      menu.setAttribute("aria-label", "Меню приложения");
      document.body.append(menu);
    }
    const clientMode = workspaceMode() === "client";
    const icon = {
      account: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M5.6 18.4l2.1-2.1m8.6-8.6 2.1-2.1"/></svg>',
      rules: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h8M8 18h5"/></svg>',
      projects: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="15" height="15" rx="1"/><path d="M16 2H2v14"/></svg>',
      integrations: '<svg viewBox="0 0 24 24"><path d="M18.5 7A8 8 0 1 0 20 15M18.5 7V2m0 5h-5"/></svg>'
    };
    const row=(href,symbol,tone,title,detail)=>'<a class="settings-ios-row" href="'+href+'"><span class="settings-ios-icon '+tone+'" aria-hidden="true">'+icon[symbol]+'</span><span class="settings-ios-copy"><strong>'+title+'</strong><small>'+detail+'</small></span><span class="settings-ios-chevron" aria-hidden="true">›</span></a>';
    menu.innerHTML = '<div class="messenger-menu-head"><strong>Меню</strong><button type="button" class="icon-button menu-close" data-close-menu aria-label="Закрыть меню">×</button></div>'
      + (clientMode ? '<nav class="messenger-menu-links" aria-label="Настройки приложения"><section class="settings-ios-group">'+row("#settings","account","blue","Настройки","Рабочий аккаунт")+'</section></nav>'+(window.oporaRole==="admin"?'<button type="button" class="secondary menu-return-admin" data-view-mode="admin">Вернуться в админ</button>':'')
      : '<nav class="messenger-menu-links" aria-label="Настройки приложения"><section class="settings-ios-group">'
        +row("#settings","account","blue","Настройки","Рабочий аккаунт")
        +row("#regulations","rules","blue","Регламенты и агенты","Правила команды")
        +'</section><section class="settings-ios-group">'
        +row("#projects","projects","orange","Проекты","Кабинеты клиентов")
        +row("#connections","integrations","blue","Интеграции","1С · ЭДО · Telegram")+'</section></nav>')
      +'<div id="messenger-account" class="account"></div>';
    const source=document.querySelector("#account");
    if(source) menu.querySelector("#messenger-account").innerHTML=source.innerHTML;
    return menu;
  };

  function makeChatList(shell, selected) {
    if (shell.querySelector(".chat-list")) return;
    const project = readSetup();
    const navItems = [...document.querySelectorAll(".sidebar nav a[data-agent]")];
    const clientMode = workspaceMode() === "client";
    const client = clientMode ? selectedClient() : null;
    const allowedAgents = clientMode ? (client?.agents || []) : null;
    currentChatFolder = clientMode ? (selected === "Нейла" ? "Команда" : "Бухгалтерия") : "Команда";
    const groups = clientMode ? [
      {title:"Команда", rows: allowedAgents.includes("Нейла") ? [{name:"Нейла",label:"Нейла",role:"Управленческий учёт",href:"#finance",kind:"primary"}] : []},
      {title:"Бухгалтерия", rows: agents.filter(([name]) => name !== "Нейла" && allowedAgents.includes(name)).map(([name, role, href]) => ({name,label:name,role,href,kind:"accounting"}))}
    ] : [
      {title:"Команда", rows:[
        {name:"Команда", label:"Общий чат", role:"Общий чат", href:"#team-chat", kind:"common", avatar:"Зам"},
        {name:"Зам", label:"Зам", role:"Руководитель бухгалтерии", href:"#home", kind:"primary"},
        {name:"Нейла", label:"Нейла", role:"Управленческий учёт", href:"#finance", kind:"primary"},
      ]},
      {title:"Бухгалтерия", rows:agents.filter(([name]) => name !== "Нейла").map(([name, role, href]) => ({name, label:name, role, href, kind:"accounting"}))}
    ];

    const list = document.createElement("aside");
    list.className = "chat-list card";
    list.setAttribute("aria-label", "Список чатов");
    const groupsHTML = groups.map(group => `<section class="chat-group" data-chat-folder="${escape(group.title)}"><h2 class="chat-group-title">${escape(group.title)}</h2>${group.rows.map(row => {
      const source = navItems.find(a => a.dataset.agent === (row.avatar || row.name));
      const avatar = row.name === "Команда" ? `<span class="common-chat-icon" aria-hidden="true"><span class="mark spiral"><i></i><i></i><i></i></span></span>` : source?.querySelector(".agent-avatar")?.outerHTML || `<span class="agent-avatar list-avatar"><span>${escape(row.label.slice(0,1))}</span></span>`;
      const enabled = clientMode ? allowedAgents.includes(row.name) : ["Команда","Зам"].includes(row.name) || project.agents.includes(row.name);
      const status = row.name === "Команда" ? "Общий чат и важные события" : row.name !== "Зам" && !enabled ? "Не включён в проект" : source?.querySelector(".nav-status")?.textContent || (row.name === "Зам" ? "Обзор команды" : "Почти готово");
      return `<a class="chat-list-row ${selected === row.name ? "selected" : ""} ${enabled ? "" : "not-in-project"}" data-chat-name="${escape(row.name)}" data-chat-kind="${row.kind}" href="${row.href}">${avatar}<span class="chat-list-copy"><strong>${escape(row.label)}</strong><small>${escape(row.role)}</small><span class="chat-preview">${escape(status)}</span></span><span class="chat-list-meta"><i class="status-dot ${row.name === "Зам" || enabled && /готов|работает/i.test(status) ? "ready" : "building"}" title="${escape(status)}"></i></span></a>`;
    }).join("")}</section>`).join("");
    list.innerHTML = `<header class="chat-list-head"><a class="brand" href="#home"><span class="mark spiral" aria-hidden="true"><i></i><i></i><i></i></span><span>ИИ<small>Бухгалтерия</small></span></a><div class="chat-head-actions"><div class="workspace-toggle" role="group" aria-label="Режим кабинета"><button type="button" data-view-mode="admin" aria-pressed="${!clientMode}">Админ</button><button type="button" data-view-mode="client" aria-pressed="${clientMode}">Клиент</button></div><button type="button" class="icon-button" data-menu-open aria-label="Открыть меню"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div></header><nav class="chat-folder-tabs" aria-label="Папки чатов" role="tablist">${groups.map((group,index) => `<button type="button" class="chat-folder-tab" role="tab" aria-selected="${index === 0}" data-chat-folder-select="${escape(group.title)}">${escape(group.title)}</button>`).join("")}</nav><div class="chat-list-scroll">${groupsHTML}</div>`;
    shell.prepend(list);
    applyChatFilters();
  }

  function injectProjectSetup(screen) {
    const target = screen.querySelector(".connection-grid");
    if (!target || screen.querySelector(".project-setup")) return;
    const setup = readSetup();
    const oneCStatus = screen.querySelector(".connection-status strong")?.textContent || "Подключение не настроено";
    const card = document.createElement("section");
    card.className = "project-setup card";
    card.innerHTML = `<div class="setup-heading"><div><h2>Команда этого проекта</h2><p>Выберите нужные участки. У каждого сотрудника свой доступ к интеграциям.</p></div><span class="optional-badge">Под ваш бизнес</span></div><div class="project-profile-fields"><label>Тип бизнеса<select data-project-profile="businessType"><option value="">Выберите</option><option>ИП</option><option>ООО</option></select></label><label>Сотрудники<select data-project-profile="hasEmployees"><option value="">Не указано</option><option value="yes">Есть</option><option value="no">Нет</option></select></label><p>1С подключать необязательно. Например, оставьте Тэкса и Нейлу, если нужны только налоги и управленческий учёт.</p></div><div class="project-agent-grid">${agents.map(([name, role]) => `<article class="project-agent"><div class="project-agent-title">${avatarFor(name)}<div><strong>${name}</strong><small>${role}</small></div><label class="switch-label"><input type="checkbox" data-project-agent="${name}" ${setup.agents.includes(name) ? "checked" : ""}><span>В команде</span></label></div><div class="project-agent-connection"><label><input type="checkbox" data-agent-onec="${name}" ${setup.oneCAgents.includes(name) ? "checked" : ""} ${setup.agents.includes(name) ? "" : "disabled"}> Дать доступ к 1С</label><small>Подключение 1С общее, доступ у каждого сотрудника включается отдельно</small></div></article>`).join("")}</div><p class="muted project-hint">Параметры относятся только к текущему проекту и сохраняются в этом рабочем месте.</p>`;
    const saved = readSetup();
    card.querySelector('[data-project-profile="businessType"]').value = saved.businessType || "";
    card.querySelector('[data-project-profile="hasEmployees"]').value = saved.hasEmployees === true ? "yes" : saved.hasEmployees === false ? "no" : "";
    target.before(card);
    target.insertAdjacentHTML("beforebegin", `<header class="hero compact-hero integrations-heading"><div><h2>Интеграции проекта</h2><p>Подключайте только нужные сервисы; 1С остаётся необязательной.</p></div></header><section class="integration-cards">${[{name:"1С",detail:"Бухгалтерская база и документы",state:oneCStatus,active:/подключено/i.test(oneCStatus)},{name:"Google Диск",detail:"Архив и рабочие материалы",state:"Можно подключить отдельно",active:false},{name:"ЭДО",detail:"СБИС · Контур · Астрал",state:"Подключение в разработке",active:false},{name:"Банк",detail:"Банковские выписки",state:"Через 1С или отдельный источник",active:false},{name:"ФНС",detail:"Налоги, отчётность и статусы приёма",state:"Подключение в разработке",active:false}].map(item => `<article class="integration-card"><span class="integration-state-dot ${item.active ? "ready" : ""}"></span><div><strong>${item.name}</strong><small>${item.detail}</small></div><span class="integration-state">${item.state}</span></article>`).join("")}</section>`);
  }

  function applyChatFilters() {
    const query = (document.querySelector("#chat-search")?.value || "").toLocaleLowerCase("ru-RU");
    document.querySelectorAll(".chat-list-row").forEach(row => {
      row.hidden = !row.textContent.toLocaleLowerCase("ru-RU").includes(query);
    });
    document.querySelectorAll(".chat-group").forEach(group => {
      const hasResults = [...group.querySelectorAll(".chat-list-row")].some(row => !row.hidden);
      group.hidden = group.dataset.chatFolder !== currentChatFolder || !hasResults;
    });
    document.querySelectorAll("[data-chat-folder-select]").forEach(button => {
      button.setAttribute("aria-selected", String(button.dataset.chatFolderSelect === currentChatFolder));
    });
  }
  function linkifyChatMessages(root) {
    root.querySelectorAll(".chat-message p:not([data-links-ready])").forEach(paragraph => {
      paragraph.dataset.linksReady = "true";
      const source = paragraph.textContent || "";
      const pattern = /https?:\/\/[^\s]+/g;
      let cursor = 0;
      const fragment = document.createDocumentFragment();
      for (const match of source.matchAll(pattern)) {
        const raw = match[0];
        const clean = raw.replace(/[),.;!?]+$/, "");
        fragment.append(document.createTextNode(source.slice(cursor, match.index)));
        try {
          const url = new URL(clean);
          const link = document.createElement("a");
          link.href = url.href; link.target = "_blank"; link.rel = "noopener"; link.textContent = clean;
          fragment.append(link);
          fragment.append(document.createTextNode(raw.slice(clean.length)));
          cursor = match.index + raw.length;
        } catch { fragment.append(document.createTextNode(raw)); cursor = match.index + raw.length; }
      }
      fragment.append(document.createTextNode(source.slice(cursor)));
      paragraph.replaceChildren(fragment);
    });
  }

  function decorate() {
    const screen = document.querySelector("#screen");
    if (!screen) return;
    const selected = routeAgent();
    const route = location.hash.slice(1) || "home";
    const serviceTitles = {settings:"Настройки",connections:"Интеграции","connections-1c":"Подключение 1С","connections-sbis":"СБИС","connections-diadoc":"Диадок","connections-telegram":"Telegram",regulations:"Регламенты и агенты",projects:"Проекты"};
    const isServicePage = Boolean(serviceTitles[route]);
    const shell = screen.querySelector(".messenger");
    document.body.classList.toggle("messenger-subpage", isServicePage);
    document.body.classList.toggle("messenger-mode", Boolean(shell) || isServicePage);
    if (shell) {
      shell.classList.toggle("director-chat", selected === "Зам");
      shell.classList.toggle("agent-chat", Boolean(selected && !["Зам","Команда"].includes(selected)));
      const paletteKey = ({Зам:"zam",Команда:"team",Кэш:"kesh",Нейла:"neila",Док:"dok",ЗУП:"zup",Тэкс:"teks"})[selected] || "team";
      shell.classList.remove("chat-zam","chat-team","chat-kesh","chat-neila","chat-dok","chat-zup","chat-teks");
      shell.classList.add(`chat-${paletteKey}`);
      const panel = shell.querySelector(".chat-panel");
      if (panel) linkifyChatMessages(panel);
      shell.querySelector(".process-list")?.remove();
      makeChatList(shell, selected);
      const heading = panel?.querySelector(".chat-topbar, .ledger-heading");
      if (heading) {
        heading.classList.add("chat-topbar");
        if (!heading.querySelector("[data-menu-open]")) heading.insertAdjacentHTML("afterbegin", `<button type="button" class="icon-button chat-back" data-chat-back aria-label="К списку чатов">‹</button><button type="button" class="icon-button chat-menu-mobile" data-menu-open aria-label="Меню"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`);
        if (!heading.querySelector(".chat-top-actions")) heading.insertAdjacentHTML("beforeend", `<div class="chat-top-actions"><button type="button" class="icon-button" data-menu-open aria-label="Настройки и интеграции">⋯</button></div>`);
      }
      if (panel && workspaceMode() !== "client" && !panel.querySelector(".chat-resources")) panel.querySelector(".chat-topbar")?.insertAdjacentHTML("afterend", `<div class="chat-resources"><span>Материалы</span><a href="https://drive.google.com/drive/folders/1HDdG-Ax6AYJNzDAdyT_BXkQ4y9Fupqa0?dmr=1&ec=wgc-drive-%5Bmodule%5D-goto" target="_blank" rel="noopener">Google Диск</a><a href="#regulations">Регламент</a><a href="#connections">1С · подключение</a></div>`);
      if (panel && workspaceMode() !== "client" && selected && selected !== "Зам" && !panel.querySelector(".agent-access-strip")) {
        const setup = readSetup();
        const inProject = setup.agents.includes(selected);
        const hasOneCAccess = setup.oneCAgents.includes(selected);
        panel.querySelector(".chat-resources")?.insertAdjacentHTML("afterend", `<div class="agent-access-strip"><span class="status-dot ${inProject ? "ready" : "building"}"></span><strong>${inProject ? "Включён в проект" : "Не включён в проект"}</strong><span>Доступ к 1С: ${hasOneCAccess ? "разрешён этому агенту" : "не включён"}</span><a href="#connections">Изменить →</a></div>`);
      }
      const composer = panel?.querySelector("#workspace-chat");
      if (composer && !composer.classList.contains("chat-composer")) {
        composer.classList.add("chat-composer");
        const input = composer.querySelector('[name="message"]');
        if (input && input.tagName !== "TEXTAREA") {
          input.placeholder = "Сообщение…";
          input.classList.add("composer-input");
        }
        if (!composer.querySelector('[name="attachment"]')) composer.insertAdjacentHTML("afterbegin", `<label class="attach-button" title="Прикрепить документ">＋<input type="file" name="attachment" hidden></label>`);
        if (!composer.querySelector("[data-voice-dictation]")) composer.insertAdjacentHTML("afterbegin", `<button type="button" class="voice-button" data-voice-dictation aria-label="Надиктовать поручение" title="Голосовой ввод">🎙</button>`);
        const send = composer.querySelector("button[type=submit],button:not([type])");
        if (send) { send.classList.add("send-button"); send.setAttribute("aria-label","Отправить сообщение"); send.textContent = "➤"; }
      }
      const menu = createMenu();
      const accountTarget = menu.querySelector("#messenger-account");
      const accountSource = document.querySelector("#account");
      if (accountTarget && accountSource && accountTarget.innerHTML !== accountSource.innerHTML) accountTarget.innerHTML = accountSource.innerHTML;
    } else if (isServicePage && !screen.querySelector(".messenger-utility-panel")) {
      const content = screen.innerHTML;
      screen.innerHTML = `<section class="messenger utility-page"><section class="messenger-utility-panel"><header class="messenger-subpage-top"><button type="button" class="icon-button" data-app-back aria-label="Назад">←</button><span>${serviceTitles[route]}</span></header><div class="messenger-subpage-content">${content}</div></section></section>`;
      const utilityShell = screen.querySelector(".messenger.utility-page");
      makeChatList(utilityShell, "");
    }
  }

  document.addEventListener("click", event => {
    const profile = event.target.closest(".chat-topbar .profile");
    if (profile) {
      const title = profile.querySelector("h1,h2,strong")?.textContent?.trim() || routeAgent() || "Сотрудник";
      const role = profile.querySelector("p,small")?.textContent?.trim() || "ИИ-сотрудник ОПОРЫ";
      const routines={"Зам":["Проверить общую очередь и статусы команды","Собрать итоги и нерешённые вопросы недели"],"Кэш":["Проверить загрузку банка и движение по 50/51/55/57","Сверить помесячные обороты и разобрать отклонения"],"Нейла":["Обновить управленческие показатели и ДДС","Сопоставить план и факт за неделю"],"Док":["Проверить новые первичные документы и ЭДО","Проверить незакрытые расчёты и акты сверки"],"ЗУП":["Проверить кадровые события и входящие данные","Сверить подготовку зарплаты и подотчётных документов"],"Тэкс":["Проверить ближайшие налоговые сроки","Сверить начисления, оплаты и статусы отчётности"]};
      const pair=routines[title]||["Задачи уточняются в регламенте агента","Недельные задачи уточняются в регламенте агента"];
      let journal=[];try{journal=JSON.parse(localStorage.getItem("opora-accounting:activity:v1")||"[]");}catch{}
      journal=journal.filter(item=>title==="Зам" ? /команд|зам|сотрудник/i.test(item.text||"") : (item.text||"").toLocaleLowerCase("ru-RU").includes(title.toLocaleLowerCase("ru-RU"))).slice(0,6);
      let dialog=document.querySelector("#agent-profile-dialog");
      if(!dialog){dialog=document.createElement("dialog");dialog.id="agent-profile-dialog";dialog.className="agent-profile-dialog";document.body.append(dialog);}
      const items=journal.length?journal.map(item=>"<li><span>"+escape(item.text||"Действие")+"</span><small>"+escape(item.at?new Date(item.at).toLocaleString("ru-RU"):"")+"</small></li>").join(""):"<li class=\"empty\">Записей пока нет</li>";
      dialog.innerHTML="<button class=\"icon-button profile-close\" type=\"button\" aria-label=\"Закрыть\">×</button><div class=\"profile-avatar\"></div><h2>"+escape(title)+"</h2><p>"+escape(role)+"</p><div class=\"profile-routines\"><section><h3>Ежедневные задачи</h3><ul><li>"+escape(pair[0])+"</li></ul></section><section><h3>Еженедельные задачи</h3><ul><li>"+escape(pair[1])+"</li></ul></section><section class=\"profile-journal\"><h3>Журнал операций</h3><ul>"+items+"</ul></section></div><div class=\"profile-actions\"><a href=\"#regulations\">Регламент и навыки</a><a href=\"#connections\">Интеграции</a></div>";
      const avatar=profile.querySelector(".agent-avatar")?.cloneNode(true); if(avatar) dialog.querySelector(".profile-avatar").append(avatar);
      dialog.showModal();return;
    }
    if(event.target.closest(".profile-close")){document.querySelector("#agent-profile-dialog")?.close();return;}
    const voiceButton=event.target.closest("[data-voice-dictation]");
    if(voiceButton){
      const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
      if(!Speech){voiceButton.title="Голосовой ввод не поддерживается этим браузером";return;}
      if(voiceButton.dataset.listening==="true"){voiceButton.dataset.listening="false";voiceButton.classList.remove("recording");window.__oporaSpeech?.stop();return;}
      const recognition=new Speech();recognition.lang="ru-RU";recognition.interimResults=true;recognition.continuous=true;window.__oporaSpeech=recognition;
      recognition.onresult=e=>{let transcript="";for(let i=e.resultIndex;i<e.results.length;i++)if(e.results[i].isFinal)transcript+=e.results[i][0].transcript+" ";const input=voiceButton.closest("form")?.querySelector('[name="message"]');if(input&&transcript){input.value=(input.value+" "+transcript).trim();input.dispatchEvent(new Event("input",{bubbles:true}));}};
      recognition.onerror=()=>{voiceButton.dataset.listening="false";voiceButton.classList.remove("recording");};recognition.onend=()=>{voiceButton.dataset.listening="false";voiceButton.classList.remove("recording");};
      recognition.start();voiceButton.dataset.listening="true";voiceButton.classList.add("recording");return;
    }
    if (event.target.closest("[data-menu-open]")) { const menu = createMenu(); if (!menu.open) menu.showModal(); }
    if (event.target.closest("[data-close-menu]")) document.querySelector("#messenger-menu")?.close();
    if (event.target.closest("[data-close-menu]")) document.querySelector("#messenger-menu")?.close();
    if (event.target.closest("[data-app-back]")) {
      const route = location.hash.slice(1);
      location.hash = route === "settings" ? "home" : "settings";
      return;
    }
    if (event.target.closest("[data-chat-back]")) {
      if (workspaceMode() === "client") { localStorage.setItem(workspaceModeKey,"admin"); location.hash = "projects"; }
      else location.hash = "home";
    }
    const viewModeButton = event.target.closest("[data-view-mode]");
    if (viewModeButton && window.oporaRole === "admin") {
      const mode = viewModeButton.dataset.viewMode;
      localStorage.setItem(workspaceModeKey, mode);
      document.querySelector("#messenger-menu")?.close();
      if (mode === "client") {
        let projects=[]; try { projects=JSON.parse(localStorage.getItem(clientProjectsKey)||"[]"); } catch {}
        let client=projects.find(item=>item.id==="demo-project");
        if (!client) { client={id:"demo-project",name:"Тестовый проект «Вектор»",email:"client-demo@example.ru",agents:["Кэш","Нейла","Док","ЗУП","Тэкс"],integrations:[]}; projects.unshift(client); localStorage.setItem(clientProjectsKey,JSON.stringify(projects)); }
        localStorage.setItem(selectedClientKey, client.id);
        const route = agentRoutes[client.agents[0]] || "home";
        currentChatFolder = client.agents[0] === "Нейла" ? "Команда" : "Бухгалтерия";
        if (location.hash === `#${route}`) window.dispatchEvent(new Event("hashchange"));
        else location.hash = route;
      } else if (location.hash === "#home") window.dispatchEvent(new Event("hashchange"));
      else location.hash = "home";
      return;
    }
    const folder = event.target.closest("[data-chat-folder-select]");
    if (folder) { currentChatFolder = folder.dataset.chatFolderSelect; applyChatFilters(); }
    const filter = event.target.closest("[data-chat-filter]");
    if (filter) {
      currentChatFilter = filter.dataset.chatFilter;
      document.querySelectorAll("[data-chat-filter]").forEach(button => button.setAttribute("aria-selected", String(button === filter)));
      applyChatFilters();
    }
    if (event.target.closest("#messenger-menu a")) document.querySelector("#messenger-menu")?.close();
    if (event.target.closest("#messenger-account #sign-in")) window.NeilaAuth?.signIn();
    if (event.target.closest("#messenger-account #sign-out")) window.NeilaAuth?.signOut();
  });
  document.addEventListener("input", event => {
    if (event.target.id === "chat-search") {
      applyChatFilters();
    }
    if (event.target.name === "attachment") {
      const send = event.target.closest("form")?.querySelector("button[type=submit],button:not([type])");
      if (send && event.target.files?.[0]) send.title = `Прикреплён файл: ${event.target.files[0].name}`;
    }
  });
  window.addEventListener("opora-auth", () => {
    const target = document.querySelector("#messenger-account");
    const source = document.querySelector("#account");
    if (target && source) target.innerHTML = source.innerHTML;
  });
  document.addEventListener("submit", event => {
    const form = event.target.closest("#workspace-chat");
    if (!form) return;
    const file = form.querySelector('[name="attachment"]')?.files?.[0];
    const message = form.querySelector('[name="message"]');
    if (file && message && !message.value.includes(`[Файл: ${file.name}]`)) message.value = `${message.value.trim()}\n[Файл: ${file.name}]`;
  }, true);
  document.addEventListener("change", event => {
    if (!event.target.matches("[data-project-agent],[data-agent-onec],[data-project-profile]")) return;
    const state = readSetup();
    if (event.target.dataset.projectAgent) {
      const name = event.target.dataset.projectAgent;
      state.agents = event.target.checked ? [...new Set([...state.agents, name])] : state.agents.filter(agent => agent !== name);
      if (!event.target.checked) state.oneCAgents = state.oneCAgents.filter(agent => agent !== name);
      const accessToggle = document.querySelector(`[data-agent-onec="${name}"]`);
      if (accessToggle) { accessToggle.disabled = !event.target.checked; if (!event.target.checked) accessToggle.checked = false; }
    } else if (event.target.dataset.agentOnec) {
      const name = event.target.dataset.agentOnec;
      state.oneCAgents = event.target.checked ? [...new Set([...state.oneCAgents, name])] : state.oneCAgents.filter(agent => agent !== name);
    } else {
      const key = event.target.dataset.projectProfile;
      state[key] = key === "hasEmployees" ? (event.target.value === "" ? null : event.target.value === "yes") : event.target.value;
    }
    localStorage.setItem(projectKey, JSON.stringify(state));
    decorate();
  });
  window.addEventListener("hashchange", () => { document.querySelector("#messenger-menu")?.close(); decorate(); });
  new MutationObserver(decorate).observe(document.querySelector("#screen") || document.body, {childList:true, subtree:true});
  decorate();
})();
