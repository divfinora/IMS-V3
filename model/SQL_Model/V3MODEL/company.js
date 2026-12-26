const { DataTypes } = require("sequelize");
const sequelize = require("../../../config/sqlcon");

const Company = sequelize.define(
  "Company",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    company_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },

    company_code: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,
    },

    legal_name: DataTypes.STRING(255),

    email: {
      type: DataTypes.STRING(255),
      validate: {
        isEmail: true,
      },
    },

    phone: DataTypes.STRING(20),

    gst_number: DataTypes.STRING(20),

    pan_number: DataTypes.STRING(20),

    address: DataTypes.TEXT,

    city: DataTypes.STRING(100),

    state: DataTypes.STRING(100),

    pincode: DataTypes.STRING(10),

    country: {
      type: DataTypes.STRING(100),
      defaultValue: "India",
    },

    logo: DataTypes.TEXT,

    status: {
      type: DataTypes.ENUM("ACTIVE", "INACTIVE"),
      allowNull: false,
      defaultValue: "ACTIVE",
    },

    created_by: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    updated_by: DataTypes.INTEGER,
  },
  {
    tableName: "companies",
    schema: "public",
    underscored: true,
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  }
);

module.exports = Company;