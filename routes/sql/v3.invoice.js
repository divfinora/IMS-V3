const { DataTypes } = require("sequelize");

const sequelize = require("../../config/sqlcon");

const InvoiceItem = sequelize.define(

  "InvoiceItem",

  {

    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    invoice_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    product_name: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    quantity: {
      type: DataTypes.DECIMAL,
      allowNull: true,
    },

    unit_price: {
      type: DataTypes.DOUBLE,
      allowNull: true,
    },

    // ==========================================
    // DISCOUNT
    // ==========================================

    discount_percent: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 0,

      validate: {
        min: 0,
        max: 100,
      },
    },

    discount_amount: {
      type: DataTypes.DECIMAL(18, 2),
      allowNull: false,
      defaultValue: 0,

      validate: {
        min: 0,
      },
    },

    // ==========================================
    // SUBTOTAL
    // ==========================================

    subtotal: {
      type: DataTypes.DOUBLE,
      allowNull: true,
    },

  },

  {
    tableName: "invoice_items",

    schema: "public",

    timestamps: true,

    createdAt: "created_at",

    updatedAt: "updated_at",
  }

);

module.exports = InvoiceItem;
