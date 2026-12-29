const express = require("express");
const router = express.Router();

// =====================================================
// V3 AUTHENTICATION
// =====================================================

const v3Controller = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const checkPermission = require(
  "../../middleware/v3.permission.js"
);

// =====================================================
// RFQ CONTROLLER
// =====================================================

const {
  createRFQ,
  getAllRFQs,
  getRFQById,
  updateRFQ,
  getPendingRFQs,
  approveRFQ,
  rejectRFQ,
  getGRNPreview,
} = require(
  "../../controllers/sqlbase/V3/rfqController"
);

// =====================================================
// AUTHENTICATION
// =====================================================

router.use(v3Controller.configured);
router.use(v3Controller.auth);

// =====================================================
// SUPER ADMIN MIDDLEWARE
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
// SALES OR PURCHASE OR SUPER ADMIN
// =====================================================

const employeeReadPermission =
  checkPermission("sales", "purchase");

const rfqReadPermission = (req, res, next) => {
  if (req.user?.role === "super_admin") {
    return superAdminOnly(req, res, next);
  }

  return employeeReadPermission(
    req,
    res,
    next
  );
};

// =====================================================
// SUPER ADMIN ROUTES
// =====================================================

router.get(
  "/admin/pending",
  superAdminOnly,
  getPendingRFQs
);

router.patch(
  "/:id/approve",
  superAdminOnly,
  approveRFQ
);

router.patch(
  "/:id/reject",
  superAdminOnly,
  rejectRFQ
);

// =====================================================
// PURCHASE — CREATE RFQ
// =====================================================

router.post(
  "/",
  checkPermission("purchase"),
  createRFQ
);

// =====================================================
// SALES, PURCHASE AND SUPER ADMIN — VIEW RFQs
// =====================================================

router.get(
  "/",
  rfqReadPermission,
  getAllRFQs
);

// =====================================================
// SALES OR PURCHASE — GRN PREVIEW
// =====================================================

router.get(
  "/:id/grn-preview",
  checkPermission("sales", "purchase"),
  getGRNPreview
);

// =====================================================
// GET SINGLE RFQ
// =====================================================

router.get(
  "/:id",
  rfqReadPermission,
  getRFQById
);

// =====================================================
// PURCHASE — UPDATE RFQ
// =====================================================

router.put(
  "/:id",
  checkPermission("purchase"),
  updateRFQ
);

module.exports = router;