const express = require("express");
const router = express.Router();

const controller = require(
  "../../controllers/sqlbase/V3/v3.controller"
);
const {
  getCompanyDashboard,
} = require(
  "../../controllers/sqlbase/V3/companyDashboardController"
);
// =====================================================
// V3 CONFIGURATION CHECK
// =====================================================

router.use(controller.configured);


// =====================================================
// 1. LOGIN — SUPER ADMIN AND EMPLOYEE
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
// 2. GET LOGGED IN USER DETAILS
// =====================================================

router.get("/me", (req, res) => {
  return res.status(200).json({
    user: req.user,
  });
});


// =====================================================
// SUPER ADMIN ACCESS ONLY
// =====================================================

router.use((req, res, next) => {
  if (req.user.role !== "super_admin") {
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

// 3. CREATE COMPANY

router.post(
  "/companies",
  controller.createCompany
);


// 4. GET ALL COMPANIES

router.get(
  "/companies",
  controller.companies
);


// =====================================================
// STORE MANAGEMENT
// =====================================================

// 5. CREATE STORE — EXISTING ROUTE

router.post(
  "/stores",
  controller.createStore
);


// 6. CREATE STORE INSIDE COMPANY — NEW ROUTE

router.post(
  "/companies/:companyId/stores",
  controller.createStore
);


// 7. GET COMPANY WISE STORES

router.get(
  "/companies/:companyId/stores",
  controller.stores
);


// =====================================================
// EMPLOYEE MANAGEMENT
// =====================================================

// 8. CREATE EMPLOYEE — EXISTING ROUTE

router.post(
  "/employees",
  controller.createEmployee
);


// 9. CREATE EMPLOYEE INSIDE COMPANY AND STORE — NEW ROUTE

router.post(
  "/companies/:companyId/stores/:branchId/employees",
  controller.createEmployee
);


// 10. GET STORE WISE EMPLOYEES

router.get(
  "/stores/:branchId/employees",
  controller.employees
);


// =====================================================
// EMPLOYEE RESPONSIBILITY MANAGEMENT
// =====================================================

// 11. UPDATE EMPLOYEE PERMISSIONS

router.patch(
  "/stores/:branchId/employees/:userId/permissions",
  controller.updatePermissions
);


// =====================================================
// EXPORT ROUTER
// =====================================================
// Get Single Employee Details
router.get(
  "/stores/:branchId/employees/:userId",
  controller.getEmployee
);

// Update Employee Details
router.patch(
  "/stores/:branchId/employees/:userId",
  controller.updateEmployee
);
// =====================================================
// COMPANY DASHBOARD — SUPER ADMIN ONLY
// =====================================================

router.get(
  "/companies/:companyId/dashboard",
  getCompanyDashboard
);
module.exports = router;
