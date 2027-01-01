const express = require("express");

const router = express.Router();

const auth = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const finance = require(
  "../../controllers/sqlbase/V3/salesFinance.v3.controller"
);


// =====================================================
// AUTHENTICATION
// =====================================================

router.use(auth.configured);

router.use(auth.auth);


// =====================================================
// SALES FINANCE DASHBOARD
// =====================================================

router.get(

  "/dashboard",

  finance.salesFinanceDashboard

);


// =====================================================
// BANK LIST
// =====================================================

router.get(

  "/banks",

  finance.getBankList

);


// =====================================================
// CREATE VOUCHER FORM
// =====================================================

router.get(

  "/invoices/:invoiceId/voucher-form",

  finance.getVoucherForm

);


// =====================================================
// CREATE INCOMING VOUCHER
// =====================================================

router.post(

  "/invoices/:invoiceId/vouchers",

  finance.createSalesVoucher

);


// =====================================================
// INVOICE WISE VOUCHER HISTORY
// =====================================================

router.get(

  "/invoices/:invoiceId/vouchers",

  finance.getSalesVouchers

);


// =====================================================
// ALL VOUCHERS
// =====================================================

router.get(

  "/vouchers",

  finance.getSalesVouchers

);


// =====================================================
// VOUCHER PDF
// =====================================================

router.get(

  "/vouchers/:id/pdf",

  finance.salesVoucherPDF

);


// =====================================================
// SINGLE VOUCHER
// =====================================================

router.get(

  "/vouchers/:id",

  finance.getSalesVoucherById

);


// =====================================================
// APPROVE VOUCHER
// =====================================================

router.patch(

  "/vouchers/:id/approve",

  finance.approveSalesVoucher

);


// =====================================================
// REJECT VOUCHER
// =====================================================

router.patch(

  "/vouchers/:id/reject",

  finance.rejectSalesVoucher

);


module.exports = router;
