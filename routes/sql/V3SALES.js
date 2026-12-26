const express = require("express");
const router = express.Router();

const auth = require(
  "../../controllers/sqlbase/V3/v3.controller"
);

const sales = require(
  "../../controllers/sqlbase/V3/sales.v3.controller"
);

const checkPermission = require(
  "../../middleware/v3.permission"
);


// Authentication

router.use(auth.configured);

router.use(auth.auth);


// Entire Sales Module Permission

router.use(checkPermission("sales"));


// Client Management

router.get("/clients", sales.listClients);

router.post("/clients-create", sales.createClient);


// Inventory Items

router.get("/items", sales.items);


// Quotation Management

router.post("/qt-gen", sales.createQuotation);

router.get("/quotations", sales.listQuotations);

router.get("/quotations/:id", sales.getQuotation);

router.get("/quotations/:id/pdf", sales.quotationPdf);

router.put("/approve/:id", sales.approveQuotation);


// Invoice Management

router.post(
  "/gt/:id/convert-invoice",
  sales.convertInvoice
);

router.get("/invoices", sales.listInvoices);

router.get("/invoices/:id", sales.getInvoice);

router.get("/invoices/:id/pdf", sales.invoicePdf);


module.exports = router;