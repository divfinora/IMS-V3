const express = require("express");

const router = express.Router();

const auth = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const sales = require(
  "../../controllers/sqlbase/V3/sales.v3.controller"
);

const checkPermission = require(
  "../../middleware/v3.permission"
);


// =====================================================
// DEBUG AVAILABLE CONTROLLER FUNCTIONS
// =====================================================

console.log(
  "✅ AVAILABLE SALES FUNCTIONS:",
  Object.keys(sales)
);


// =====================================================
// VALIDATE ALL CONTROLLER FUNCTIONS
// =====================================================

const requiredFunctions = [

  // Customer
  "listClients",
  "createClient",
  "getSalesDashboard",

  // Inventory
  "items",

  // Quotation
  "createQuotation",
  "listQuotations",
  "getQuotation",
  "quotationPdf",
  "approveQuotation",

  // Sales Order
  "getSalesOrders",
  "getSingleSalesOrder",
  "updateSalesOrderStatus",

  // Packing List
  "createPackingList",
  "getPackingLists",
  "getAllPackingLists",
  "getPendingPackingLists",
  "approvePackingList",
  "rejectPackingList",

  // Delivery Challan
  "getDeliveryChallans",

  // Documents
  "getSalesDocument",

  // Invoice
  "convertInvoice",
  "listInvoices",
  "getInvoice",
  "invoicePdf",

];


const missingFunctions = requiredFunctions.filter(

  (name) => typeof sales[name] !== "function"

);


if (missingFunctions.length > 0) {

  throw new Error(

    "❌ Missing Sales Controller Functions: " +

    missingFunctions.join(", ")

  );

}


console.log(
  "✅ All Sales Controller Functions Verified"
);


// =====================================================
// AUTHENTICATION
// =====================================================

router.use(auth.configured);

router.use(auth.auth);


// =====================================================
// SUPER ADMIN ONLY MIDDLEWARE
// =====================================================

function superAdminOnly(req, res, next) {

  if (req.user?.role !== "super_admin") {

    return res.status(403).json({

      success: false,

      message: "Access denied. Super Admin only",

    });

  }

  return next();

}


// =====================================================
// SALES / INVENTORY / SUPER ADMIN ACCESS
// =====================================================

function documentAccess(req, res, next) {

  const user = req.user;


  // SUPER ADMIN ACCESS

  if (user?.role === "super_admin") {

    return next();

  }


  // EMPLOYEE ACCESS

  if (

    user?.role === "employee" &&

    user.branch_id &&

    (

      user.permissions?.sales ||

      user.permissions?.inventory

    )

  ) {

    return next();

  }


  return res.status(403).json({

    success: false,

    message: "Sales or Inventory permission required",

  });

}


// =====================================================
// 1. SUPER ADMIN - PACKING LIST APPROVAL
// =====================================================

router.get(
  "/dashboard-user-sales",
  sales.getSalesDashboard
);


// GET ALL PENDING PACKING LISTS

router.get(

  "/packing-lists/pending",

  superAdminOnly,

  sales.getPendingPackingLists

);


// APPROVE PACKING LIST
// AUTO CREATE DELIVERY CHALLAN

router.patch(

  "/packing-lists/:id/approve",

  superAdminOnly,

  sales.approvePackingList

);


// REJECT PACKING LIST
// RELEASE PACKED QUANTITY

router.patch(

  "/packing-lists/:id/reject",

  superAdminOnly,

  sales.rejectPackingList

);


console.log(
  "✅ Packing List Approval Routes Loaded"
);


// =====================================================
// 2. DELIVERY CHALLAN MANAGEMENT
// =====================================================


// GET ALL DELIVERY CHALLANS

router.get(

  "/delivery-challans",

  documentAccess,

  sales.getDeliveryChallans

);


console.log(
  "✅ Delivery Challan Routes Loaded"
);


// =====================================================
// 3. SALES DOCUMENT MANAGEMENT
// =====================================================


// SALES ORDER PDF / HTML / JSON

router.get(

  "/so/:id/:format",

  documentAccess,

  (req, res, next) => {

    req.params.kind = "so";

    next();

  },

  sales.getSalesDocument

);


// PACKING LIST PDF / HTML / JSON

router.get(

  "/pl/:id/:format",

  documentAccess,

  (req, res, next) => {

    req.params.kind = "pl";

    next();

  },

  sales.getSalesDocument

);


// DELIVERY CHALLAN PDF / HTML / JSON

router.get(

  "/dc/:id/:format",

  documentAccess,

  (req, res, next) => {

    req.params.kind = "dc";

    next();

  },

  sales.getSalesDocument

);


console.log(
  "✅ Sales Document Routes Loaded"
);


// =====================================================
// 4. PACKING LIST MANAGEMENT
// SALES AND INVENTORY EMPLOYEE
// =====================================================


// CREATE PACKING LIST

router.post(

  "/sales-orders/:id/packing-lists",

  documentAccess,

  (req, res, next) => {

    if (!req.user.branch_id) {

      return res.status(403).json({

        success: false,

        message: "Store account required",

      });

    }

    next();

  },

  sales.createPackingList

);


// GET SALES ORDER WISE PACKING LISTS

router.get(

  "/sales-orders/:id/packing-lists",

  documentAccess,

  (req, res, next) => {

    if (!req.user.branch_id) {

      return res.status(403).json({

        success: false,

        message: "Store account required",

      });

    }

    next();

  },

  sales.getPackingLists

);


// =====================================================
// GET ALL PACKING LISTS
// =====================================================

router.get(

  "/packing-lists",

  documentAccess,

  sales.getAllPackingLists

);


console.log(
  "✅ Packing List Routes Loaded"
);


// =====================================================
// REMAINING SALES MODULE PERMISSION
// =====================================================

router.use(checkPermission("sales"));


// =====================================================
// 5. CUSTOMER MANAGEMENT
// =====================================================


// GET ALL CUSTOMERS

router.get(

  "/clients",

  sales.listClients

);


// CREATE CUSTOMER

router.post(

  "/clients-create",

  sales.createClient

);


console.log(
  "✅ Customer Routes Loaded"
);


// =====================================================
// 6. INVENTORY ITEMS
// =====================================================


// GET AVAILABLE INVENTORY ITEMS

router.get(

  "/items",

  sales.items

);


console.log(
  "✅ Inventory Item Routes Loaded"
);


// =====================================================
// 7. QUOTATION MANAGEMENT
// =====================================================


// CREATE QUOTATION

router.post(

  "/qt-gen",

  sales.createQuotation

);


// GET ALL QUOTATIONS

router.get(

  "/quotations",

  sales.listQuotations

);


// GET SINGLE QUOTATION

router.get(

  "/quotations/:id",

  sales.getQuotation

);


// DOWNLOAD QUOTATION PDF

router.get(

  "/quotations/:id/pdf",

  sales.quotationPdf

);


// APPROVE QUOTATION
// AUTO CREATE SALES ORDER

router.put(

  "/approve/:id",

  sales.approveQuotation

);


console.log(
  "✅ Quotation Routes Loaded"
);


// =====================================================
// 8. SALES ORDER MANAGEMENT
// =====================================================


// GET ALL SALES ORDERS

router.get(

  "/sales-orders",

  sales.getSalesOrders

);


// GET SINGLE SALES ORDER

router.get(

  "/sales-orders/:id",

  sales.getSingleSalesOrder

);


// CONFIRM / HOLD / RESUME / CANCEL

router.patch(

  "/sales-orders/:id/actions/:action",

  sales.updateSalesOrderStatus

);


console.log(
  "✅ Sales Order Routes Loaded"
);


// =====================================================
// 9. INVOICE MANAGEMENT
// =====================================================


// CONVERT QUOTATION TO INVOICE

router.post(

  "/gt/:id/convert-invoice",

  sales.convertInvoice

);


// GET ALL INVOICES

router.get(

  "/invoices",

  sales.listInvoices

);


// GET SINGLE INVOICE

router.get(

  "/invoices/:id",

  sales.getInvoice

);


// DOWNLOAD INVOICE PDF

router.get(

  "/invoices/:id/pdf",

  sales.invoicePdf

);


console.log(
  "✅ Invoice Routes Loaded"
);


// =====================================================
// EXPORT ROUTER
// =====================================================

module.exports = router;
