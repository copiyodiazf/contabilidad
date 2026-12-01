import axios from "axios";
import { necesitaMotivo, pedirMotivo, errorSinMotivo, motivoUsado } from "../utils/motivo.js";

const RAW = import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || "";
const API_BASE_URL = RAW
  ? RAW.endsWith("/api") ? RAW : RAW.replace(/\/+$/, "") + "/api"
  : "/api";

const api = axios.create({ baseURL: API_BASE_URL, timeout: 60000 });

api.interceptors.request.use(
  async (config) => {
    const token = localStorage.getItem("token");
    if (token) config.headers.Authorization = `Bearer ${token}`;
    // Corregir, anular o borrar pide el motivo (utils/motivo.js). Sin motivo no sale.
    if (necesitaMotivo(config) && !config.headers["X-Motivo"]) {
      const motivo = await pedirMotivo(config);
      if (!motivo) throw errorSinMotivo();
      config.headers["X-Motivo"] = encodeURIComponent(motivo);
    }
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (res) => {
    if (res.config?.headers?.["X-Motivo"]) motivoUsado();
    return res;
  },
  async (error) => {
    if (error?.sinMotivo) return Promise.reject(error);
    if (error?.config?.headers?.["X-Motivo"]) motivoUsado();
    // El servidor lo pidió y la pantalla no lo había pedido (las reglas de las dos
    // puntas no coincidieron): se pide ahora y se manda otra vez, una sola.
    if (error?.response?.status === 400 && error.response.data?.falta_motivo && error.config && !error.config._conMotivo) {
      const motivo = await pedirMotivo(error.config);
      if (!motivo) return Promise.reject(errorSinMotivo());
      error.config._conMotivo = true;
      error.config.headers["X-Motivo"] = encodeURIComponent(motivo);
      return api.request(error.config);
    }
    console.error("[AXIOS] ERROR", error?.response?.status, error?.config?.url, error?.response?.data || error?.message);
    if (error.response?.status === 401) {
      localStorage.removeItem("token");
      window.location.href = "/";
    }
    // Sin respuesta al guardar (se cortó, o pasó el minuto): el servidor pudo
    // haberlo guardado igual. Las pantallas muestran `response.data.message`, y
    // antes decían "Error al guardar"; reintentar dejaba el gasto repetido.
    const metodo = (error?.config?.method || "get").toLowerCase();
    if (!error.response && metodo !== "get" && !axios.isCancel(error)) {
      error.response = {
        status: 0,
        data: { message: "No hubo respuesta del servidor y puede que se haya guardado igual. Mirá el listado antes de volver a guardar." },
      };
    }
    return Promise.reject(error);
  }
);

export default api;