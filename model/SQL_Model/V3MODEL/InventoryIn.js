const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const InventoryIn = sequelize.define(
    "InventoryIn",
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },

      // RFQ REFERENCE

      rfqId: {
        type: DataTypes.UUID,
        field: "rfq_id",
        allowNull: true,
        references: {
          model: "rfqs",
          key: "id",
        },
        onDelete: "RESTRICT",
        onUpdate: "CASCADE",
      },

      // GRN REFERENCE

      grnId: {
        type: DataTypes.UUID,
        field: "grn_id",
        allowNull: true,
        references: {
          model: "grns",
          key: "id",
        },
        onDelete: "RESTRICT",
        onUpdate: "CASCADE",
      },

      rfqItemId: {
        type: DataTypes.STRING(100),
        field: "rfq_item_id",
        allowNull: true,
      },

      // INVENTORY IN INFORMATION

      inventoryInNumber: {
        type: DataTypes.STRING(100),
        field: "inventory_in_number",
        allowNull: false,
        unique: true,
      },

      inDate: {
        type: DataTypes.DATEONLY,
        field: "in_date",
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },

      // BASIC PRODUCT INFORMATION

      category: {
        type: DataTypes.STRING(150),
        allowNull: false,
        validate: {
          notEmpty: true,
        },
      },

      subCategory: {
        type: DataTypes.STRING(150),
        field: "sub_category",
        allowNull: true,
      },

      productName: {
        type: DataTypes.STRING(255),
        field: "product_name",
        allowNull: false,
        validate: {
          notEmpty: true,
        },
      },

      productCode: {
        type: DataTypes.STRING(150),
        field: "product_code",
        allowNull: false,
        validate: {
          notEmpty: true,
        },
      },

      brand: {
        type: DataTypes.STRING(150),
        allowNull: true,
      },

      hsnCode: {
        type: DataTypes.STRING(8),
        field: "hsn_code",
        allowNull: true,

        validate: {
          is: /^[0-9]{4,8}$/,
        },
      },

      // TECHNICAL SPECIFICATIONS

      materialGrade: {
        type: DataTypes.STRING(150),
        field: "material_grade",
        allowNull: true,
      },

      color: {
        type: DataTypes.STRING(100),
        allowNull: true,
      },

      insulationSheath: {
        type: DataTypes.STRING(150),
        field: "insulation_sheath",
        allowNull: true,
      },

      type: {
        type: DataTypes.STRING(150),
        allowNull: true,
      },

      conductor: {
        type: DataTypes.STRING(150),
        allowNull: true,
      },

      corePair: {
        type: DataTypes.STRING(100),
        field: "core_pair",
        allowNull: true,
      },

      size: {
        type: DataTypes.STRING(100),
        allowNull: true,
      },

      voltageGrade: {
        type: DataTypes.STRING(100),
        field: "voltage_grade",
        allowNull: true,
      },

      standardIS: {
        type: DataTypes.STRING(150),
        field: "standard_is",
        allowNull: true,
      },

      typicalPackingLength: {
        type: DataTypes.STRING(150),
        field: "typical_packing_length",
        allowNull: true,
      },

      // USAGE AND IDENTIFICATION

      usage: {
        type: DataTypes.STRING(150),
        allowNull: true,
      },

      typicalApplication: {
        type: DataTypes.TEXT,
        field: "typical_application",
        allowNull: true,
      },

      itemDescription: {
        type: DataTypes.TEXT,
        field: "item_description",
        allowNull: true,
      },

      // RECEIVING QUANTITY

      quantity: {
        type: DataTypes.DECIMAL(16, 3),
        allowNull: false,

        validate: {
          min: 0.001,
        },
      },

      uom: {
        type: DataTypes.STRING(50),
        allowNull: false,

        validate: {
          notEmpty: true,
        },
      },

      // COMPANY AND BRANCH

      unitPrice: {
        type: DataTypes.DECIMAL(16, 4),
        field: "unit_price",
        allowNull: true,
      },
      gstPercent: {
        type: DataTypes.DECIMAL(5, 2),
        field: "gst_percent",
        allowNull: true,
      },
      taxableAmount: {
        type: DataTypes.DECIMAL(20, 2),
        field: "taxable_amount",
        allowNull: true,
      },
      gstAmount: {
        type: DataTypes.DECIMAL(20, 2),
        field: "gst_amount",
        allowNull: true,
      },
      totalAmount: {
        type: DataTypes.DECIMAL(20, 2),
        field: "total_amount",
        allowNull: true,
      },

      companyId: {
        type: DataTypes.STRING(100),
        field: "company_id",
        allowNull: false,
      },

      branchId: {
        type: DataTypes.STRING(100),
        field: "branch_id",
        allowNull: false,
      },

      createdBy: {
        type: DataTypes.STRING(100),
        field: "created_by",
        allowNull: false,
      },

      // TIMESTAMPS

      createdAt: {
        type: DataTypes.DATE,
        field: "created_at",
        allowNull: false,
      },

      updatedAt: {
        type: DataTypes.DATE,
        field: "updated_at",
        allowNull: false,
      },
    },

    {
      tableName: "inventory_ins",
      timestamps: true,
      underscored: true,

      createdAt: "createdAt",
      updatedAt: "updatedAt",

      indexes: [
        {
          name: "inventory_ins_company_branch",
          fields: [
            "company_id",
            "branch_id",
          ],
        },

        {
          name: "inventory_ins_product_code",
          fields: ["product_code"],
        },

        {
          name: "inventory_ins_category",
          fields: ["category"],
        },

        {
          name: "inventory_ins_in_date",
          fields: ["in_date"],
        },

        {
          name: "inventory_ins_created_by",
          fields: ["created_by"],
        },

        {
          name: "inventory_ins_rfq_id",
          fields: ["rfq_id"],
        },

        {
          name: "inventory_ins_grn_id",
          fields: ["grn_id"],
        },

        {
          name: "inventory_ins_grn_item_unique",
          unique: true,
          fields: [
            "grn_id",
            "rfq_item_id",
          ],
        },
      ],
    }
  );

  return InventoryIn;
};