<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <span>🏦 Bancos</span>
      </div>
      <p class="ayuda">
        Los bancos con los que trabaja la empresa. Aparecen para elegir en los cheques, así el mismo
        banco no queda escrito de tres formas distintas. Este listado es <strong>solo de esta
        empresa</strong>: a diferencia de los proveedores, no se comparte con la otra.
      </p>

      <div v-if="authStore.canModify" class="alta">
        <input type="text" v-model="nuevo" placeholder="Nombre del banco (ej: Banco Santiago del Estero)"
               @keyup.enter="agregar" />
        <button class="btn-action" @click="agregar" :disabled="guardando || !nuevo.trim()">
          <i class="fas fa-plus"></i> Agregar
        </button>
      </div>

      <table class="tabla-gastos" v-if="bancos.length">
        <thead>
          <tr><th>Banco</th><th>Estado</th><th v-if="authStore.canModify">Acciones</th></tr>
        </thead>
        <tbody>
          <tr v-for="b in bancos" :key="b.id">
            <td>
              <input v-if="editando === b.id" type="text" v-model="nombreEditado"
                     @keyup.enter="renombrar(b)" @keyup.esc="editando = null" class="editar" />
              <span v-else>{{ b.nombre }}</span>
            </td>
            <td>
              <span :class="['badge', b.activo ? 'badge-green' : 'badge-gray']">{{ b.activo ? 'Activo' : 'Inactivo' }}</span>
            </td>
            <td v-if="authStore.canModify" style="display:flex; gap:8px; flex-wrap:wrap;">
              <template v-if="editando === b.id">
                <button class="btn-sm btn-edit" @click="renombrar(b)">Guardar</button>
                <button class="btn-sm" @click="editando = null">Cancelar</button>
              </template>
              <template v-else>
                <button class="btn-sm btn-edit" @click="editar(b)">Cambiar nombre</button>
                <button class="btn-sm btn-delete" @click="cambiarEstado(b)">{{ b.activo ? 'Desactivar' : 'Activar' }}</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else class="vacio">Todavía no hay bancos cargados.</p>
      <p class="ayuda chica">
        Desactivar un banco lo saca de las opciones de los cheques nuevos, pero los cheques ya cargados
        lo siguen nombrando igual.
      </p>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { olvidarBancos } from "../utils/bancos.js";

export default {
  name: "BancosView",
  setup() {
    return { toast: useToast(), authStore: useAuthStore() };
  },
  data() {
    return { bancos: [], nuevo: "", guardando: false, editando: null, nombreEditado: "" };
  },
  methods: {
    async cargar() {
      try {
        const { data } = await api.get("/bancos");
        this.bancos = data || [];
      } catch { this.toast.error("No se pudieron traer los bancos."); }
    },
    async agregar() {
      const nombre = this.nuevo.trim();
      if (!nombre) return;
      this.guardando = true;
      try {
        await api.post("/bancos", { nombre });
        this.nuevo = "";
        olvidarBancos();
        await this.cargar();
        this.toast.success("Banco agregado.");
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo agregar.");
      } finally { this.guardando = false; }
    },
    editar(b) { this.editando = b.id; this.nombreEditado = b.nombre; },
    async renombrar(b) {
      try {
        await api.put(`/bancos/${b.id}`, { nombre: this.nombreEditado });
        this.editando = null;
        olvidarBancos();
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo cambiar el nombre.");
      }
    },
    async cambiarEstado(b) {
      try {
        await api.put(`/bancos/${b.id}`, { activo: !b.activo });
        olvidarBancos();
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo cambiar.");
      }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.ayuda { font-size: .85rem; color: var(--color-text-muted); line-height: 1.5; margin: 4px 0 12px; }
.ayuda.chica { font-size: .78rem; margin-top: 10px; }
.alta { display: flex; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
.alta input { flex: 1 1 280px; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px; }
.editar { width: 100%; padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.vacio { color: var(--color-text-muted); text-align: center; padding: 20px; }
</style>
