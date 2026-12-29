const { DataTypes } = require("sequelize");

// =====================================================
// RFQ MASTER MODEL
// =====================================================

module.exports = (sequelize) => {
  const RFQ = sequelize.define(
    "RFQ",
    {
      // PRIMARY KEY

      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },

      // BASIC RFQ INFORMATION

      rfqNumber: {
        type: DataTypes.STRING(100),
        field: "rfq_number",
        allowNull: false,
        unique: true,
      },

      rfqDate: {
        type: DataTypes.DATEONLY,
        field: "rfq_date",
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },

      companyName: {
        type: DataTypes.STRING(255),
        field: "company_name",
        allowNull: false,
        validate: {
          notEmpty: true,
        },
      },

      companyId: {
        type: DataTypes.STRING(100),
        field: "company_id",
        allowNull: true,
      },

      branchId: {
        type: DataTypes.STRING(100),
        field: "branch_id",
        allowNull: true,
      },

      referenceNumber: {
        type: DataTypes.STRING(100),
        field: "reference_number",
        allowNull: true,
      },

      department: {
        type: DataTypes.STRING(150),
        allowNull: true,
      },

      requiredBy: {
        type: DataTypes.DATEONLY,
        field: "required_by",
        allowNull: false,
      },

      // SUPPLIER INFORMATION

      supplierName: {
        type: DataTypes.STRING(255),
        field: "supplier_name",
        allowNull: true,
      },

      supplierGstin: {
        type: DataTypes.STRING(15),
        field: "supplier_gstin",
        allowNull: true,
      },

      billingAddress: {
        type: DataTypes.TEXT,
        field: "billing_address",
        allowNull: true,
      },

      deliveryAddress: {
        type: DataTypes.TEXT,
        field: "delivery_address",
        allowNull: false,
        validate: {
          notEmpty: true,
        },
      },

      paymentTerms: {
        type: DataTypes.STRING(255),
        field: "payment_terms",
        allowNull: true,
      },

      // =================================================
      // MATERIAL DETAILS
      // =================================================

      items: {
        type: DataTypes.JSON,
        allowNull: false,
        defaultValue: [],

        validate: {
          isValidItems(value) {
            if (
              !Array.isArray(value) ||
              value.length === 0
            ) {
              throw new Error(
                "At least one material is required"
              );
            }

            const itemIds = new Set();

            value.forEach((item, index) => {
              const row = index + 1;

              if (
                !item ||
                typeof item !== "object" ||
                Array.isArray(item)
              ) {
                throw new Error(
                  `Invalid material at row ${row}`
                );
              }

              if (
                typeof item.itemId !== "string" ||
                !item.itemId.trim() ||
                itemIds.has(item.itemId)
              ) {
                throw new Error(
                  `Invalid or duplicate item ID at row ${row}`
                );
              }

              itemIds.add(item.itemId);

              if (
                typeof item.itemCode !== "string" ||
                !item.itemCode.trim()
              ) {
                throw new Error(
                  `Item code is required at row ${row}`
                );
              }

              if (
                typeof item.materialDescription !== "string" ||
                !item.materialDescription.trim()
              ) {
                throw new Error(
                  `Material description is required at row ${row}`
                );
              }

              if (
                typeof item.quantity !== "number" ||
                !Number.isFinite(item.quantity) ||
                item.quantity <= 0
              ) {
                throw new Error(
                  `Invalid quantity at row ${row}`
                );
              }

              if (
                typeof item.uom !== "string" ||
                !item.uom.trim()
              ) {
                throw new Error(
                  `UOM is required at row ${row}`
                );
              }

              if (
                typeof item.receivedQuantity !== "number" ||
                !Number.isFinite(item.receivedQuantity) ||
                item.receivedQuantity < 0
              ) {
                throw new Error(
                  `Invalid received quantity at row ${row}`
                );
              }

              if (
                item.receivedQuantity > item.quantity
              ) {
                throw new Error(
                  `Received quantity exceeds required quantity at row ${row}`
                );
              }
            });
          },
        },
      },

      remarks: {
        type: DataTypes.TEXT,
        allowNull: true,
      },

      // =================================================
      // SUPER ADMIN APPROVAL
      // =================================================

      approvalStatus: {
        type: DataTypes.STRING(20),
        field: "approval_status",
        allowNull: false,
        defaultValue: "pending",

        validate: {
          isIn: [
            ["pending", "approved", "rejected"],
          ],
        },
      },

      approvedBy: {
        type: DataTypes.STRING(255),
        field: "approved_by",
        allowNull: true,
      },

      approvedAt: {
        type: DataTypes.DATE,
        field: "approved_at",
        allowNull: true,
      },

      rejectedBy: {
        type: DataTypes.STRING(255),
        field: "rejected_by",
        allowNull: true,
      },

      rejectedAt: {
        type: DataTypes.DATE,
        field: "rejected_at",
        allowNull: true,
      },

      rejectionReason: {
        type: DataTypes.TEXT,
        field: "rejection_reason",
        allowNull: true,
      },

      // =================================================
      // INVENTORY RECEIVING STATUS
      // =================================================

      status: {
        type: DataTypes.ENUM(
          "pending",
          "partially_received",
          "completed"
        ),
        allowNull: false,
        defaultValue: "pending",
      },

      // CREATED BY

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

    // MODEL CONFIGURATION

    {
      tableName: "rfqs",
      timestamps: true,
      underscored: true,

      createdAt: "createdAt",
      updatedAt: "updatedAt",

      indexes: [
        {
          name: "rfqs_status",
          fields: ["status"],
        },
        {
          name: "rfqs_created_by",
          fields: ["created_by"],
        },
        {
          name: "rfqs_rfq_date",
          fields: ["rfq_date"],
        },
        {
          name: "rfqs_company_name",
          fields: ["company_name"],
        },
        {
          name: "rfqs_approval_status",
          fields: ["approval_status"],
        },
        {
          name: "rfqs_company_branch",
          fields: ["company_id", "branch_id"],
        },
      ],
    }
  );

  return RFQ;
};