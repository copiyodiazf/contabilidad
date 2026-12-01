// Los bancos de cada empresa, y el CUIT de los proveedores en un solo formato.
//
// La tabla de bancos arranca con los que la empresa ya escribió en sus cheques
// y en sus cuentas, juntando las variantes ("Bse" y "BSE" son el mismo) y
// quedándose con la forma más usada. Así el listado no arranca vacío y lo que
// ya estaba cargado se sigue encontrando.
//
// El CUIT de los proveedores pasa a guardarse solo con dígitos: "20-12345678-6"
// y "20123456786" tienen que ser el mismo proveedor, porque es por CUIT que se
// sincronizan MDF y Falube.
//
// Idempotente: crea la tabla solo si no está, carga los bancos solo si está
// vacía, y normalizar un CUIT ya normalizado no lo cambia.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (!tablas.includes("bancos")) {
    await qi.createTable("bancos", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      nombre: { type: Sequelize.STRING(100), allowNull: false },
      activo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    console.log("   ✅ bancos");
  }

  // La carga inicial, desde lo que ya se escribió.
  const [[{ n }]] = await qi.sequelize.query("SELECT COUNT(*) n FROM bancos");
  if (Number(n) === 0) {
    const fuentes = [];
    if (tablas.includes("cheques")) {
      fuentes.push("SELECT TRIM(banco) b FROM cheques WHERE banco IS NOT NULL AND TRIM(banco) <> ''");
    }
    if (tablas.includes("cuentas_bancarias")) {
      fuentes.push("SELECT TRIM(banco) b FROM cuentas_bancarias WHERE banco IS NOT NULL AND TRIM(banco) <> ''");
    }
    if (fuentes.length) {
      const [filas] = await qi.sequelize.query(
        `SELECT b, COUNT(*) veces FROM (${fuentes.join(" UNION ALL ")}) x GROUP BY b ORDER BY veces DESC`
      );
      // Una sola forma por banco: la más usada gana.
      const elegidos = new Map();
      for (const f of filas) {
        const clave = String(f.b).toLowerCase();
        if (!elegidos.has(clave)) elegidos.set(clave, f.b);
      }
      const ahora = new Date();
      for (const nombre of elegidos.values()) {
        await qi.bulkInsert("bancos", [{ nombre, activo: true, createdAt: ahora, updatedAt: ahora }]);
      }
      if (elegidos.size) console.log(`   ✅ ${elegidos.size} banco(s) tomados de los cheques ya cargados`);
    }
  }

  // El CUIT de los proveedores, solo dígitos.
  if (tablas.includes("proveedores")) {
    const [provs] = await qi.sequelize.query("SELECT id, cuit FROM proveedores WHERE cuit IS NOT NULL");
    for (const p of provs) {
      const d = String(p.cuit).replace(/\D/g, "");
      const nuevo = d || null;
      if (nuevo !== p.cuit) {
        await qi.sequelize.query("UPDATE proveedores SET cuit = ? WHERE id = ?", { replacements: [nuevo, p.id] });
      }
    }
  }
}

export async function down() {}
