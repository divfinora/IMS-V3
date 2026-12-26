const { DataTypes } = require("sequelize");
const sequelize = require("../../config/sqlcon");

const Permission = sequelize.define(
  "Permission",
  {
    module: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },

    action: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },

    key: {
      type: DataTypes.STRING(150),
      allowNull: false,
      unique: true,
    },

    description: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: "permissions",
    schema: "public",
    underscored: true,
    timestamps: true,

    indexes: [
      {
        unique: true,
        fields: ["module", "action"],
      },
    ],
  }
);

module.exports = Permission;