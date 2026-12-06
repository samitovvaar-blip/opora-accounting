const localWorkspace = ["localhost", "127.0.0.1"].includes(location.hostname) && location.port === "8787";
if (localWorkspace) {
  const state = {user:{uid:"local-workspace",name:"Локальное рабочее место",email:"",role:"admin"},error:"",message:""};
  window.OporaAuthState = state;
  window.dispatchEvent(new CustomEvent("opora-auth", {detail:state}));
} else if (location.protocol !== "file:") import("./firebase.js?v=20261206-4").catch(error => {
  console.error("Не удалось загрузить вход Firebase:", error);
  const state = {user:null, error:"Не удалось загрузить службу входа. Проверьте интернет и обновите страницу.", message:""};
  window.OporaAuthState = state;
  window.dispatchEvent(new CustomEvent("opora-auth", {detail:state}));
});
