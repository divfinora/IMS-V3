const express = require("express");

const router = express.Router();


// =====================================================
// AUTH CONTROLLER
// =====================================================

const auth = require(
  "../../controllers/sqlbase/V3/v3.controller"
);


// =====================================================
// SALES FINANCE CONTROLLER
// =====================================================

const finance = require(
  "../../controllers/sqlbase/V3/salesFinance.v3.controller"
);


// =====================================================
// PERMISSION MIDDLEWARE
// =====================================================

const checkPermission = require(
  "../../middleware/v3.permission"
);


// =====================================================
// AUTHENTICATION
// =====================================================

router.use(auth.configured);

router.use(auth.auth);


// =====================================================
// SALES FINANCE ACCESS
// SUPER ADMIN + SALES EMPLOYEE
// =====================================================

const salesPermission = checkPermission("sales");

router.use((req, res, next) => {

  const user = req.user;


  // CHECK LOGIN

  if (!user) {

    return res.status(401).json({

      success: false,

      message: "Authentication required",

    });

  }


  // CHECK ACTIVE ACCOUNT

  if (user.is_active !== true) {

    return res.status(403).json({

      success: false,

      message: "Account is inactive",

    });

  }


  // SUPER ADMIN ACCESS

  if (user.role === "super_admin") {

    return next();

  }


  // SALES EMPLOYEE ACCESS

  return salesPermission(req, res, next);

});


// =====================================================
// EMPLOYEE ONLY MIDDLEWARE
// =====================================================

const employeeOnly = (req, res, next) => {

  if (req.user.role !== "employee") {

    return res.status(403).json({

      success: false,

      message: "Employee access required",

    });

  }

  return next();

};


// =====================================================
// SUPER ADMIN ONLY MIDDLEWARE
// =====================================================

const superAdminOnly = (req, res, next) => {

  if (req.user.role !== "super_admin") {

    return res.status(403).json({

      success: false,

      message: "Super admin access required",

    });

  }

  return next();

};


// =====================================================
// 1. EMPLOYEE FINANCE DASHBOARD
// ONLY ASSIGNED COMPANY AND STORE
// =====================================================

router.get(

  "/employee/dashboard",

  employeeOnly,

  finance.employeeFinanceDashboard

);


// =====================================================
// 2. SUPER ADMIN FINANCE DASHBOARD
// ALL COMPANIES AND STORES
// =====================================================

router.get(

  "/admin/dashboard",

  superAdminOnly,

  finance.adminFinanceDashboard

);


// =====================================================
// 3. COMMON SALES FINANCE DASHBOARD
// EMPLOYEE + SUPER ADMIN
// =====================================================

router.get(

  "/dashboard",

  finance.salesFinanceDashboard

);


// =====================================================
// 4. BANK ACCOUNT LIST
// EMPLOYEE + SUPER ADMIN
// =====================================================

router.get(

  "/banks",

  finance.getBankList

);


// =====================================================
// 5. CREATE VOUCHER FORM
// AUTO FETCH INVOICE AND CUSTOMER DETAILS
// =====================================================

router.get(

  "/invoices/:invoiceId/voucher-form",

  finance.getVoucherForm

);


// =====================================================
// 6. CREATE INCOMING SALES VOUCHER
// DIRECT PAYMENT WITHOUT MANUAL APPROVAL
// =====================================================

router.post(

  "/invoices/:invoiceId/vouchers",

  finance.createSalesVoucher

);

router.get(

  "/invoices/:invoiceId/voucher-form",

  finance.getVoucherForm

);
// =====================================================
// 7. INVOICE WISE VOUCHER HISTORY
// =====================================================

router.get(

  "/invoices/:invoiceId/vouchers",

  finance.getSalesVouchers

);


// =====================================================
// 8. ALL SALES VOUCHERS
// ROLE BASED DATA ACCESS
// =====================================================

router.get(

  "/vouchers",

  finance.getSalesVouchers

);


// =====================================================
// 9. VOUCHER PDF PREVIEW AND DOWNLOAD
// =====================================================

router.get(

  "/vouchers/:id/pdf",

  finance.salesVoucherPDF

);


// =====================================================
// 10. SINGLE VOUCHER DETAILS
// =====================================================

router.get(

  "/vouchers/:id",

  finance.getSalesVoucherById

);


// =====================================================
// EXPORT ROUTER
// =====================================================

module.exports = router;
