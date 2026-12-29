const express = require("express");

const router = express.Router();

const v3Controller = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const checkPermission = require(
  "../../middleware/v3.permission.js"
);

const grnUpload = require(
  "../../middleware/grnUpload"
);

// =====================================================
// GRN CONTROLLER
// =====================================================

const {
  createGRN,
  getAllGRNs,
  getGRNById,
  downloadInvoice,
  getPendingGRNs,
  approveGRN,
  rejectGRN,
} = require(
  "../../controllers/sqlbase/V3/grnController"
);

// =====================================================
// PURCHASE CONTROLLER
// =====================================================

const {
  convertGRNToPurchase,
} = require(
  "../../controllers/sqlbase/V3/storePurchaseController"
);

// =====================================================
// CONFIGURATION AND AUTHENTICATION
// =====================================================

router.use(v3Controller.configured);

router.use(v3Controller.auth);

// =====================================================
// SUPER ADMIN ACCESS
// =====================================================

const superAdminOnly = (req, res, next) => {
  if (
    req.user?.role !== "super_admin" ||
    req.user.is_active === false
  ) {
    return res.status(403).json({
      success: false,
      message: "Super Admin access required",
    });
  }

  next();
};

// =====================================================
// READ PERMISSION
// =====================================================

const employeeReadPermission = checkPermission(
  "sales",
  "purchase",
  "inventory"
);

const readPermission = (req, res, next) => {
  if (req.user?.role === "super_admin") {
    return superAdminOnly(req, res, next);
  }

  return employeeReadPermission(req, res, next);
};

// =====================================================
// CREATE GRN
// =====================================================

router.post(
  "/",
  checkPermission("sales", "purchase"),
  grnUpload,
  createGRN
);

// =====================================================
// GET PENDING GRNs
// =====================================================

router.get(
  "/admin/pending",
  superAdminOnly,
  getPendingGRNs
);

// =====================================================
// APPROVE GRN
// =====================================================

router.patch(
  "/:id/approve",
  superAdminOnly,
  approveGRN
);

// =====================================================
// REJECT GRN
// =====================================================

router.patch(
  "/:id/reject",
  superAdminOnly,
  rejectGRN
);

// =====================================================
// CONVERT GRN TO PURCHASE
// =====================================================

router.patch(
  "/:id/convert-purchase",
  convertGRNToPurchase
);

// =====================================================
// GET ALL GRNs
// =====================================================

router.get(
  "/",
  readPermission,
  getAllGRNs
);

// =====================================================
// DOWNLOAD INVOICE
// =====================================================

router.get(
  "/:id/invoice",
  readPermission,
  downloadInvoice
);

// =====================================================
// GET SINGLE GRN
// =====================================================

router.get(
  "/:id",
  readPermission,
  getGRNById
);

module.exports = router;
