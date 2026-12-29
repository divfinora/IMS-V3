const { DataTypes } = require("sequelize");
const sequelize = require("../../../config/sqlcon");

// PostgreSQL owns this table, including its constraints and generated fields.
module.exports = sequelize.define(
  "V3SalesOrderItem",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    sales_order_id: { type: DataTypes.INTEGER, allowNull: false },
    stock_id: { type: DataTypes.INTEGER, allowNull: false },
    category: { type: DataTypes.TEXT },
    sub_category: { type: DataTypes.TEXT },
    product_name: { type: DataTypes.TEXT, allowNull: false },
    item_code: { type: DataTypes.TEXT },
    sku: { type: DataTypes.TEXT },
    model_no: { type: DataTypes.TEXT },
    material_grade: { type: DataTypes.TEXT },
    color: { type: DataTypes.TEXT },
    insulation_sheath: { type: DataTypes.TEXT },
    type: { type: DataTypes.TEXT },
    conductor: { type: DataTypes.TEXT },
    core_pair: { type: DataTypes.TEXT },
    size: { type: DataTypes.TEXT },
    voltage_grade: { type: DataTypes.TEXT },
    standard_is: { type: DataTypes.TEXT },
    bundle_size: { type: DataTypes.TEXT },
    unit: { type: DataTypes.TEXT },
    typical_application: { type: DataTypes.TEXT },
    brand: { type: DataTypes.TEXT },
    hsn: { type: DataTypes.TEXT },
    item_description: { type: DataTypes.TEXT },
    serial_no: { type: DataTypes.TEXT },
    batch_no: { type: DataTypes.TEXT },
    specification: { type: DataTypes.JSONB, defaultValue: {} },
    ordered_quantity: { type: DataTypes.DECIMAL(18, 3), allowNull: false },
    packed_quantity: {
      type: DataTypes.DECIMAL(18, 3),
      allowNull: false,
      defaultValue: 0,
    },
    dispatched_quantity: {
      type: DataTypes.DECIMAL(18, 3),
      allowNull: false,
      defaultValue: 0,
    },
    cancelled_quantity: {
      type: DataTypes.DECIMAL(18, 3),
      allowNull: false,
      defaultValue: 0,
    },
    pending_packing_quantity: {
      type: DataTypes.DECIMAL(18, 3),
      set() {
        throw new Error("Database-generated quantity");
      },
    },
    pending_dispatch_quantity: {
      type: DataTypes.DECIMAL(18, 3),
      set() {
        throw new Error("Database-generated quantity");
      },
    },
    unit_price: { type: DataTypes.DECIMAL(20, 2), allowNull: false },
    gst_percent: { type: DataTypes.DECIMAL(7, 2), defaultValue: 0 },
    gst_amount: { type: DataTypes.DECIMAL(20, 2), defaultValue: 0 },
    subtotal: { type: DataTypes.DECIMAL(20, 2), defaultValue: 0 },
    total_amount: { type: DataTypes.DECIMAL(20, 2), defaultValue: 0 },
    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    updated_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    schema: "public",
    tableName: "v3_sales_order_items",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);
