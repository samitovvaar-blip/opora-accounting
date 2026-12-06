if (location.protocol !== "file:") import("./firebase.js?v=20261206-4").catch(error => {
  console.error("Не удалось загрузить вход Firebase:", error);
  const state = {user:null, error:"Не удалось загрузить службу входа. Проверьте интернет и обновите страницу.", message:""};
  window.OporaAuthState = state;
  window.dispatchEvent(new CustomEvent("opora-auth", {detail:state}));
});
