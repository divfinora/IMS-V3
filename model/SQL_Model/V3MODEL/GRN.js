const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const GRN = sequelize.define(
    "GRN",
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },

      grnNumber: {
        type: DataTypes.STRING(100),
        field: "grn_number",
        allowNull: false,
        unique: true,
      },

      // RFQ REFERENCE

      rfqId: {
        type: DataTypes.UUID,
        field: "rfq_id",
        allowNull: false,
        references: {
          model: "rfqs",
          key: "id",
        },
        onDelete: "RESTRICT",
        onUpdate: "CASCADE",
      },

      rfqNumber: {
        type: DataTypes.STRING(100),
        field: "rfq_number",
        allowNull: false,
      },

      // COMPANY AND BRANCH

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

      rfqDetails: {
        type: DataTypes.JSONB,
        field: "rfq_details",
        allowNull: false,
      },

      // INVOICE DETAILS

      invoiceNumber: {
        type: DataTypes.STRING(150),
        field: "invoice_number",
        allowNull: false,
      },

      invoiceFileName: {
        type: DataTypes.STRING(255),
        field: "invoice_file_name",
        allowNull: false,
      },

      invoiceMimeType: {
        type: DataTypes.STRING(100),
        field: "invoice_mime_type",
        allowNull: false,
      },

      invoiceSize: {
        type: DataTypes.INTEGER,
        field: "invoice_size",
        allowNull: false,
      },

      invoiceData: {
        type: DataTypes.BLOB,
        field: "invoice_data",
        allowNull: false,
      },

      receivingDate: {
        type: DataTypes.DATEONLY,
        field: "receiving_date",
        allowNull: false,
      },

      // MATERIAL DETAILS

      items: {
        type: DataTypes.JSONB,
        allowNull: false,

        validate: {
          notEmptyItems(value) {
            if (
              !Array.isArray(value) ||
              value.length === 0
            ) {
              throw new Error(
                "At least one receiving item is required"
              );
            }
          },
        },
      },

      // SUPER ADMIN APPROVAL

      totalTaxableAmount: {
        type: DataTypes.DECIMAL(20, 2),
        field: "total_taxable_amount",
        allowNull: true,
      },
      totalGstAmount: {
        type: DataTypes.DECIMAL(20, 2),
        field: "total_gst_amount",
        allowNull: true,
      },
      grandTotal: {
        type: DataTypes.DECIMAL(20, 2),
        field: "grand_total",
        allowNull: true,
      },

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

      inventoryPostedAt: {
        type: DataTypes.DATE,
        field: "inventory_posted_at",
        allowNull: true,
      },

      // DUPLICATE REQUEST PROTECTION

      requestId: {
        type: DataTypes.UUID,
        field: "request_id",
        allowNull: false,
      },

      requestHash: {
        type: DataTypes.STRING(64),
        field: "request_hash",
        allowNull: false,
      },

      createdBy: {
        type: DataTypes.STRING(100),
        field: "created_by",
        allowNull: false,
      },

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
      tableName: "grns",

      timestamps: true,
      underscored: true,

      createdAt: "createdAt",
      updatedAt: "updatedAt",

      defaultScope: {
        attributes: {
          exclude: [
            "invoiceData",
            "requestHash",
          ],
        },
      },

      indexes: [
        {
          name: "grns_rfq_id",
          fields: ["rfq_id"],
        },

        {
          name: "grns_company_branch",
          fields: [
            "company_id",
            "branch_id",
          ],
        },

        {
          name: "grns_unique_invoice_rfq",
          unique: true,
          fields: [
            "rfq_id",
            "invoice_number",
          ],
        },

        {
          name: "grns_unique_request",
          unique: true,
          fields: [
            "company_id",
            "branch_id",
            "request_id",
          ],
        },

        {
          name: "grns_approval_status",
          fields: ["approval_status"],
        },

        {
          name: "grns_rfq_approval",
          fields: [
            "rfq_id",
            "approval_status",
          ],
        },
      ],
    }
  );

  return GRN;
};