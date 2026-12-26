const { DataTypes } = require("sequelize");
const sequelize = require("../../config/sqlcon");

const Stock = sequelize.define(
  "Stock",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    /* ================= BASIC DETAILS ================= */

    item: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },

    category: DataTypes.STRING(255),

    sub_category: DataTypes.STRING(255),

    item_code: DataTypes.STRING(255),

    sku: {
      type: DataTypes.STRING(255),
      unique: true,
    },

    /* ================= PRODUCT PROPERTIES ================= */

    brand: DataTypes.STRING(255),

    model_no: DataTypes.STRING(255),

    serial_no: DataTypes.STRING(255),

    material_grade: DataTypes.STRING(255), // NEW

    color: DataTypes.STRING(255),

    insulation_sheath: DataTypes.STRING(255), // NEW

    type: DataTypes.STRING(255),

    conductor: DataTypes.STRING(255), // NEW

    core_pair: DataTypes.STRING(255), // NEW

    size: DataTypes.STRING(255),

    voltage_grade: DataTypes.STRING(255), // NEW

    standard_is: DataTypes.STRING(255), // NEW

    bundle_size: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },

    unit: {
      type: DataTypes.STRING(100),
      defaultValue: "PCS",
    },

    typical_application: DataTypes.TEXT, // NEW

    item_description: DataTypes.TEXT,

    specification: DataTypes.JSONB,

    /* ================= STOCK DETAILS ================= */

    quantity: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    rate: {
      type: DataTypes.DOUBLE,
      allowNull: false,
    },

    value: {
      type: DataTypes.DOUBLE,
      allowNull: false,
    },

    aging: {
      type: DataTypes.DOUBLE,
      defaultValue: 0,
    },

    min_stock_level: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },

    /* ================= TAX DETAILS ================= */

    hsn: DataTypes.STRING(255),

    gst_percent: {
      type: DataTypes.DOUBLE,
      defaultValue: 18,
    },

    /* ================= PURCHASE DETAILS ================= */

    grn: DataTypes.STRING(255),

    batch_no: DataTypes.STRING(255),

    po_number: {
      type: DataTypes.STRING(255),
      defaultValue: "N/A",
    },

    /* ================= STOCK STATUS ================= */

    status: {
      type: DataTypes.ENUM("GOOD", "DAMAGED", "REPAIRABLE"),
      defaultValue: "GOOD",
    },

    /* ================= OWNERSHIP ================= */

    owner_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    branch_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    /* ================= LOCATION ================= */

    rack_no: DataTypes.STRING(255),

    location: DataTypes.STRING(255),

    /* ================= WARRANTY ================= */

    expiry_date: DataTypes.DATE,

    warranty_months: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
  },
  {
    tableName: "stocks",
    schema: "public",
    underscored: true,
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  }
);

// AUTO CALCULATE VALUE
Stock.beforeValidate((stock) => {
  const qty = Number(stock.quantity) || 0;
  const rate = Number(stock.rate) || 0;

  stock.value = qty * rate;
});

module.exports = Stock;