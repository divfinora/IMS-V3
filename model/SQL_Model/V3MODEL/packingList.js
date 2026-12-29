const { DataTypes } = require("sequelize");
const sequelize = require("../../../config/sqlcon");

// PostgreSQL owns this table, including its constraints and generated fields.
module.exports = sequelize.define(
  "V3PackingList",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    packing_number: { type: DataTypes.TEXT, allowNull: false, unique: true },
    sales_order_id: { type: DataTypes.INTEGER, allowNull: false },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    client_id: { type: DataTypes.INTEGER, allowNull: false },
    total_packages: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
    },
    packed_by: { type: DataTypes.INTEGER, allowNull: false },
    remarks: { type: DataTypes.TEXT },
    request_id: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "packed" },
    print_snapshot: { type: DataTypes.JSONB },
    approval_state: {
      type: DataTypes.TEXT,
      allowNull: false,
      defaultValue: "pending_approval",
    },
    decision_user_id: { type: DataTypes.BIGINT },
    decision_at: { type: DataTypes.DATE },
    decision_reason: { type: DataTypes.TEXT },
    print_dc_number: { type: DataTypes.TEXT },
    print_dc_date: { type: DataTypes.DATEONLY },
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
    tableName: "v3_packing_lists",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);
