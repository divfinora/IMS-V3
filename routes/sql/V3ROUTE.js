const express = require("express");

const router = express.Router();

// =====================================================
// CONTROLLERS
// =====================================================

const controller = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const {
  getCompanyDashboard,
} = require(
  "../../controllers/sqlbase/V3/companyDashboardController"
);

const {
  getStoreOverview,
} = require(
  "../../controllers/sqlbase/V3/storeOverviewController"
);

const {
  getStoreDetailOverview,
} = require(
  "../../controllers/sqlbase/V3/storeDetailOverviewController"
);

const {
  getStoreInventory,
} = require(
  "../../controllers/sqlbase/V3/storeInventoryController"
);

const {
  getStoreRFQs,
} = require(
  "../../controllers/sqlbase/V3/storeRFQController"
);

// NEW GRN CONTROLLER

const {
  getStoreGRNs,
} = require(
  "../../controllers/sqlbase/V3/storeGRNController"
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
// STORE RFQ TAB
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/rfqs",
  getStoreRFQs
);

// =====================================================
// STORE GRN TAB — NEW API
// =====================================================

router.get(
  "/companies/:companyId/stores/:branchId/grns",
  getStoreGRNs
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
      message:
        "Access denied. Super Admin only",
    });
  }

  next();
});

// =====================================================
// COMPANY MANAGEMENT
// =====================================================

router.post(
  "/companies",
  controller.createCompany
);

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
// SINGLE STORE OVERVIEW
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

router.post(
  "/stores",
  controller.createStore
);

router.post(
  "/companies/:companyId/stores",
  controller.createStore
);

router.get(
  "/companies/:companyId/stores",
  controller.stores
);

// =====================================================
// EMPLOYEE MANAGEMENT
// =====================================================

router.post(
  "/employees",
  controller.createEmployee
);

router.post(
  "/companies/:companyId/stores/:branchId/employees",
  controller.createEmployee
);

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
// EXPORT
// =====================================================

module.exports = router;
