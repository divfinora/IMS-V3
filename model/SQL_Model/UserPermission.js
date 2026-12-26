const { DataTypes } = require("sequelize");
const sequelize = require("../../config/sqlcon");

const UserPermission = sequelize.define(
  "UserPermission",
  {
    user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,

      references: {
        model: {
          tableName: "users",
          schema: "public",
        },
        key: "id",
      },

      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },

    permission_id: {
      type: DataTypes.INTEGER,
      allowNull: false,

      references: {
        model: {
          tableName: "permissions",
          schema: "public",
        },
        key: "id",
      },

      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },

    is_enabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },

    updated_by: {
      type: DataTypes.INTEGER,
      allowNull: true,

      references: {
        model: {
          tableName: "users",
          schema: "public",
        },
        key: "id",
      },

      onDelete: "SET NULL",
    },
  },
  {
    tableName: "user_permissions",
    schema: "public",
    underscored: true,
    timestamps: true,

    indexes: [
      {
        unique: true,
        fields: [
          "user_id",
          "permission_id",
        ],
      },
      {
        fields: ["permission_id"],
      },
    ],
  }
);

module.exports = UserPermission;