import { sequelize, DataTypes } from "../database.js";

// Empleados de la empresa.
//
// Los de obra son el espejo local del sistema de asistencia: se importan, el
// alta sigue ocurriendo allá. Los administrativos (oficina, mensualizados) no
// pasan por la asistencia y se cargan a mano (origen = "manual").
// `origen` + `origen_id` es la llave para reimportar sin duplicar. Un empleado
// dado de baja en el origen queda acá con activo=false, no se borra: las
// liquidaciones viejas tienen que seguir mostrando a quién se le pagó.

// De quién depende la persona.
export const RELACIONES = ["propio", "subcontratista"];

// Cómo está registrada en MDF. Define si genera recibo y si MDF paga cargas.
export const SITUACIONES = ["en_blanco", "periodo_prueba", "no_registrado"];

// Las categorías que cobran JORNAL (UOCRA, CCT 76/75): son las que liquida la
// quincena y las que necesitan un jornal vigente.
export const CATEGORIAS = [
  "ayudante",
  "medio oficial",
  "oficial",
  "oficial especializado",
  "capataz",
];

// Personal de obra o de oficina.
//   · obra: obreros de la construcción, UOCRA (CCT 76/75).
//   · administrativo: personal mensualizado de empresas constructoras, UECARA
//     (CCT 660/13): administrativos, técnicos, sistemas, maestranza y capataces.
export const TIPOS_EMPLEADO = ["obra", "administrativo"];

// UOCRA: las de jornal más el sereno, que cobra mensual.
export const CATEGORIAS_OBRA = [...CATEGORIAS, "sereno"];

// UECARA CCT 660/13, por grupo, con los nombres del convenio.
export const CATEGORIAS_ADMINISTRATIVO = [
  // Grupo I — Capataces de obra
  "capataz de obra",
  "capataz de tarea, fase o especialidad",
  "capataz de segunda",
  // Grupo II — Administrativos
  "analista administrativo",
  "auxiliar administrativo",
  "ayudante administrativo",
  "ayudante administrativo de segunda",
  // Grupo III — Técnicos
  "analista técnico",
  "auxiliar técnico",
  "ayudante técnico",
  "ayudante técnico de segunda",
  // Grupo IV — Sistemas
  "analista de sistemas",
  "técnico de sistemas de primera",
  "técnico de sistemas de segunda",
  // Grupo V — Maestranza
  "maestranza de primera",
  "maestranza de segunda",
  // Los sectores tal cual figuran en la nómina de la empresa.
  "técnico",
  "contable",
  "administrativa",
  "logística",
  "compras",
  "recursos humanos",
  // Fuera de convenio.
  "socio gerente",
];

export const TODAS_LAS_CATEGORIAS = [...CATEGORIAS_OBRA, ...CATEGORIAS_ADMINISTRATIVO];

export const categoriasDeTipo = (tipo) =>
  tipo === "administrativo" ? CATEGORIAS_ADMINISTRATIVO : CATEGORIAS_OBRA;

const Empleado = sequelize.define(
  "Empleado",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    origen: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "asistencia" },
    origen_id: { type: DataTypes.INTEGER, allowNull: true },

    nombre: { type: DataTypes.STRING, allowNull: false },
    apellido: { type: DataTypes.STRING, allowNull: false },
    dni: { type: DataTypes.STRING(20), allowNull: true },
    categoria: { type: DataTypes.ENUM(...TODAS_LAS_CATEGORIAS), allowNull: false },
    fecha_ingreso: { type: DataTypes.DATEONLY, allowNull: true },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },

    // ── Legajo ──────────────────────────────────────────────────────────
    // Los de obra vienen de la asistencia; los administrativos se cargan a
    // mano acá (origen = "manual"). El CUIT es el que se completa solo al
    // registrar un gasto de sueldos y jornales.
    cuit: { type: DataTypes.STRING(13), allowNull: true },
    tipo: { type: DataTypes.ENUM(...TIPOS_EMPLEADO), allowNull: false, defaultValue: "obra" },
    // Sueldo bruto mensual de referencia (administrativos y serenos). Los de
    // jornal no lo usan: se liquidan con el jornal de su categoría.
    sueldo_mensual: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    // Obra de base, ya mapeada a una obra de este sistema. Es informativa: el
    // costo va a donde el empleado estuvo según la asistencia, no acá.
    obra_id: { type: DataTypes.INTEGER, allowNull: true },

    // ── De quién depende y cómo está registrado ───────────────────────
    // Nada de esto viene del sistema de asistencia: se marca acá.
    //
    // Arrancan en NULL A PROPÓSITO. El sistema no adivina la situación
    // registral de nadie: equivocarse acá es emitir mal un recibo de sueldo o
    // dejar de pagar cargas. La liquidación avisa quiénes faltan clasificar y
    // no los liquida hasta que alguien lo diga.
    relacion: { type: DataTypes.ENUM(...RELACIONES), allowNull: true },

    // Solo si relacion = subcontratista.
    subcontratista: { type: DataTypes.STRING, allowNull: true },

    situacion: { type: DataTypes.ENUM(...SITUACIONES), allowNull: true },

    // Desde cuándo está en blanco. Alguien puede pasar a blanco un día 10, en
    // el medio de una quincena: los días de antes se liquidan como período de
    // prueba y los de después en blanco. En NULL con situacion=en_blanco
    // significa "siempre estuvo en blanco".
    fecha_blanco: { type: DataTypes.DATEONLY, allowNull: true },

    // Solo para la gente del subcontratista: las horas por las que MDF lo tiene
    // registrado. Las cargas que paga MDF salen de acá, NO de la asistencia.
    horas_pactadas_quincena: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
  },
  {
    tableName: "empleados",
    freezeTableName: true,
    timestamps: true,
    paranoid: true,
  }
);

// Para mostrar en listados y en el detalle de la liquidación.
Empleado.prototype.nombreCompleto = function () {
  return `${this.apellido}, ${this.nombre}`.trim();
};

export default Empleado;
