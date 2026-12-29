const sequelize = require("../../config/sqlcon");

// =====================================================
// V3 SALES MODELS
// =====================================================

const V3SalesOrder = require("./V3MODEL/salesOrder");
const V3SalesOrderItem = require("./V3MODEL/salesOrderItem");
const V3PackingList = require("./V3MODEL/packingList");
const V3PackingListItem = require("./V3MODEL/packingListItem");
const V3DeliveryChallan = require("./V3MODEL/deliveryChallan");
const V3DeliveryChallanItem = require("./V3MODEL/deliveryChallanItem");

// =====================================================
// EXISTING MODELS
// =====================================================

const User = require("./user");
const Role = require("./role");
const Stock = require("./stock.record");
const Branch = require("./branch");
const Company = require("../SQL_Model/V3MODEL/company");
const StockMovement = require("./stockmovement");
const Ledger = require("./ladger");

const Client = require("./client");
const ClientLedger = require("./client.ladger");

const BatchTimeline = require("./timeline");

const {
  Quotation,
  QuotationItem,
} = require("./Quotation");

const Invoice = require("./invoice");
const InvoiceItem = require("./InvoiceItem");

const Notification = require("./notification");
const PasswordReset = require("./passwordreset");
const RecentActivity = require("./recentactivity");
const SystemSetting = require("./systemSetting");
const SecurityActivity = require("./securityactivity");

const InventoryBatch = require("./InventoryBatch");

const DeliveryChallan =
  require("./deliveryChallan")(sequelize);

const DeliveryChallanItem =
  require("./deliveryChallanItems")(sequelize);

const BranchBankAccount =
  require("./BranchBankAccount");

// =====================================================
// V3 MODELS - RFQ, GRN AND INVENTORY IN
// =====================================================

const RFQ = require("./V3MODEL/RFQ")(sequelize);

const GRN = require("./V3MODEL/GRN")(sequelize);

const InventoryIn =
  require("./V3MODEL/InventoryIn")(sequelize);

// =====================================================
// USER
// =====================================================

User.belongsTo(Role, {
  foreignKey: "role_id",
  as: "role",
});

Role.hasMany(User, {
  foreignKey: "role_id",
  as: "users",
});

Branch.hasMany(User, {
  foreignKey: "branch_id",
  as: "users",
});

User.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

// =====================================================
// COMPANY AND BRANCH
// =====================================================

Company.hasMany(Branch, {
  foreignKey: "company_id",
  as: "stores",
  onDelete: "RESTRICT",
  onUpdate: "CASCADE",
});

Branch.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
  onDelete: "RESTRICT",
  onUpdate: "CASCADE",
});

// =====================================================
// STOCK MOVEMENT
// =====================================================

Stock.hasMany(StockMovement, {
  foreignKey: "stock_id",
  as: "movements",
});

StockMovement.belongsTo(Stock, {
  foreignKey: "stock_id",
  as: "stock",
});

// =====================================================
// STOCK
// =====================================================

Branch.hasMany(Stock, {
  foreignKey: "branch_id",
  as: "stocks",
});

Stock.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

User.hasMany(Stock, {
  foreignKey: "owner_id",
  as: "stocks",
});

Stock.belongsTo(User, {
  foreignKey: "owner_id",
  as: "owner",
});

// =====================================================
// INVENTORY BATCH RELATIONS
// =====================================================

// Stock to InventoryBatch

Stock.hasMany(InventoryBatch, {
  foreignKey: "stock_id",
  as: "batches",
});

InventoryBatch.belongsTo(Stock, {
  foreignKey: "stock_id",
  as: "stock",
});

// Branch to InventoryBatch

Branch.hasMany(InventoryBatch, {
  foreignKey: "branch_id",
  as: "inventoryBatches",
});

InventoryBatch.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

// Parent Child Batch Relation

InventoryBatch.belongsTo(InventoryBatch, {
  foreignKey: "parent_batch_id",
  as: "parentBatch",
});

InventoryBatch.hasMany(InventoryBatch, {
  foreignKey: "parent_batch_id",
  as: "childBatches",
});

// Batch to Movements

InventoryBatch.hasMany(StockMovement, {
  foreignKey: "batch_id",
  as: "movements",
});

StockMovement.belongsTo(InventoryBatch, {
  foreignKey: "batch_id",
  as: "batch",
});

// =====================================================
// LEDGER
// =====================================================

Branch.hasMany(Ledger, {
  foreignKey: "branch_id",
  as: "ledgerEntries",
});

Ledger.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

Stock.hasMany(Ledger, {
  foreignKey: "stock_id",
  as: "ledgerEntries",
});

Ledger.belongsTo(Stock, {
  foreignKey: "stock_id",
  as: "stock",
});

User.hasMany(Ledger, {
  foreignKey: "created_by",
  as: "ledgerCreated",
});

Ledger.belongsTo(User, {
  foreignKey: "created_by",
  as: "creator",
});

// =====================================================
// CLIENT
// =====================================================

Branch.hasMany(Client, {
  foreignKey: "branch_id",
  as: "clients",
});

Client.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

Client.hasMany(ClientLedger, {
  foreignKey: "client_id",
  as: "ledger",
});

ClientLedger.belongsTo(Client, {
  foreignKey: "client_id",
  as: "client",
});

Branch.hasMany(ClientLedger, {
  foreignKey: "branch_id",
  as: "clientLedger",
});

ClientLedger.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

// =====================================================
// QUOTATION
// =====================================================

Client.hasMany(Quotation, {
  foreignKey: "client_id",
  as: "quotations",
});

Quotation.belongsTo(Client, {
  foreignKey: "client_id",
  as: "client",
});

Branch.hasMany(Quotation, {
  foreignKey: "branch_id",
  as: "quotations",
});

Quotation.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

Quotation.hasMany(QuotationItem, {
  foreignKey: "quotation_id",
  as: "quotationItems",
});

QuotationItem.belongsTo(Quotation, {
  foreignKey: "quotation_id",
  as: "quotation",
});

// =====================================================
// INVOICE
// =====================================================

Client.hasMany(Invoice, {
  foreignKey: "client_id",
  as: "invoices",
});

Invoice.belongsTo(Client, {
  foreignKey: "client_id",
  as: "client",
});

Branch.hasMany(Invoice, {
  foreignKey: "branch_id",
  as: "invoices",
});

Invoice.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

Invoice.hasMany(InvoiceItem, {
  foreignKey: "invoice_id",
  as: "invoiceItems",
});

InvoiceItem.belongsTo(Invoice, {
  foreignKey: "invoice_id",
  as: "invoice",
});

// =====================================================
// BATCH TIMELINE
// =====================================================

Stock.hasMany(BatchTimeline, {
  foreignKey: "stock_id",
  as: "timelines",
});

BatchTimeline.belongsTo(Stock, {
  foreignKey: "stock_id",
  as: "stock",
});

InventoryBatch.hasMany(BatchTimeline, {
  foreignKey: "batch_id",
  as: "batchTimelines",
});

BatchTimeline.belongsTo(InventoryBatch, {
  foreignKey: "batch_id",
  as: "batch",
});

// =====================================================
// PASSWORD RESET
// =====================================================

User.hasMany(PasswordReset, {
  foreignKey: "user_id",
  as: "passwordResets",
});

PasswordReset.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});

Branch.hasMany(PasswordReset, {
  foreignKey: "branch_id",
  as: "passwordResets",
});

PasswordReset.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

// =====================================================
// NOTIFICATION
// =====================================================

User.hasMany(Notification, {
  foreignKey: "user_id",
  as: "notifications",
});

Notification.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});

// =====================================================
// RECENT ACTIVITY
// =====================================================

User.hasMany(RecentActivity, {
  foreignKey: "user_id",
  as: "activities",
});

RecentActivity.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});

Branch.hasMany(RecentActivity, {
  foreignKey: "branch_id",
  as: "recentActivities",
});

RecentActivity.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

// =====================================================
// SYSTEM SETTINGS
// =====================================================

User.hasMany(SystemSetting, {
  foreignKey: "created_by",
  as: "createdSettings",
});

User.hasMany(SystemSetting, {
  foreignKey: "updated_by",
  as: "updatedSettings",
});

SystemSetting.belongsTo(User, {
  foreignKey: "created_by",
  as: "creator",
});

SystemSetting.belongsTo(User, {
  foreignKey: "updated_by",
  as: "updater",
});

// =====================================================
// EXISTING DELIVERY CHALLAN
// =====================================================

Client.hasMany(DeliveryChallan, {
  foreignKey: "client_id",
  as: "deliveryChallans",
});

DeliveryChallan.belongsTo(Client, {
  foreignKey: "client_id",
  as: "client",
});

Quotation.hasMany(DeliveryChallan, {
  foreignKey: "quotation_id",
  as: "deliveryChallans",
});

DeliveryChallan.belongsTo(Quotation, {
  foreignKey: "quotation_id",
  as: "quotation",
});

Branch.hasMany(DeliveryChallan, {
  foreignKey: "from_branch_id",
  as: "outgoingDC",
});

DeliveryChallan.belongsTo(Branch, {
  foreignKey: "from_branch_id",
  as: "fromBranch",
});

Branch.hasMany(DeliveryChallan, {
  foreignKey: "to_branch_id",
  as: "incomingDC",
});

DeliveryChallan.belongsTo(Branch, {
  foreignKey: "to_branch_id",
  as: "toBranch",
});

// =====================================================
// EXISTING DELIVERY CHALLAN ITEMS
// =====================================================

DeliveryChallan.hasMany(DeliveryChallanItem, {
  foreignKey: "dc_id",
  as: "items",
});

DeliveryChallanItem.belongsTo(DeliveryChallan, {
  foreignKey: "dc_id",
  as: "deliveryChallan",
});

// =====================================================
// BRANCH BANK ACCOUNT
// =====================================================

Branch.hasMany(BranchBankAccount, {
  foreignKey: "branch_id",
  as: "bank_accounts",
});

BranchBankAccount.belongsTo(Branch, {
  foreignKey: "branch_id",
  as: "branch",
});

// =====================================================
// SECURITY ACTIVITY
// =====================================================

User.hasMany(SecurityActivity, {
  foreignKey: "user_id",
  as: "security_activities",
});

SecurityActivity.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});

// =====================================================
// V3 SALES ASSOCIATIONS
// QUOTATION -> SO -> PL -> DC
// =====================================================

// SQL migrations manage foreign keys,
// composite constraints and triggers.

function connectV3(
  parent,
  child,
  foreignKey,
  children,
  owner,
  one = false
) {
  const opts = {
    foreignKey,
    constraints: false,
  };

  parent[one ? "hasOne" : "hasMany"](child, {
    ...opts,
    as: children,
  });

  child.belongsTo(parent, {
    ...opts,
    as: owner,
  });
}

// =====================================================
// QUOTATION TO SALES ORDER
// =====================================================

connectV3(
  Quotation,
  V3SalesOrder,
  "quotation_id",
  "v3SalesOrder",
  "quotation",
  true
);

// =====================================================
// SALES ORDER TO SALES ORDER ITEMS
// =====================================================

connectV3(
  V3SalesOrder,
  V3SalesOrderItem,
  "sales_order_id",
  "items",
  "salesOrder"
);

// =====================================================
// SALES ORDER TO PACKING LIST
// =====================================================

connectV3(
  V3SalesOrder,
  V3PackingList,
  "sales_order_id",
  "packingLists",
  "salesOrder"
);

// =====================================================
// PACKING LIST TO PACKING LIST ITEMS
// =====================================================

connectV3(
  V3PackingList,
  V3PackingListItem,
  "packing_list_id",
  "items",
  "packingList"
);

// =====================================================
// SALES ORDER ITEM TO PACKING LIST ITEM
// =====================================================

connectV3(
  V3SalesOrderItem,
  V3PackingListItem,
  "sales_order_item_id",
  "packingItems",
  "salesOrderItem"
);

// =====================================================
// SALES ORDER TO DELIVERY CHALLAN
// =====================================================

connectV3(
  V3SalesOrder,
  V3DeliveryChallan,
  "sales_order_id",
  "deliveryChallans",
  "salesOrder"
);

// =====================================================
// PACKING LIST TO DELIVERY CHALLAN
// =====================================================

connectV3(
  V3PackingList,
  V3DeliveryChallan,
  "packing_list_id",
  "deliveryChallan",
  "packingList",
  true
);

// =====================================================
// DELIVERY CHALLAN TO DELIVERY CHALLAN ITEMS
// =====================================================

connectV3(
  V3DeliveryChallan,
  V3DeliveryChallanItem,
  "delivery_challan_id",
  "items",
  "deliveryChallan"
);

// =====================================================
// PACKING LIST ITEM TO DELIVERY CHALLAN ITEM
// =====================================================

connectV3(
  V3PackingListItem,
  V3DeliveryChallanItem,
  "packing_list_item_id",
  "deliveryItem",
  "packingListItem",
  true
);

// =====================================================
// SALES ORDER ITEM TO DELIVERY CHALLAN ITEM
// =====================================================

connectV3(
  V3SalesOrderItem,
  V3DeliveryChallanItem,
  "sales_order_item_id",
  "deliveryItems",
  "salesOrderItem"
);

// =====================================================
// V3 BRANCH AND CLIENT ASSOCIATIONS
// =====================================================

for (const [model, alias] of [
  [V3SalesOrder, "v3SalesOrders"],
  [V3PackingList, "v3PackingLists"],
  [V3DeliveryChallan, "v3DeliveryChallans"],
]) {
  connectV3(
    Branch,
    model,
    "branch_id",
    alias,
    "branch"
  );

  connectV3(
    Client,
    model,
    "client_id",
    alias,
    "client"
  );
}

// =====================================================
// V3 STOCK ASSOCIATIONS
// =====================================================

for (const model of [
  V3SalesOrderItem,
  V3PackingListItem,
  V3DeliveryChallanItem,
]) {
  model.belongsTo(Stock, {
    foreignKey: "stock_id",
    as: "stock",
    constraints: false,
  });
}

// =====================================================
// INIT DB
// =====================================================

const initDB = async () => {
  try {
    await sequelize.authenticate();

    console.log("✅ DB connected");

    const shouldInit =
      String(process.env.INIT_DB)
        .trim()
        .toLowerCase() === "true";

    if (shouldInit) {
      // =================================================
      // PARENT TABLES
      // =================================================

      await Role.sync();

      await Company.sync();

      await Branch.sync();

      // =================================================
      // MAIN TABLES
      // =================================================

      await User.sync();

      await BranchBankAccount.sync();

      await Stock.sync();

      await InventoryBatch.sync();

      await Ledger.sync();

      await Client.sync();

      await ClientLedger.sync();

      await StockMovement.sync();

      await Quotation.sync();

      await QuotationItem.sync();

      await Invoice.sync();

      await InvoiceItem.sync();

      await DeliveryChallan.sync();

      await DeliveryChallanItem.sync();

      await BatchTimeline.sync();

      await Notification.sync();

      await PasswordReset.sync();

      await RecentActivity.sync();

      await SystemSetting.sync();

      await SecurityActivity.sync();

      // =================================================
      // V3 MODELS - RFQ
      // =================================================

      await RFQ.sync();

      console.log("✅ RFQ table initialized");

      // =================================================
      // V3 MODELS - GRN
      // =================================================

      await GRN.sync();

      console.log("✅ GRN table initialized");

      // =================================================
      // V3 MODELS - INVENTORY IN
      // =================================================

      await InventoryIn.sync();

      console.log("✅ Inventory IN table initialized");

      // =================================================
      // V3 SALES TABLES
      // Managed through existing SQL migrations
      // =================================================

      console.log(
        "✅ All tables created successfully"
      );
    } else {
      console.log(
        "ℹ️ INIT_DB=false, skipping sync"
      );
    }

    // ===================================================
    // DEFAULT ROLES
    // ===================================================

    const roles = [
      "super_admin",
      "employee",
    ];

    for (const name of roles) {
      await Role.findOrCreate({
        where: { name },
        defaults: { name },
      });
    }

    console.log("✅ Roles initialized");

  } catch (error) {
    console.error(
      "❌ DB init error:",
      error
    );

    throw error;
  }
};

// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  sequelize,
  initDB,

  // USER AND ROLE

  User,
  Role,

  // STOCK AND INVENTORY

  Stock,
  InventoryBatch,

  // COMPANY AND BRANCH

  Company,
  Branch,
  BranchBankAccount,

  // LEDGER

  Ledger,

  // CLIENT

  Client,
  ClientLedger,

  // STOCK MOVEMENT

  StockMovement,

  // QUOTATION

  Quotation,
  QuotationItem,

  // INVOICE

  Invoice,
  InvoiceItem,

  // EXISTING DELIVERY CHALLAN

  DeliveryChallan,
  DeliveryChallanItem,

  // BATCH TIMELINE

  BatchTimeline,

  // NOTIFICATION AND PASSWORD RESET

  Notification,
  PasswordReset,

  // ACTIVITY

  RecentActivity,

  // SYSTEM SETTINGS

  SystemSetting,

  // SECURITY

  SecurityActivity,

  // V3 PURCHASE MODELS

  RFQ,
  GRN,
  InventoryIn,

  // V3 SALES ORDER

  V3SalesOrder,
  V3SalesOrderItem,

  // V3 PACKING LIST

  V3PackingList,
  V3PackingListItem,

  // V3 DELIVERY CHALLAN

  V3DeliveryChallan,
  V3DeliveryChallanItem,
};
