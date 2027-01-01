const { DataTypes, Op } = require("sequelize");

const sequelize = require(
  "../../../config/sqlcon"
);

const SalesVoucher = sequelize.define(

  "SalesVoucher",

  {

    // ==========================================
    // PRIMARY KEY
    // ==========================================

    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },


    // ==========================================
    // VOUCHER DETAILS
    // ==========================================

    voucher_no: {
      type: DataTypes.STRING(80),
      allowNull: false,
      unique: true,
    },

    voucher_type: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "incoming",
    },

    voucher_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },


    // ==========================================
    // COMPANY AND STORE
    // ==========================================

    company_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    branch_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },


    // ==========================================
    // CUSTOMER DETAILS
    // ==========================================

    client_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },


    // ==========================================
    // SALES ORDER AND INVOICE
    // ==========================================

    sales_order_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    invoice_id: {
      type: DataTypes.INTEGER,
      allowNull: false,

      references: {
        model: "invoices",
        key: "id",
      },

      onDelete: "RESTRICT",
    },

    invoice_no: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    invoice_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },

    invoice_amount: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
    },


    // ==========================================
    // PAYMENT DETAILS
    // ==========================================

    payment_amount: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,

      validate: {
        min: 0.01,
      },
    },

    payment_mode: {
      type: DataTypes.STRING(30),
      allowNull: false,

      validate: {
        isIn: [[
          "cash",
          "bank_transfer",
          "upi",
          "cheque",
          "card",
          "other",
        ]],
      },
    },


    // ==========================================
    // BANK DETAILS
    // ==========================================

    bank_account_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    bank_name: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    account_last4: {
      type: DataTypes.STRING(4),
      allowNull: true,
    },

    ifsc_code: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    transaction_reference: {
      type: DataTypes.STRING(150),
      allowNull: true,
    },


    // ==========================================
    // CHEQUE DETAILS
    // ==========================================

    cheque_no: {
      type: DataTypes.STRING(40),
      allowNull: true,
    },

    cheque_date: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },


    // ==========================================
    // NARRATION
    // ==========================================

    narration: {
      type: DataTypes.TEXT,
      allowNull: false,
    },


    // ==========================================
    // APPROVAL
    // ==========================================

    status: {
      type: DataTypes.STRING(30),
      allowNull: false,
      defaultValue: "pending_approval",

      validate: {
        isIn: [[
          "pending_approval",
          "approved",
          "rejected",
        ]],
      },
    },

    created_by: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    approved_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    approved_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    rejected_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    rejected_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    rejection_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },


    // ==========================================
    // DUPLICATE REQUEST PROTECTION
    // ==========================================

    request_id: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },

    request_hash: {
      type: DataTypes.STRING(64),
      allowNull: false,
    },


    // ==========================================
    // PDF SNAPSHOT
    // ==========================================

    print_snapshot: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: {},
    },

  },

  {

    tableName: "sales_vouchers",

    schema: "public",

    timestamps: true,

    createdAt: "created_at",

    updatedAt: "updated_at",

    indexes: [

      {
        unique: true,
        fields: ["branch_id", "request_id"],
      },

      {
        fields: [
          "company_id",
          "branch_id",
          "invoice_id",
          "status",
        ],
      },

      {
        fields: ["client_id"],
      },

      {
        fields: ["voucher_date"],
      },

      {
        unique: true,

        fields: [
          "branch_id",
          "payment_mode",
          "transaction_reference",
        ],

        where: {
          status: {
            [Op.in]: [
              "pending_approval",
              "approved",
            ],
          },
        },
      },

    ],

  }

);

module.exports = SalesVoucher;
