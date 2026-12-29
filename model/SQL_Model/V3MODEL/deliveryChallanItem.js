const { DataTypes } = require("sequelize");
const sequelize = require("../../../config/sqlcon");

// PostgreSQL owns this table, including its constraints and generated fields.
module.exports = sequelize.define("V3DeliveryChallanItem", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  delivery_challan_id: { type: DataTypes.INTEGER, allowNull: false },
  packing_list_item_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  sales_order_item_id: { type: DataTypes.INTEGER, allowNull: false },
  stock_id: { type: DataTypes.INTEGER, allowNull: false },
  product_name: { type: DataTypes.TEXT, allowNull: false },
  quantity: { type: DataTypes.DECIMAL(18,3), allowNull: false },
  unit: { type: DataTypes.TEXT },
  batch_no: { type: DataTypes.TEXT },
  serial_no: { type: DataTypes.TEXT },
  package_number: { type: DataTypes.TEXT },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, {
  schema: "public", tableName: "v3_delivery_challan_items",
  timestamps: true, createdAt: "created_at", updatedAt: false
});
