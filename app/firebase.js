import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, sendSignInLinkToEmail,
  isSignInWithEmailLink, signInWithEmailLink, signOut,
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
const auth = getAuth(initializeApp(firebaseConfig));
auth.languageCode = "ru";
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
  const messages = {
    "auth/unauthorized-continue-uri": "Адрес приложения не разрешён в настройках входа.",
    "auth/unauthorized-domain": "Адрес приложения не разрешён в настройках входа.",
    "auth/operation-not-allowed": "Вход по ссылке на почту ещё не включён в Firebase.",
    "auth/invalid-email": "Проверьте адрес электронной почты.",
    "auth/invalid-action-code": "Ссылка недействительна или уже использована. Запросите новое письмо.",
    "auth/expired-action-code": "Срок действия ссылки истёк. Запросите новое письмо.",
    "auth/network-request-failed": "Нет связи со службой входа. Проверьте интернет и повторите попытку.",
    "auth/too-many-requests": "Слишком много попыток. Подождите немного и запросите письмо ещё раз.",
  };
  notify(messages[error?.code] || "Не удалось выполнить вход. Попробуйте ещё раз.");
}
async function completeLink(email) {
  try {
    await signInWithEmailLink(auth, normalize(email), window.location.href);
    try { localStorage.removeItem(EMAIL_KEY); } catch {}
    history.replaceState({}, document.title, location.pathname + location.hash);
    notify();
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
    notify("", "Письмо отправлено. Откройте ссылку из письма в этом браузере — пароль не нужен.");
  } catch (error) { authFailure(error); }
  finally { sending = false; }
}
window.NeilaAuth = {
  email,
  sendSignInLink: email,
  signOut: () => signOut(auth),
};
window.dispatchEvent(new Event("opora-auth-ready"));
onAuthStateChanged(auth, () => notify());
if (isSignInWithEmailLink(auth, location.href)) {
  let pending = "";
  try { pending = localStorage.getItem(EMAIL_KEY) || ""; } catch {}
  if (pending) completeLink(pending);
  else notify("", "Введите почту, на которую пришла ссылка, чтобы завершить вход.");
}
