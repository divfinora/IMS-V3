const express = require("express");
const multer = require("multer");

const router = express.Router();


// =====================================================
// MAIN CONTROLLER
// =====================================================

const controller = require(
  "../../controllers/sqlbase/V3/v3.controller"
);
const {
  downloadDocumentPdf,
} = require(
  "../../controllers/sqlbase/V3/documentPdfController"
);
// =====================================================
// SUPER ADMIN SALES CONTROLLER
// =====================================================

const superAdminV3 = require(
  "../../controllers/sqlbase/V3/SUPER.ADMINV3"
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
// COMPANY PURCHASE CONTROLLER
// =====================================================

const {
  getCompanyPurchases,
  exportCompanyPurchases,
} = require(
  "../../controllers/sqlbase/V3/companyPurchaseController"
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
// COMPANY LOGO MULTIPART MIDDLEWARE
// =====================================================

const allowedLogoTypes = new Set([

  "image/jpeg",

  "image/png",

  "image/webp",

]);


const companyUpload = multer({

  storage: multer.memoryStorage(),

  limits: {

    fileSize: 2 * 1024 * 1024,

    files: 1,

    fields: 16,

    fieldSize: 64 * 1024,

    parts: 18,

  },

  fileFilter: (req, file, cb) => {

    if (!allowedLogoTypes.has(file.mimetype)) {

      return cb(

        new Error(
          "Only JPG, PNG and WEBP images are allowed"
        )

      );

    }

    cb(null, true);

  },

}).single("logo");


// =====================================================
// HANDLE COMPANY UPLOAD ERRORS
// =====================================================

function parseCompanyForm(req, res, next) {

  companyUpload(req, res, (error) => {

    if (!error) {

      return next();

    }


    if (error.code === "LIMIT_FILE_SIZE") {

      return res.status(400).json({

        success: false,

        message: "Logo size cannot exceed 2MB",

      });

    }


    if (error.code === "LIMIT_UNEXPECTED_FILE") {

      return res.status(400).json({

        success: false,

        message:
          "Only one logo file is allowed with field name logo",

      });

    }


    if (
      error.message ===
      "Only JPG, PNG and WEBP images are allowed"
    ) {

      return res.status(400).json({

        success: false,

        message: error.message,

      });

    }


    return res.status(400).json({

      success: false,

      message: "Invalid company form data",

    });

  });

}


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
// EXPORT STORE PURCHASE HISTORY
// =====================================================

router.get(

  "/companies/:companyId/stores/:branchId/purchases/export",

  exportStorePurchases

);


// =====================================================
// SINGLE PURCHASE INVOICE DETAILS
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
// SUPER ADMIN SALES ROUTER
// =====================================================

const adminSales = express.Router();


// =====================================================
// 1. SUPER ADMIN STORE SALES DASHBOARD
// =====================================================

adminSales.get(

  "/admin/stores/:branchId/sales",

  superAdminV3.adminStoreSales

);


// =====================================================
// 2. SUPER ADMIN STORE SALES ORDER DETAILS
// =====================================================

adminSales.get(

  "/admin/stores/:branchId/sales/orders/:id",

  superAdminV3.adminStoreSalesOrder

);


// =====================================================
// 3. SUPER ADMIN GLOBAL SALES DASHBOARD
// =====================================================

adminSales.get(

  "/admin/sales-dashboard",

  superAdminV3.getAdminSalesDashboard

);


// =====================================================
// 4. SINGLE SALES ORDER COMPLETE DETAILS
// =====================================================

adminSales.get(

  "/admin/sales-orders/:id/details",

  superAdminV3.adminStoreSalesOrder

);


// =====================================================
// 5. SUPER ADMIN SALES OVERVIEW
// ALL COMPANIES + STORES + CUSTOMERS
// =====================================================
// =====================================================
// 1. SUPER ADMIN SALES OVERVIEW
// =====================================================

router.get(

  "/admin/overview",

  superAdminV3.salesScreen

);


// =====================================================
// 2. CUSTOMER WISE SALES ORDERS
// =====================================================

router.get(

  "/admin/overview/orders",

  superAdminV3.salesScreen

);


// =====================================================
// 3. COMPLETE SALES ORDER DETAILS
// =====================================================

router.get(

  "/admin/overview/orders/:id",

  superAdminV3.salesScreenDetails

);


// =====================================================
// REGISTER SUPER ADMIN SALES ROUTER
// BASE URL = /sql/v3/sales
// =====================================================

router.use("/sales", adminSales);


// =====================================================
// COMPANY MANAGEMENT
// =====================================================


// CREATE COMPANY WITH LOGO UPLOAD

router.post(

  "/companies",

  parseCompanyForm,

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
// COMPANY PURCHASE HISTORY
// =====================================================

router.get(

  "/companies/:companyId/purchases",

  getCompanyPurchases

);


// =====================================================
// EXPORT COMPANY PURCHASE HISTORY
// =====================================================

router.get(

  "/companies/:companyId/purchases/export",

  exportCompanyPurchases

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
router.get(
  "/companies/:companyId/stores/:branchId/documents/:type/:id/pdf",
  downloadDocumentPdf
);

// =====================================================
// EXPORT ROUTER
// =====================================================

module.exports = router;
