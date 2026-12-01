import { createApp } from "vue";
import { createPinia } from "pinia";
import Toast from "vue-toastification";
import "vue-toastification/dist/index.css";
import App from "./App.vue";
import router from "./router/index.js";
import { aplicarMarca } from "./config/empresa.js";
import { cargarSistema } from "./utils/sistema.js";

// La marca se pinta ANTES de montar: si se hiciera despues, la pantalla
// abriria medio segundo con los colores de la otra empresa.
aplicarMarca();
// Si Compras ya es un sistema aparte (utils/sistema.js): no se espera, la
// pantalla se acomoda cuando llega la respuesta.
cargarSistema();

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.use(Toast, { timeout: 3000, position: "top-right" });
app.mount("#app");