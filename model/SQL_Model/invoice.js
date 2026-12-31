const { DataTypes } = require("sequelize");

const sequelize = require("../../config/sqlcon");

const Invoice = sequelize.define(

  "Invoice",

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
    // QUOTATION
    // ==========================================

    quotation_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      unique: true,
    },

    quotation_no: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    // ==========================================
    // SALES ORDER
    // ==========================================

    sales_order_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    // ==========================================
    // DELIVERY CHALLAN
    // ==========================================

    delivery_challan_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    // ==========================================
    // CLIENT AND BRANCH
    // ==========================================

    client_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    branch_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // ==========================================
    // INVOICE NUMBER
    // ==========================================

    invoice_no: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },

    // ==========================================
    // AMOUNT
    // ==========================================

    total_amount: {
      type: DataTypes.DOUBLE,
      allowNull: false,
      defaultValue: 0,
    },

    gst_amount: {
      type: DataTypes.DOUBLE,
      allowNull: false,
      defaultValue: 0,
    },

    // ==========================================
    // DISCOUNT
    // ==========================================

    discount_percent: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 0,

      validate: {
        min: 0,
        max: 100,
      },
    },

    discount_amount: {
      type: DataTypes.DECIMAL(18, 2),
      allowNull: false,
      defaultValue: 0,

      validate: {
        min: 0,
      },
    },

    // ==========================================
    // INVOICE STATUS
    // ==========================================

    status: {
      type: DataTypes.ENUM(
        "draft",
        "final",
        "paid"
      ),

      defaultValue: "draft",
    },

    // ==========================================
    // WORKFLOW STATUS
    // ==========================================

    workflow_state: {
      type: DataTypes.TEXT,
      allowNull: true,

      validate: {
        isIn: [[
          "eway_pending",
          "pending_approval",
          "completed",
          "rejected",
        ]],
      },
    },

    // ==========================================
    // E-WAY BILL DETAILS
    // ==========================================

    eway_bill_no: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    eway_bill_date: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    eway_valid_until: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    transporter_name: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    transporter_id: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    vehicle_number: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    // ==========================================
    // EMPLOYEE SUBMISSION
    // ==========================================

    submitted_by: {
      type: DataTypes.BIGINT,
      allowNull: true,
    },

    submitted_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    invoice_no: {

  type: DataTypes.STRING,

  allowNull: false,

  unique: true,

},
    // ==========================================
    // ADMIN APPROVAL
    // ==========================================

    reviewed_by: {
      type: DataTypes.BIGINT,
      allowNull: true,
    },

    reviewed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    rejection_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    // ==========================================
    // INVOICE SNAPSHOT
    // ==========================================

    v3_data: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    // ==========================================
    // E-INVOICE
    // ==========================================

    irn: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    ack_no: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    ack_date: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    bank_account_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    qr_code: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

  },

  {
    tableName: "invoices",

    schema: "public",

    underscored: true,

    timestamps: true,

    createdAt: "created_at",

    updatedAt: "updated_at",
  }

);

module.exports = Invoice;
