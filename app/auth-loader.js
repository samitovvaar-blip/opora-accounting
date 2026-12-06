import("./firebase.js?v=20261206-1").catch(() => {
  const state = {user:null, error:"Не удалось загрузить службу входа. Проверьте интернет и обновите страницу.", message:""};
  window.OporaAuthState = state;
  window.dispatchEvent(new CustomEvent("opora-auth", {detail:state}));
});
