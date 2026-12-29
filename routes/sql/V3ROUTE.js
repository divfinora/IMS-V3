const express = require("express");

const router = express.Router();

// =====================================================
// MAIN CONTROLLER
// =====================================================

const controller = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

// =====================================================
// COMPANY DASHBOARD
// =====================================================

const {
  getCompanyDashboard,
} = require(
  "../../controllers/sqlbase/V3/companyDashboardController"
);

// =====================================================
// STORE OVERVIEW
// =====================================================

const {
  getStoreOverview,
} = require(
  "../../controllers/sqlbase/V3/storeOverviewController"
);

// =====================================================
// STORE DETAIL OVERVIEW
// =====================================================

const {
  getStoreDetailOverview,
} = require(
  "../../controllers/sqlbase/V3/storeDetailOverviewController"
);

// =====================================================
// STORE INVENTORY
// =====================================================

const {
  getStoreInventory,
} = require(
  "../../controllers/sqlbase/V3/storeInventoryController"
);

// =====================================================
// STORE RFQ
// =====================================================

const {
  getStoreRFQs,
} = require(
  "../../controllers/sqlbase/V3/storeRFQController"
);

// =====================================================
// STORE GRN
// =====================================================

const {
  getStoreGRNs,
} = require(
  "../../controllers/sqlbase/V3/storeGRNController"
);

// =====================================================
// STORE PURCHASE
// =====================================================

const {
  getStorePurchases,
  getPurchaseInvoice,
  exportStorePurchases,
} = require(
  "../../controllers/sqlbase/V3/storePurchaseController"
);

// =====================================================
// CONFIGURATION CHECK
// =====================================================

router.use(controller.configured);

// =====================================================
// LOGIN
// =====================================================

router.post(
  "/login",
  controller.login
);

// =====================================================
// AUTHENTICATION REQUIRED
// =====================================================

router.use(controller.auth);

// =====================================================
// GET LOGGED IN USER DETAILS
// =====================================================

router.get("/me", (req, res) => {
  return res.status(200).json({
    user: req.user,
  });
});

// =====================================================
// EMPLOYEE DASHBOARD
// =====================================================

router.get(
  "/dashboard-USER",
  controller.getDashboard
);

// =====================================================
// EMPLOYEE INVENTORY
// =====================================================

router.get(
  "/inventory-USER",
  controller.getInventory
);

// =====================================================
// STORE RFQ TAB
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/rfqs",
  getStoreRFQs
);

// =====================================================
// STORE GRN TAB
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/grns",
  getStoreGRNs
);

// =====================================================
// STORE PURCHASE TAB
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/purchases",
  getStorePurchases
);

// =====================================================
// EXPORT PURCHASE HISTORY
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/purchases/export",
  exportStorePurchases
);

// =====================================================
// SINGLE PURCHASE INVOICE
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/purchases/invoices/:grnId",
  getPurchaseInvoice
);

// =====================================================
// SUPER ADMIN ACCESS ONLY
// =====================================================

router.use((req, res, next) => {
  if (
    req.user?.role !== "super_admin" ||
    req.user.is_active === false
  ) {
    return res.status(403).json({
      success: false,
      message: "Access denied. Super Admin only",
    });
  }

  next();
});

// =====================================================
// COMPANY MANAGEMENT
// =====================================================

// CREATE COMPANY

router.post(
  "/companies",
  controller.createCompany
);

// GET ALL COMPANIES

router.get(
  "/companies",
  controller.companies
);

// =====================================================
// COMPANY DASHBOARD
// =====================================================

router.get(
  "/companies/:companyId/dashboard",
  getCompanyDashboard
);

// =====================================================
// STORE OVERVIEW
// =====================================================

router.get(
  "/companies/:companyId/store-overview",
  getStoreOverview
);

// =====================================================
// SINGLE STORE DETAIL OVERVIEW
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/overview",
  getStoreDetailOverview
);

// =====================================================
// STORE INVENTORY TAB
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/inventory",
  getStoreInventory
);

// =====================================================
// STORE MANAGEMENT
// =====================================================

// CREATE STORE

router.post(
  "/stores",
  controller.createStore
);

// CREATE STORE INSIDE COMPANY

router.post(
  "/companies/:companyId/stores",
  controller.createStore
);

// GET COMPANY WISE STORES

router.get(
  "/companies/:companyId/stores",
  controller.stores
);

// =====================================================
// EMPLOYEE MANAGEMENT
// =====================================================

// CREATE EMPLOYEE

router.post(
  "/employees",
  controller.createEmployee
);

// CREATE EMPLOYEE INSIDE COMPANY AND STORE

router.post(
  "/companies/:companyId/stores/:branchId/employees",
  controller.createEmployee
);

// GET STORE WISE EMPLOYEES

router.get(
  "/stores/:branchId/employees",
  controller.employees
);

// =====================================================
// UPDATE EMPLOYEE PERMISSIONS
// =====================================================

router.patch(
  "/stores/:branchId/employees/:userId/permissions",
  controller.updatePermissions
);

// =====================================================
// GET SINGLE EMPLOYEE
// =====================================================

router.get(
  "/stores/:branchId/employees/:userId",
  controller.getEmployee
);

// =====================================================
// UPDATE EMPLOYEE
// =====================================================

router.patch(
  "/stores/:branchId/employees/:userId",
  controller.updateEmployee
);

// =====================================================
// EXPORT ROUTER
// =====================================================

module.exports = router;
