const { DataTypes } = require("sequelize");
const sequelize = require("../../config/sqlcon");

const Role = sequelize.define(
  "Role",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    name: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,

      validate: {
        isIn: [["super_admin", "employee"]],
      },
    },
  },
  {
    tableName: "roles",
    schema: "public",
    timestamps: false,
  }
);

module.exports = Role;