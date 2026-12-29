const { DataTypes } = require("sequelize");
const sequelize = require("../../../config/sqlcon");

// PostgreSQL owns this table, including its constraints and generated fields.
module.exports = sequelize.define(
  "V3PackingListItem",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    packing_list_id: { type: DataTypes.INTEGER, allowNull: false },
    sales_order_item_id: { type: DataTypes.INTEGER, allowNull: false },
    stock_id: { type: DataTypes.INTEGER, allowNull: false },
    product_name: { type: DataTypes.TEXT, allowNull: false },
    package_number: { type: DataTypes.TEXT },
    batch_no: { type: DataTypes.TEXT },
    serial_no: { type: DataTypes.TEXT },
    unit: { type: DataTypes.TEXT },
    quantity: { type: DataTypes.DECIMAL(18, 3), allowNull: false },
    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    schema: "public",
    tableName: "v3_packing_list_items",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: false,
  },
);
