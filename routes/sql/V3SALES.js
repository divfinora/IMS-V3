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
// AUTHENTICATION
// =====================================================

router.use(auth.configured);

router.use(auth.auth);


// =====================================================
// ENTIRE SALES MODULE PERMISSION
// =====================================================

router.use(checkPermission("sales"));


// =====================================================
// 1. CUSTOMER MANAGEMENT
// =====================================================

// Get All Customers

router.get(
  "/clients",
  sales.listClients
);


// Create Customer

router.post(
  "/clients-create",
  sales.createClient
);


// =====================================================
// 2. INVENTORY ITEMS
// =====================================================

// Get Available Inventory Items

router.get(
  "/items",
  sales.items
);


// =====================================================
// 3. QUOTATION MANAGEMENT
// =====================================================

// Create Quotation

router.post(
  "/qt-gen",
  sales.createQuotation
);


// Get All Quotations

router.get(
  "/quotations",
  sales.listQuotations
);


// Get Single Quotation

router.get(
  "/quotations/:id",
  sales.getQuotation
);


// Download Quotation PDF

router.get(
  "/quotations/:id/pdf",
  sales.quotationPdf
);


// Approve Quotation + Auto Create Sales Order

router.put(
  "/approve/:id",
  sales.approveQuotation
);


// =====================================================
// 4. SALES ORDER MANAGEMENT
// 5. PACKING LIST MANAGEMENT
// 6. DELIVERY CHALLAN MANAGEMENT
// =====================================================

if (typeof sales.mountSalesOrders === "function") {

  // Merged Controller Version

  sales.mountSalesOrders(router);

  console.log("✅ Sales Order Routes Loaded");

  console.log("✅ Packing List Routes Loaded");

  console.log("✅ Delivery Challan Routes Loaded");

} else {

  // Individual Controller Functions Version

  const requiredFunctions = [
    "getSalesOrders",
    "getSingleSalesOrder",
    "updateSalesOrderStatus",
    "createPackingList",
    "getPackingLists",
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


  // Get All Sales Orders

  router.get(
    "/sales-orders",
    sales.getSalesOrders
  );


  // Get Single Sales Order

  router.get(
    "/sales-orders/:id",
    sales.getSingleSalesOrder
  );


  // Confirm, Hold, Resume, Cancel

  router.patch(
    "/sales-orders/:id/actions/:action",
    sales.updateSalesOrderStatus
  );


  // Create Packing List

  router.post(
    "/sales-orders/:id/packing-lists",
    sales.createPackingList
  );


  // Get All Packing Lists

  router.get(
    "/sales-orders/:id/packing-lists",
    sales.getPackingLists
  );


  console.log("✅ Sales Order Routes Loaded");

  console.log("✅ Packing List Routes Loaded");

}


// =====================================================
// 7. INVOICE MANAGEMENT
// =====================================================

// Convert Quotation to Invoice

router.post(
  "/gt/:id/convert-invoice",
  sales.convertInvoice
);


// Get All Invoices

router.get(
  "/invoices",
  sales.listInvoices
);


// Get Single Invoice

router.get(
  "/invoices/:id",
  sales.getInvoice
);


// Download Invoice PDF

router.get(
  "/invoices/:id/pdf",
  sales.invoicePdf
);


// =====================================================
// EXPORT ROUTER
// =====================================================

module.exports = router;