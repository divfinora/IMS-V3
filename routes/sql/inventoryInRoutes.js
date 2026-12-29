const express = require("express");

const router = express.Router();

// =====================================================
// V3 AUTHENTICATION CONTROLLER
// =====================================================

const v3Controller = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

// =====================================================
// V3 PERMISSION MIDDLEWARE
// =====================================================

const checkPermission = require(
  "../../middleware/v3.permission.js"
);

// =====================================================
// INVENTORY IN CONTROLLER
// =====================================================

const {
  createInventoryIn,
  getAllInventoryIn,
  getInventoryInById,
  getInventoryInSummary,
  getInventoryInProducts,
} = require(
  "../../controllers/sqlbase/V3/inventoryInController"
);

// =====================================================
// AUTHENTICATION
// =====================================================

router.use(v3Controller.configured);

router.use(v3Controller.auth);

// =====================================================
// PURCHASE OR INVENTORY PERMISSION
// =====================================================

router.use(
  checkPermission("purchase", "inventory")
);

// =====================================================
// CREATE INVENTORY IN
// POST /api/inventory-in
// =====================================================

router.post(
  "/",
  createInventoryIn
);

// =====================================================
// GET INVENTORY IN SUMMARY
// =====================================================

router.get(
  "/summary",
  getInventoryInSummary
);

// =====================================================
// GET PRODUCT RECEIVING SUMMARY
// =====================================================

router.get(
  "/products",
  getInventoryInProducts
);

// =====================================================
// GET ALL INVENTORY IN RECORDS
// =====================================================

router.get(
  "/",
  getAllInventoryIn
);

// =====================================================
// GET SINGLE INVENTORY IN RECORD
// =====================================================

router.get(
  "/:id",
  getInventoryInById
);

module.exports = router;