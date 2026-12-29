const { DataTypes } = require("sequelize");
const sequelize = require("../../../config/sqlcon");

// PostgreSQL owns this table, including its constraints and generated fields.
module.exports = sequelize.define(
  "V3SalesOrder",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    so_number: { type: DataTypes.TEXT, allowNull: false, unique: true },
   quotation_id: {
  type: DataTypes.INTEGER,
  allowNull: true,
  unique: true,
},
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    client_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_po_number: { type: DataTypes.TEXT },
    billing_address: { type: DataTypes.TEXT },
    shipping_address: { type: DataTypes.TEXT },
    payment_terms: { type: DataTypes.TEXT },
    place_of_supply: { type: DataTypes.TEXT },
    expected_delivery_date: { type: DataTypes.DATEONLY },
    remarks: { type: DataTypes.TEXT },
    subtotal: {
      type: DataTypes.DECIMAL(20, 2),
      allowNull: false,
      defaultValue: 0,
    },
    gst_amount: {
      type: DataTypes.DECIMAL(20, 2),
      allowNull: false,
      defaultValue: 0,
    },
    total_amount: {
      type: DataTypes.DECIMAL(20, 2),
      allowNull: false,
      defaultValue: 0,
    },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "pending" },
    previous_status: { type: DataTypes.TEXT },
    hold_reason: { type: DataTypes.TEXT },
    cancellation_reason: { type: DataTypes.TEXT },
    created_by: { type: DataTypes.INTEGER, allowNull: false },
    confirmed_by: { type: DataTypes.INTEGER },
    confirmed_at: { type: DataTypes.DATE },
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
    tableName: "v3_sales_orders",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);
