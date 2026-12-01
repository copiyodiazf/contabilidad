import { sequelize, DataTypes } from "../database.js";

// Cada alta, corrección o borrado de cualquier registro del sistema: quién lo
// hizo, cuándo, desde dónde y qué decía antes y qué dice después. Lo llena
// utils/registroCambios.js con los hooks de Sequelize; acá no se escribe a mano.
//
// Nació el 19/11/2026: los socios vieron montos, cheques y gastos de producción
// corregidos por programas que corrían con el usuario de un administrador, y el
// sistema no tenía cómo decir quién había cambiado qué. Por eso no hay ruta para
// corregir ni borrar renglones: lo que se anotó, queda.
//
// `cambios` es JSON en un texto largo (y no el tipo JSON) porque el MariaDB de
// desarrollo y el MySQL de producción lo devuelven distinto: uno como texto y el
// otro ya leído. Así se lee siempre igual.

const RegistroCambio = sequelize.define(
  "RegistroCambio",
  {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    // Quién. El nombre se guarda además del número por si el usuario después se
    // renombra o se da de baja: la pantalla muestra el de hoy y, sin usuario, este.
    usuario_id: { type: DataTypes.INTEGER, allowNull: true },
    usuario_nombre: { type: DataTypes.STRING(120), allowNull: true },
    // Desde dónde: pantalla (el navegador), programa (la API sin navegador, con un
    // usuario), automatico (algo que hace el sistema al abrir una pantalla),
    // otra_empresa (la sincronización con la empresa hermana), directo (un
    // programa conectado a la base, sin pasar por la API) o sistema (tareas
    // programadas del servidor).
    origen: { type: DataTypes.STRING(20), allowNull: false },
    tabla: { type: DataTypes.STRING(64), allowNull: false },
    registro_id: { type: DataTypes.STRING(64), allowNull: true },
    // alta · cambio · papelera · restaurado · borrado
    accion: { type: DataTypes.STRING(20), allowNull: false },
    // Para leerlo sin abrir el detalle: proveedor, número, importe, fecha.
    descripcion: { type: DataTypes.STRING(255), allowNull: true },
    // alta: los datos con que nació · borrado: los que tenía · cambio: { campo: [antes, después] }
    cambios: { type: DataTypes.TEXT("long"), allowNull: true },
    // El pedido que lo hizo (sin la parte de después del "?").
    ruta: { type: DataTypes.STRING(255), allowNull: true },
    // Todo lo que cambió un mismo pedido lleva el mismo: guardar un gasto toca el
    // gasto, sus cheques y sus pagos, y se lee como una sola operación.
    pedido: { type: DataTypes.STRING(36), allowNull: true },
    // Por qué se corrigió o se borró: lo escribe quien lo hace (utils/motivo.js).
    motivo: { type: DataTypes.STRING(500), allowNull: true },
    ip: { type: DataTypes.STRING(64), allowNull: true },
    agente: { type: DataTypes.STRING(255), allowNull: true },
  },
  {
    tableName: "registro_cambios",
    freezeTableName: true,
    timestamps: true,
    updatedAt: false,
    indexes: [
      { fields: ["createdAt"] },
      { fields: ["tabla", "registro_id"] },
      { fields: ["usuario_id"] },
      { fields: ["pedido"] },
    ],
  }
);

export default RegistroCambio;
