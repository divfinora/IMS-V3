const { DataTypes } = require("sequelize");
const sequelize = require("../../../config/sqlcon");

// PostgreSQL owns this table, including its constraints and generated fields.
module.exports = sequelize.define("V3DeliveryChallan", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  challan_number: { type: DataTypes.TEXT, allowNull: false, unique: true },
  challan_date: { type: DataTypes.DATEONLY, allowNull: false },
  packing_list_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  sales_order_id: { type: DataTypes.INTEGER, allowNull: false },
  branch_id: { type: DataTypes.INTEGER, allowNull: false },
  client_id: { type: DataTypes.INTEGER, allowNull: false },
  vehicle_number: { type: DataTypes.TEXT },
  driver_name: { type: DataTypes.TEXT },
  driver_phone: { type: DataTypes.TEXT },
  transporter_name: { type: DataTypes.TEXT },
  lr_number: { type: DataTypes.TEXT },
  eway_bill_number: { type: DataTypes.TEXT },
  dispatch_date: { type: DataTypes.DATE },
  delivered_at: { type: DataTypes.DATE },
  dispatched_by: { type: DataTypes.INTEGER },
  remarks: { type: DataTypes.TEXT },
  status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'ready_to_dispatch' },
  created_by: { type: DataTypes.BIGINT, allowNull: false },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, {
  schema: "public", tableName: "v3_delivery_challans",
  timestamps: true, createdAt: "created_at", updatedAt: "updated_at"
});
