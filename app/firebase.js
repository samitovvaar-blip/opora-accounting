import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, onAuthStateChanged, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

// Firebase web config is public. Do not put 1C passwords or bot tokens here.
const firebaseConfig = {
  apiKey: "AIzaSyC7cDpJ1xo2rLm8hr9wpymlod2sPCem0kw",
  authDomain: "oporabuhserv.firebaseapp.com",
  projectId: "oporabuhserv",
  storageBucket: "oporabuhserv.firebasestorage.app",
  messagingSenderId: "741486647644",
  appId: "1:741486647644:web:3c1cae5d5bcd1db54bc999",
  measurementId: "G-Y5V78F2751",
};
const ADMIN_EMAIL = "samitovvaar@gmail.com";
const EMAIL_KEY = "opora-auth:pending-email";
const auth = getAuth(initializeApp(firebaseConfig));
const normalized = value => String(value || "").trim().toLowerCase();
const userPayload = user => user ? {name:user.displayName||user.email||"Сотрудник",email:user.email||"",role:normalized(user.email)===ADMIN_EMAIL?"admin":"client"} : null;
const notify = (user,error="",message="") => window.dispatchEvent(new CustomEvent("opora-auth",{detail:{user:userPayload(user),error,message}}));
window.NeilaAuth = {
  async sendSignInLink(email) {
    const address=normalized(email);
    if(!address||!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(address)){notify(null,"Введите корректный адрес электронной почты.");return;}
    try {
      await sendSignInLinkToEmail(auth,address,{url:window.location.origin+window.location.pathname,handleCodeInApp:true});
      localStorage.setItem(EMAIL_KEY,address);
      notify(null,"","Письмо отправлено. Откройте ссылку в этом браузере, чтобы войти без пароля.");
    } catch(error) {
      const domain=error?.code==="auth/unauthorized-continue-uri"||error?.code==="auth/unauthorized-domain";
      notify(null,domain?"Добавьте адрес этого приложения в разрешённые домены Firebase Authentication.":"Не удалось отправить письмо. Проверьте, включён ли вход по ссылке в Firebase Authentication.");
    }
  },
  async signOut(){await signOut(auth);}
};
async function finishEmailLink() {
  if(!isSignInWithEmailLink(auth,window.location.href))return;
  let email=localStorage.getItem(EMAIL_KEY);
  if(!email)email=window.prompt("Подтвердите адрес электронной почты для входа")||"";
  if(!email){notify(null,"Для завершения входа нужен адрес, на который пришла ссылка.");return;}
  try {
    await signInWithEmailLink(auth,normalized(email),window.location.href);
    localStorage.removeItem(EMAIL_KEY);
    window.history.replaceState({},document.title,window.location.pathname);
  } catch {
    notify(null,"Ссылка недействительна или уже использована. Запросите письмо ещё раз.");
  }
}
onAuthStateChanged(auth,user=>notify(user));
window.dispatchEvent(new Event("opora-auth-ready"));
finishEmailLink();
