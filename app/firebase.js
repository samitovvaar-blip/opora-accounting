import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, sendSignInLinkToEmail,
  isSignInWithEmailLink, signInWithEmailLink, signOut,
  signInWithEmailAndPassword, sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

// Web configuration is public. Credentials for integrations stay on the gateway.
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
const SIGNED_IN_KEY = "opora-auth:signed-in";
const auth = getAuth(initializeApp(firebaseConfig));
auth.languageCode = "ru";
const authChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("opora-auth") : null;
const normalize = value => String(value || "").trim().toLowerCase();
let sending = false;
const describeUser = user => user?.emailVerified ? {
  uid: user.uid,
  name: user.displayName || user.email || "Сотрудник",
  email: user.email || "",
  role: normalize(user.email) === ADMIN_EMAIL ? "admin" : "client",
} : null;
const notify = (error = "", message = "") => {
  const state = {user:describeUser(auth.currentUser), error, message};
  window.OporaAuthState = state;
  window.dispatchEvent(new CustomEvent("opora-auth", {detail:state}));
};
function authFailure(error) {
  const code = typeof error?.code === "string" && error.code.startsWith("auth/") ? error.code : "auth/unknown";
  const messages = {
    "auth/unauthorized-continue-uri": "Адрес приложения не разрешён в настройках входа.",
    "auth/unauthorized-domain": "Адрес приложения не разрешён в настройках входа.",
    "auth/invalid-continue-uri": "Адрес возврата в приложение некорректен.",
    "auth/invalid-hosting-link-domain": "Домен ссылки на вход не настроен в Firebase.",
    "auth/operation-not-allowed": "Вход по ссылке на почту ещё не включён в Firebase.",
    "auth/configuration-not-found": "В проекте Firebase не найдена настройка входа по почте.",
    "auth/app-not-authorized": "Это приложение не разрешено в проекте Firebase.",
    "auth/invalid-api-key": "Ключ подключения приложения к Firebase неверный.",
    "auth/invalid-email": "Проверьте адрес электронной почты.",
    "auth/invalid-credential": "Неверная почта или пароль. Если пароль ещё не создан, нажмите «Задать пароль».",
    "auth/wrong-password": "Неверный пароль. Используйте «Задать пароль» для нового входа.",
    "auth/invalid-action-code": "Ссылка недействительна или уже использована. Запросите новое письмо.",
    "auth/expired-action-code": "Срок действия ссылки истёк. Запросите новое письмо.",
    "auth/user-disabled": "Этот аккаунт отключён в Firebase Authentication.",
    "auth/web-storage-unsupported": "Браузер блокирует сохранение входа. Разрешите данные сайта или откройте его в обычном окне.",
    "auth/network-request-failed": "Нет связи со службой входа. Проверьте интернет и повторите попытку.",
    "auth/timeout": "Служба входа не ответила вовремя. Повторите попытку.",
    "auth/too-many-requests": "Слишком много попыток. Подождите немного и запросите письмо ещё раз.",
  };
  console.error("Firebase Authentication:", code, error);
  notify((messages[code] || "Не удалось выполнить вход.") + " Код: " + code + ".");
}
async function completeLink(email) {
  try {
    await signInWithEmailLink(auth, normalize(email), window.location.href);
    try { localStorage.removeItem(EMAIL_KEY); } catch {}
    history.replaceState({}, document.title, location.pathname + location.hash);
    notify();
    // The confirmation may open in a second tab. Wake the original tab after
    // Firebase has persisted the session so its login screen disappears too.
    try { authChannel?.postMessage({type:"signed-in"}); } catch (error) { console.warn("Не удалось сообщить другой вкладке о входе:", error); }
    try { localStorage.setItem(SIGNED_IN_KEY, String(Date.now())); } catch {}
  } catch (error) { authFailure(error); }
}
async function email(address) {
  const value = normalize(address);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    notify("Введите корректный адрес электронной почты.");
    return;
  }
  if (sending) return;
  sending = true;
  try {
    if (isSignInWithEmailLink(auth, location.href)) {
      await completeLink(value);
      return;
    }
    await sendSignInLinkToEmail(auth, value, {
      url: location.origin + location.pathname,
      handleCodeInApp: true,
    });
    try { localStorage.setItem(EMAIL_KEY, value); } catch {}
    notify("", "Письмо отправлено. Подтвердите вход по ссылке в этом браузере — открытая вкладка приложения войдёт автоматически.");
  } catch (error) { authFailure(error); }
  finally { sending = false; }
}
window.NeilaAuth = {
  email,
  sendSignInLink: email,
  password: async (address, password) => { try { await signInWithEmailAndPassword(auth, normalize(address), password); notify(); } catch (error) { authFailure(error); } },
  resetPassword: async address => { try { await sendPasswordResetEmail(auth, normalize(address)); notify("", "Письмо для установки пароля отправлено. Проверьте почту."); } catch (error) { authFailure(error); } },
  signOut: () => signOut(auth),
};
window.dispatchEvent(new Event("opora-auth-ready"));
onAuthStateChanged(auth, () => notify());
function resumeOpenTab() {
  if (isSignInWithEmailLink(auth, location.href)) return;
  if (!describeUser(auth.currentUser)) location.reload();
  else notify();
}
if (authChannel) authChannel.onmessage = event => {
  if (event.data?.type === "signed-in") resumeOpenTab();
};
window.addEventListener("storage", event => {
  if (event.key === SIGNED_IN_KEY && event.newValue) resumeOpenTab();
});
if (isSignInWithEmailLink(auth, location.href)) {
  let pending = "";
  try { pending = localStorage.getItem(EMAIL_KEY) || ""; } catch {}
  if (pending) completeLink(pending);
  else notify("", "Введите почту, на которую пришла ссылка, чтобы завершить вход.");
}
