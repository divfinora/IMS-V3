const { DataTypes } = require("sequelize");
const sequelize = require("../../config/sqlcon");

const ClientLedger = sequelize.define(
  "ClientLedger",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    client_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    branch_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    type: {
      type: DataTypes.ENUM("SALE", "PAYMENT", "ADJUSTMENT"),
      allowNull: false,
    },

    amount: {
      type: DataTypes.FLOAT,
      allowNull: false,
    },

    invoice_no: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    remark: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    tableName: "client_ledger",
    schema: "public",
    timestamps: true,
    underscored: true,
  }
);

module.exports = ClientLedger;