const express = require("express");

const router = express.Router();

const auth = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const sales = require(
  "../../controllers/sqlbase/V3/sales.v3.controller"
);

const superAdminV3 = require(
  "../../controllers/sqlbase/V3/SUPER.ADMINV3"
);

const checkPermission = require(
  "../../middleware/v3.permission"
);


// =====================================================
// CHECK AVAILABLE SALES FUNCTIONS
// =====================================================

console.log(
  "✅ AVAILABLE SALES FUNCTIONS:",
  Object.keys(sales)
);


// =====================================================
// REQUIRED SALES CONTROLLER FUNCTIONS
// =====================================================

const requiredFunctions = [

  "listClients",
  "createClient",
  "getSalesDashboard",

  "items",

  "createQuotation",
  "listQuotations",
  "getQuotation",
  "quotationPdf",
  "approveQuotation",

  "getSalesOrders",
  "getSingleSalesOrder",
  "updateSalesOrderStatus",

  "getSalesOrderDocuments",
  "getSalesOrderInvoiceDocument",

  "createPackingList",
  "getPackingLists",
  "getAllPackingLists",
  "getPendingPackingLists",
  "approvePackingList",
  "rejectPackingList",

  "getDeliveryChallans",

  "getSalesDocument",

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
// SALES / INVENTORY / SUPER ADMIN DOCUMENT ACCESS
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
// 1. SALES DASHBOARD
// =====================================================

router.get(

  "/dashboard-user-sales",

  sales.getSalesDashboard

);


console.log(
  "✅ Sales Dashboard Routes Loaded"
);


// =====================================================
// 2. SUPER ADMIN PACKING LIST APPROVAL
// =====================================================


// GET ALL PENDING PACKING LISTS

router.get(

  "/packing-lists/pending",

  superAdminOnly,

  sales.getPendingPackingLists

);


// APPROVE PACKING LIST

router.patch(

  "/packing-lists/:id/approve",

  superAdminOnly,

  sales.approvePackingList

);


// REJECT PACKING LIST

router.patch(

  "/packing-lists/:id/reject",

  superAdminOnly,

  sales.rejectPackingList

);


console.log(
  "✅ Packing List Approval Routes Loaded"
);


// =====================================================
// 3. DELIVERY CHALLAN
// =====================================================

router.get(

  "/delivery-challans",

  documentAccess,

  sales.getDeliveryChallans

);


console.log(
  "✅ Delivery Challan Routes Loaded"
);


// =====================================================
// 4. SALES DOCUMENTS
// SUPER ADMIN + SALES + INVENTORY
// =====================================================


// SALES ORDER DOCUMENT
// FORMAT = PDF / HTML / JSON

router.get(

  "/so/:id/:format",

  documentAccess,

  (req, res, next) => {

    req.params.kind = "so";

    next();

  },

  sales.getSalesDocument

);


// PACKING LIST DOCUMENT
// FORMAT = PDF / HTML / JSON

router.get(

  "/pl/:id/:format",

  documentAccess,

  (req, res, next) => {

    req.params.kind = "pl";

    next();

  },

  sales.getSalesDocument

);


// DELIVERY CHALLAN DOCUMENT
// FORMAT = PDF / HTML / JSON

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
// 5. PACKING LIST MANAGEMENT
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


// GET ALL PACKING LISTS

router.get(

  "/packing-lists",

  documentAccess,

  sales.getAllPackingLists

);


console.log(
  "✅ Packing List Routes Loaded"
);


// =====================================================
// 6. SALES ORDER RELATED DOCUMENTS
// =====================================================


// GET ALL RELATED DOCUMENTS
// SO + PL + DC + INVOICE

router.get(

  "/sales-orders/:id/documents",

  documentAccess,

  sales.getSalesOrderDocuments

);


// GET RELATED INVOICE DOCUMENT

router.get(

  "/sales-orders/:id/documents/invoices/:invoiceId/:format",

  documentAccess,

  sales.getSalesOrderInvoiceDocument

);


console.log(
  "✅ Sales Order Related Document Routes Loaded"
);


// =====================================================
// 7. SUPER ADMIN STORE SALES DASHBOARD
// =====================================================

router.get(

  "/admin/stores/:branchId/sales",

  superAdminOnly,

  superAdminV3.adminStoreSales

);


// =====================================================
// 8. SUPER ADMIN STORE WISE SALES ORDER DETAILS
// =====================================================

router.get(

  "/admin/stores/:branchId/sales/orders/:id",

  superAdminOnly,

  superAdminV3.adminStoreSalesOrder

);


// =====================================================
// 9. SUPER ADMIN GLOBAL SALES DASHBOARD
// =====================================================

router.get(

  "/admin/sales-dashboard",

  superAdminOnly,

  superAdminV3.getAdminSalesDashboard

);


// =====================================================
// 10. SUPER ADMIN SINGLE SALES ORDER DETAILS
// =====================================================

router.get(

  "/admin/sales-orders/:id/details",

  superAdminOnly,

  superAdminV3.adminStoreSalesOrder

);


// =====================================================
// 11. NEW SUPER ADMIN SALES OVERVIEW
// ALL COMPANIES + ALL STORES + ALL CUSTOMERS
// =====================================================

router.get(

  "/admin/overview",

  superAdminOnly,

  superAdminV3.salesScreen

);


// =====================================================
// 12. NEW SUPER ADMIN CUSTOMER WISE SALES ORDERS
// EXPANDED CUSTOMER ROW
// =====================================================

router.get(

  "/admin/overview/orders",

  superAdminOnly,

  superAdminV3.salesScreen

);


// =====================================================
// 13. NEW SUPER ADMIN COMPLETE SALES ORDER DETAILS
// SO + PRODUCTS + PL + DC + INVOICES
// =====================================================

router.get(

  "/admin/overview/orders/:id",

  superAdminOnly,

  superAdminV3.salesScreenDetails

);


console.log(
  "✅ Super Admin Sales APIs Loaded"
);


// =====================================================
// IMPORTANT
// EMPLOYEE SALES PERMISSION STARTS HERE
// KEEP ALL SUPER ADMIN ROUTES ABOVE THIS MIDDLEWARE
// =====================================================

router.use(checkPermission("sales"));


// =====================================================
// 14. CUSTOMER MANAGEMENT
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
// 15. INVENTORY ITEMS
// =====================================================

router.get(

  "/items",

  sales.items

);


console.log(
  "✅ Inventory Item Routes Loaded"
);


// =====================================================
// 16. QUOTATION MANAGEMENT
// =====================================================


// CREATE QUOTATION OR DIRECT SALES ORDER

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


// APPROVE QUOTATION AND CREATE SALES ORDER

router.put(

  "/approve/:id",

  sales.approveQuotation

);


console.log(
  "✅ Quotation Routes Loaded"
);


// =====================================================
// 17. SALES ORDER MANAGEMENT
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


// UPDATE SALES ORDER STATUS

router.patch(

  "/sales-orders/:id/actions/:action",

  sales.updateSalesOrderStatus

);


console.log(
  "✅ Sales Order Routes Loaded"
);


// =====================================================
// 18. INVOICE MANAGEMENT
// =====================================================


// CONVERT TO INVOICE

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
