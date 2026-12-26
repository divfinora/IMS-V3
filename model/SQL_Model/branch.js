const { DataTypes } = require("sequelize");
const sequelize = require("../../config/sqlcon");

const Branch = sequelize.define(
  "Branch",
  {
    /* ================= PRIMARY KEY ================= */

    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    /* ================= COMPANY DETAILS ================= */

    company_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "companies",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "CASCADE",
    },

    /* ================= BRANCH DETAILS ================= */

    name: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    code: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    state: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    type: {
      type: DataTypes.ENUM(
        "HEAD_OFFICE",
        "WAREHOUSE",
        "RETAIL",
        "FRANCHISE"
      ),
      allowNull: false,
    },

    status: {
      type: DataTypes.ENUM("ACTIVE", "INACTIVE"),
      allowNull: false,
      defaultValue: "ACTIVE",
    },

    location: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    /* ================= ADDRESS DETAILS ================= */

    address: DataTypes.TEXT,

    city: DataTypes.STRING(100),

    pincode: DataTypes.STRING(10),

    gst_number: DataTypes.STRING(20),

    /* ================= CONTACT DETAILS ================= */

    contact_number: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    email: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    /* ================= AUDIT DETAILS ================= */

    created_by: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    updated_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    tableName: "branches",
    schema: "public",
    underscored: true,
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",

    indexes: [
      {
        unique: true,
        fields: ["company_id", "code"],
      },
    ],
  }
);

module.exports = Branch;