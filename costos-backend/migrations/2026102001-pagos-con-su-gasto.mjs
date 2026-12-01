// Los pagos se van a la papelera con su gasto (utils/pagosDeGastoBorrado.js).
// Agrega la marca `borrado_con_el_gasto` y aplica la regla a lo que ya quedó
// suelto: los pagos vivos imputados a un gasto que está en la papelera (en MDF,
// 19 gastos de obra). El flujo de caja ya no los contaba, así que ningún mes
// cambia; dejan de aparecer en la lista de pagos y vuelven si se restaura el
// gasto. Un pago que cubría también otro gasto vivo sigue: solo se va la parte
// del borrado. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  for (const tabla of ["pagos", "pago_imputaciones", "usos_saldo_a_favor"]) {
    const cols = await queryInterface.describeTable(tabla);
    if (!cols.borrado_con_el_gasto) {
      await queryInterface.addColumn(tabla, "borrado_con_el_gasto", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
      console.log(`   ✅ ${tabla}.borrado_con_el_gasto`);
    }
  }
  const cambiadas = async (sql) => {
    const [r] = await queryInterface.sequelize.query(sql);
    return r?.affectedRows ?? 0;
  };
  // La parte de cada pago que era de un gasto que hoy está en la papelera.
  const imps = await cambiadas(`
    UPDATE pago_imputaciones i JOIN gastos g ON g.id = i.gasto_id
       SET i.deletedAt = g.deletedAt, i.borrado_con_el_gasto = 1
     WHERE i.deletedAt IS NULL AND g.deletedAt IS NOT NULL`)
    + await cambiadas(`
    UPDATE pago_imputaciones i JOIN gastos_administrativos g ON g.id = i.gasto_admin_id
       SET i.deletedAt = g.deletedAt, i.borrado_con_el_gasto = 1
     WHERE i.deletedAt IS NULL AND g.deletedAt IS NOT NULL`);
  // El pago que con eso quedó sin ningún gasto vivo se va entero.
  const pagos = await cambiadas(`
    UPDATE pagos p
      JOIN (SELECT pago_id, MAX(deletedAt) AS d FROM pago_imputaciones WHERE borrado_con_el_gasto = 1 GROUP BY pago_id) x ON x.pago_id = p.id
       SET p.deletedAt = x.d, p.borrado_con_el_gasto = 1
     WHERE p.deletedAt IS NULL
       AND NOT EXISTS (SELECT 1 FROM pago_imputaciones v WHERE v.pago_id = p.id AND v.deletedAt IS NULL)`);
  // Y el saldo a favor que usaba vuelve a estar disponible.
  const usos = await cambiadas(`
    UPDATE usos_saldo_a_favor u JOIN pagos p ON p.id = u.pago_id
       SET u.deletedAt = p.deletedAt, u.borrado_con_el_gasto = 1
     WHERE u.deletedAt IS NULL AND p.borrado_con_el_gasto = 1 AND p.deletedAt IS NOT NULL`);
  if (imps || pagos || usos) console.log(`   ✅ a la papelera con su gasto: ${pagos} pagos, ${imps} imputaciones, ${usos} usos de saldo a favor`);
}

export async function down() {}
