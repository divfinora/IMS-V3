const express = require("express");

const router = express.Router();

const auth = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const invoice = require(
  "../../controllers/sqlbase/V3/invoice.v3.controller"
);


// =====================================================
// CHECK REQUIRED CONTROLLER FUNCTIONS
// =====================================================

const requiredFunctions = [

  "listInvoices",

  "getInvoice",

  "submitEwayBill",

  "approveInvoice",

  "rejectInvoice",

  "invoicePdf",

];


for (const name of requiredFunctions) {

  if (typeof invoice[name] !== "function") {

    throw new Error(

      `Invoice controller function missing: ${name}`

    );

  }

}


// =====================================================
// AUTHENTICATION
// =====================================================

router.use(auth.auth);


// =====================================================
// SALES EMPLOYEE OR SUPER ADMIN
// =====================================================

function invoiceAccess(req, res, next) {

  const user = req.user;


  if (!user) {

    return res.status(401).json({

      success: false,

      message: "Please login again",

    });

  }


  if (user.is_active === false) {

    return res.status(403).json({

      success: false,

      message: "Account is inactive",

    });

  }


  if (user.role === "super_admin") {

    return next();

  }


  if (

    user.role === "employee" &&

    user.permissions?.sales === true &&

    user.branch_id &&

    user.company_id

  ) {

    return next();

  }


  return res.status(403).json({

    success: false,

    message: "Invoice access denied",

  });

}


// =====================================================
// SUPER ADMIN ONLY
// =====================================================

function superAdminOnly(req, res, next) {

  if (req.user?.role !== "super_admin") {

    return res.status(403).json({

      success: false,

      message: "Super Admin access required",

    });

  }

  next();

}


// =====================================================
// EMPLOYEE ONLY
// =====================================================

function employeeOnly(req, res, next) {

  if (req.user?.role !== "employee") {

    return res.status(403).json({

      success: false,

      message: "Employee access required",

    });

  }

  next();

}


// =====================================================
// APPLY INVOICE PERMISSION
// =====================================================

router.use(invoiceAccess);


// =====================================================
// 1. GET ALL INVOICES
// EMPLOYEE + SUPER ADMIN
// =====================================================

router.get(

  "/invoices",

  invoice.listInvoices

);


// =====================================================
// 2. GET PENDING APPROVAL INVOICES
// SUPER ADMIN ONLY
// =====================================================

router.get(

  "/invoices/pending",

  superAdminOnly,

  (req, res, next) => {

    Object.defineProperty(req, "query", {

      configurable: true,

      value: {

        ...req.query,

        status: "pending_approval",

      },

    });

    next();

  },

  invoice.listInvoices

);


// =====================================================
// 3. GET INVOICE BY INVOICE NUMBER
// =====================================================

router.get(

  "/invoices/by-number/:invoiceNo",

  invoice.getInvoice

);


// =====================================================
// 4. VIEW INVOICE PDF BY INVOICE NUMBER
// =====================================================

router.get(

  "/invoices/by-number/:invoiceNo/preview",

  invoice.invoicePdf

);


// =====================================================
// 5. DOWNLOAD INVOICE PDF BY INVOICE NUMBER
// =====================================================

router.get(

  "/invoices/by-number/:invoiceNo/pdf",

  invoice.invoicePdf

);


// =====================================================
// 6. GET SINGLE INVOICE BY DATABASE ID
// =====================================================

router.get(

  "/invoices/:id",

  invoice.getInvoice

);


// =====================================================
// 7. ADD E-WAY BILL AND SUBMIT FOR APPROVAL
// EMPLOYEE ONLY
// =====================================================

router.patch(

  "/invoices/:id/eway-bill",

  employeeOnly,

  invoice.submitEwayBill

);


// =====================================================
// 8. APPROVE INVOICE
// SUPER ADMIN ONLY
// =====================================================

router.patch(

  "/invoices/:id/approve",

  superAdminOnly,

  invoice.approveInvoice

);


// =====================================================
// 9. REJECT INVOICE
// SUPER ADMIN ONLY
// =====================================================

router.patch(

  "/invoices/:id/reject",

  superAdminOnly,

  invoice.rejectInvoice

);


// =====================================================
// 10. VIEW INVOICE PDF BY DATABASE ID
// =====================================================

router.get(

  "/invoices/:id/preview",

  invoice.invoicePdf

);


// =====================================================
// 11. DOWNLOAD INVOICE PDF BY DATABASE ID
// =====================================================

router.get(

  "/invoices/:id/pdf",

  invoice.invoicePdf

);


// =====================================================
// EXPORT ROUTER
// =====================================================

module.exports = router;
