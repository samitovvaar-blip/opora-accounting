(() => {
  "use strict";
  const routes={home:"Зам",neila:"Кэш",finance:"Нейла",marta:"Док",lev:"ЗУП",rita:"Тэкс","team-chat":"Общий чат"};
  const scopes={
    "Зам":{accounts:["Общая ОСВ"],documents:["Сводки сотрудников","Результаты проверок"],daily:["Проверить задачи и результаты команды","Собрать вопросы, требующие решения бухгалтера"],weekly:["Подготовить сводку отклонений и незавершённых задач"],skills:["Распределение поручений между сотрудниками","Контроль результатов и полноты данных","Сводка общей ситуации для главного бухгалтера"]},
    "Кэш":{accounts:["50","51","55","57"],documents:["Банковские выписки","Поступления и списания","ПКО и РКО"],daily:["Проверить полноту загрузки банка и остатки","Сверить статьи движения денег и выделить спорные операции"],weekly:["Сопоставить обороты по месяцам и банковским счетам","Разобрать отклонения и непроведённые документы"],skills:["Сверка банковской выписки и ОСВ сверху вниз","Поиск расхождений по периоду и банковскому счёту","Контроль банка, кассы и денежных переводов"]},
    "Нейла":{accounts:["ДДС","ОПиУ","Платёжный календарь"],documents:["Данные бухгалтерии","Управленческие операции","Планы платежей"],daily:["Обновить картину движения денег по доступным данным","Отметить недостающие данные и ближайшие платежи"],weekly:["Сравнить план и факт","Подготовить финансовую сводку собственнику"],skills:["Управленческий учёт и распределение по статьям","Подготовка ДДС и ОПиУ","Планирование платежей и объяснение показателей"]},
    "Док":{accounts:["60","62","76"],documents:["УПД","Акты и накладные","Счета-фактуры","Договоры","Акты сверки"],daily:["Проверить входящие и исходящие документы","Сопоставить реквизиты и наличие первички с 1С"],weekly:["Проверить недостающие документы и дубли","Подготовить список незакрытых взаиморасчётов"],skills:["Чтение PDF, сканов и документов ЭДО","Проверка реквизитов и сопоставление с 1С","Подготовка документов и актов сверки"]},
    "ЗУП":{accounts:["70","71"],documents:["Кадровые документы","Начисление зарплаты","Табели","Авансовые отчёты"],daily:["Проверить кадровые события и входящие документы","Выделить неподтверждённые подотчётные расходы"],weekly:["Проверить полноту данных для расчёта зарплаты","Подготовить вопросы по кадрам и подотчёту"],skills:["Кадровый учёт и расчёт зарплаты в БП или ЗУП","Подготовка авансовых отчётов","Подготовка платёжных документов для согласования"]},
    "Тэкс":{accounts:["68"],documents:["Налоговые регистры","Декларации","Бухгалтерская отчётность","Квитанции о приёме"],daily:["Проверить ближайшие налоговые сроки","Проверить статусы подготовленной отчётности"],weekly:["Сопоставить начисленные и уплаченные налоги","Подготовить проекты отчётов к согласованию"],skills:["Определение налоговых обязанностей по профилю бизнеса","Расчёт на основе 1С или подтверждённых источников","Подготовка и контроль отчётности с согласованием бухгалтером"]}
  };
  let context=null;
  const escape=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const logo='<span class="mark spiral" aria-label="ОПОРА"><i></i><i></i><i></i></span>';
  const list=items=>'<ul>'+items.map(item=>'<li>'+escape(item)+'</li>').join("")+'</ul>';
  const chips=items=>'<div class="profile-chips">'+items.map(item=>'<span>'+escape(item)+'</span>').join("")+'</div>';
  function profilePage(route,ctx){
    const origin=route.slice("profile-".length);
    const name=routes[origin]||routes[origin.replace(/-chat$/,"")]||"Зам";
    const team=name==="Общий чат";
    const employee=ctx.employees.find(item=>item.name===name);
    const details=ctx.agentProfiles[name];
    const scope=scopes[name];
    const role=team?"Поручения, результаты и общение команды":employee?.role||"Бухгалтер · руководитель команды";
    const entries=(ctx.activities||[]).filter(item=>team||item.agent===name||item.recipient===name||String(item.text||"").toLocaleLowerCase("ru-RU").includes(name.toLocaleLowerCase("ru-RU"))).slice(0,30);
    const journal=entries.length?'<ol class="profile-journal-list">'+entries.map(item=>'<li><p>'+escape(item.text)+'</p><time>'+escape(item.at?new Date(item.at).toLocaleString("ru-RU"):"")+'</time></li>').join("")+'</ol>':'<p class="page-empty">Записанных действий пока нет.</p>';
    const skillPanel=name==="Зам" ? '<section class="workspace-section"><h2>Навыки Зама</h2><p>Зам выбирает нужный участок по поручению и собирает общий результат. Проверки без доступных источников остаются незавершёнными.</p><div class="zam-skill-list">'+[
      ["Кэш","Банк, касса и счета 50/51/55/57"],
      ["Док","Первичные документы, ЭДО и расчёты 60/62"],
      ["ЗУП","Зарплата, кадры и подотчёт"],
      ["Тэкс","Налоги, сроки и отчётность"]
    ].map(([title,description])=>'<div class="zam-skill"><strong>'+title+'</strong><span>'+description+'</span></div>').join("")+'</div></section>' : "";
    let skillHistory="";
    if(name==="Зам"){
      try{
        const saved=JSON.parse(localStorage.getItem("opora-accounting:agent-chats:v1")||"{}");
        const rows=["Кэш","Док","ЗУП","Тэкс"].flatMap(skill=>(saved[skill]||[]).slice(-5).map(item=>({skill,...item})));
        if(rows.length)skillHistory='<section class="workspace-section"><h2>История навыков</h2><p>Ранее сохранённые сообщения по участкам</p><ol class="profile-journal-list">'+rows.map(item=>'<li><strong>'+escape(item.skill)+'</strong><p>'+escape(item.text||"")+'</p></li>').join("")+'</ol></section>';
      }catch{}
    }
    const brief=team?'<section class="workspace-section"><h2>Об этом чате</h2><p>Здесь собраны поручения, результаты и вопросы команды. Поручение бухгалтерии направьте Заму; он применит нужные навыки.</p></section>'
      :'<section class="workspace-section"><h2>Регламент и навыки</h2><p>'+escape(employee?.note||"Координирует команду, проверяет результаты и показывает общую ситуацию главному бухгалтеру.")+'</p>'+list(scope.skills)+(ctx.user?.role==="admin"?'<a class="profile-full-rules" href="#regulations">Полный регламент →</a>':'')+'</section><section class="workspace-section"><h2>Счета и направления</h2>'+chips(scope.accounts)+'<h3>Документы и источники</h3>'+chips(scope.documents)+'</section><div class="profile-schedule"><section class="workspace-section"><h2>Ежедневные задачи</h2>'+list(scope.daily)+'</section><section class="workspace-section"><h2>Еженедельные задачи</h2>'+list(scope.weekly)+'</section></div>';
    return '<article class="profile-page"><header class="profile-page-heading">'+(team?'<span class="profile-page-avatar group-profile-avatar">'+logo+'</span>':ctx.agentAvatar(name,"profile-page-avatar"))+'<div><h1>'+escape(name)+'</h1><p>'+escape(role)+'</p></div></header>'+brief+skillPanel+skillHistory+'<section class="workspace-section"><h2>Журнал операций</h2>'+journal+'</section><section class="workspace-section profile-feedback"><h2>Обратная связь</h2><p>Расскажите, что добавить или что работает неправильно.</p><div><button type="button" class="secondary" data-profile-feedback="idea" data-feedback-agent="'+escape(name)+'">Предложить улучшение</button><button type="button" class="secondary" data-profile-feedback="problem" data-feedback-agent="'+escape(name)+'">Сообщить о проблеме</button></div></section><a class="profile-support-link" href="#support">Открыть чат поддержки →</a></article>';
  }
  const supportKey=ctx=>"opora-accounting:support:v1:"+(ctx.user?.uid||ctx.user?.email||"local");
  function supportMessages(ctx){
    try{const items=JSON.parse(localStorage.getItem(supportKey(ctx))||"[]");return Array.isArray(items)?items:[];}catch{return [];}
  }
  function feedbackContext(){
    try{return JSON.parse(sessionStorage.getItem("opora-support:context")||"null");}catch{return null;}
  }
  function supportPage(ctx){
    const feedback=feedbackContext();
    const messages=supportMessages(ctx);
    const topic=feedback?(feedback.agent+" · "+(feedback.type==="problem"?"Проблема":"Предложение")):"Общее обращение";
    return '<section class="support-page"><header class="support-chat-heading"><span class="support-symbol" aria-hidden="true">?</span><div><h1>Поддержка</h1><p>Вопросы и предложения по приложению</p></div></header><p class="support-delivery-note" role="status">Обращения сохраняются на этом устройстве. Отправка в службу поддержки ещё не подключена.</p><div class="support-chat-stream" role="log" aria-label="Обращения в поддержку">'+(messages.length?messages.map(item=>'<article class="support-message"><small>'+escape(item.topic)+'</small><p>'+escape(item.text)+'</p><time>'+escape(new Date(item.at).toLocaleString("ru-RU"))+' · Сохранено на устройстве, не отправлено</time></article>').join(""):'<p class="page-empty">Опишите вопрос или предложите улучшение.</p>')+'</div><form id="support-message-form"><label>Тема обращения<span>'+escape(topic)+'</span></label><div><textarea name="message" rows="2" maxlength="4000" required aria-label="Сообщение в поддержку" placeholder="Напишите, что добавить или что не работает…"></textarea><button type="submit" class="send-button" aria-label="Сохранить обращение">➤</button></div><p class="support-form-error" role="alert"></p></form></section>';
  }
  window.OporaWorkspacePages={
    render(route,ctx){
      context=ctx;
      if(route.startsWith("profile-"))return profilePage(route,ctx);
      if(route==="support")return supportPage(ctx);
      return null;
    },
    backRoute(route){
      if(route.startsWith("profile-"))return route.slice("profile-".length)||"home";
      if(route==="support"){try{return sessionStorage.getItem("opora-support:back")||"home";}catch{return "home";}}
      return null;
    }
  };
  document.addEventListener("click",event=>{
    const button=event.target.closest("[data-profile-feedback]");
    if(button){
      try{sessionStorage.setItem("opora-support:context",JSON.stringify({agent:button.dataset.feedbackAgent,type:button.dataset.profileFeedback}));sessionStorage.setItem("opora-support:back",location.hash.slice(1));}catch{}
      location.hash="support";
      return;
    }
    const link=event.target.closest('a[href="#support"]');
    if(link&&location.hash!=="#support"){
      try{sessionStorage.removeItem("opora-support:context");sessionStorage.setItem("opora-support:back",location.hash.slice(1)||"home");}catch{}
    }
  });
  document.addEventListener("submit",event=>{
    if(event.target.id!=="support-message-form"||!context?.user)return;
    event.preventDefault();
    const form=event.target;
    const text=form.elements.message.value.trim();
    if(!text)return;
    const feedback=feedbackContext();
    const items=supportMessages(context);
    const topic=feedback?feedback.agent+" · "+(feedback.type==="problem"?"Проблема":"Предложение"):"Общее обращение";
    items.push({id:crypto.randomUUID(),text,topic,at:new Date().toISOString(),delivery:"local"});
    try{localStorage.setItem(supportKey(context),JSON.stringify(items));}
    catch{form.querySelector(".support-form-error").textContent="Не удалось сохранить обращение. Скопируйте текст и попробуйте ещё раз.";return;}
    window.dispatchEvent(new Event("hashchange"));
  });
})();
