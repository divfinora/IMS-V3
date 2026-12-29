const {
  QueryTypes,
  Transaction,
} = require("sequelize");

const Decimal = require("decimal.js");

const {
  sequelize,
  GRN,
} = require("../../../model/SQL_Model");

// =====================================================
// COMMON HELPERS
// =====================================================

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const norm = (value) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");

const dateOK = (value) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith("0000-")
  ) {
    return false;
  }

  const date = new Date(value + "T00:00:00Z");

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
};

const today = () => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value])
  );

  return (
    parts.year +
    "-" +
    parts.month +
    "-" +
    parts.day
  );
};

const int = (value, fallback, max) => {
  if (value === undefined) return fallback;

  if (
    !["string", "number"].includes(typeof value) ||
    !/^\d+$/.test(String(value))
  ) {
    fail(400, "Invalid ID or pagination");
  }

  const n = Number(value);

  if (
    !Number.isSafeInteger(n) ||
    n < 1 ||
    n > max
  ) {
    fail(400, "Invalid ID or pagination");
  }

  return n;
};

const money = (value) =>
  new Decimal(value).toFixed(2);

// =====================================================
// ROLE AND PERMISSION VALIDATION
// =====================================================

function context(req, write = false) {
  const user = req.user;

  if (!user) {
    fail(401, "Authentication required");
  }

  const admin =
    user.role === "super_admin" &&
    user.is_active !== false;

  const employee =
    user.role === "employee" &&
    user.is_active &&
    user.id != null &&
    user.company_id &&
    user.branch_id &&
    (
      write
        ? user.permissions?.purchase === true
        : ["purchase", "sales", "inventory"].some(
            (permission) =>
              user.permissions?.[permission] === true
          )
    );

  if (!admin && !employee) {
    fail(403, "Access denied");
  }

  return {
    admin,
    userId: String(
      user.id ?? user.email ?? "super_admin"
    ),
    companyId: String(user.company_id),
    branchId: String(user.branch_id),
  };
}

// =====================================================
// COMPANY AND STORE VALIDATION
// =====================================================

function scope(req, ctx) {
  if (
    req.params.companyId === undefined ||
    req.params.branchId === undefined
  ) {
    fail(400, "Company and branch IDs required");
  }

  const companyId = int(
    req.params.companyId,
    null,
    2147483647
  );

  const branchId = int(
    req.params.branchId,
    null,
    2147483647
  );

  if (
    !ctx.admin &&
    (
      ctx.companyId !== String(companyId) ||
      ctx.branchId !== String(branchId)
    )
  ) {
    fail(403, "Access denied for this company or store");
  }

  return {
    companyId,
    branchId,
    companyIdText: String(companyId),
    branchIdText: String(branchId),
  };
}

// =====================================================
// SEARCH AND FILTERS
// =====================================================

function readFilters(req) {
  const search = req.query.search ?? "";

  const supplierCode =
    req.query.supplierCode ?? "";

  const fromDate =
    req.query.fromDate || null;

  const toDate =
    req.query.toDate || null;

  if (
    typeof search !== "string" ||
    search.length > 150 ||
    typeof supplierCode !== "string" ||
    supplierCode.length > 100 ||
    (fromDate && !dateOK(fromDate)) ||
    (toDate && !dateOK(toDate)) ||
    (fromDate && toDate && fromDate > toDate)
  ) {
    fail(400, "Invalid purchase filters");
  }

  return {
    search: search.trim(),
    supplierCode: supplierCode.trim().toUpperCase(),
    fromDate,
    toDate,
    storeMatch: false,
  };
}

const STORE_SQL = `
  SELECT
    b.id,
    b.name,
    b.code,
    b.location,
    b.status,
    b.city,
    b.state,
    c.id AS company_id,
    c.company_name,
    c.company_code,
    c.logo
  FROM public.branches b
  JOIN public.companies c
    ON c.id = b.company_id
  WHERE b.id = :branchId
    AND b.company_id = :companyId
`;

function matchStore(params, store) {
  params.storeMatch =
    Boolean(params.search) &&
    [store.name, store.code].some(
      (value) =>
        norm(value)
          .toLowerCase()
          .includes(params.search.toLowerCase())
    );
}

function filterQuery(params) {
  return [
    "search",
    "supplierCode",
    "fromDate",
    "toDate",
  ]
    .filter((key) => params[key])
    .map(
      (key) =>
        encodeURIComponent(key) +
        "=" +
        encodeURIComponent(params[key])
    )
    .join("&");
}

// =====================================================
// CSV SAFETY
// =====================================================

function csvCell(value) {
  let text = String(value ?? "");

  if (
    /^[\s\uFEFF]*[=+\-@]/.test(text) ||
    /^[\t\r\n]/.test(text)
  ) {
    text = "'" + text;
  }

  return '"' + text.replace(/"/g, '""') + '"';
}

const errorResponse = (res, error) => {
  if (
    [400, 401, 403, 404, 409, 413].includes(
      error.status
    )
  ) {
    return res.status(error.status).json({
      success: false,
      message: error.message,
    });
  }

  console.error("Purchase operation failed", error);

  return res.status(500).json({
    success: false,
    message: "Purchase operation failed",
  });
};

// =====================================================
// CONVERT GRN TO PURCHASE
// PATCH /api/grn/:id/convert-purchase
// =====================================================

exports.convertGRNToPurchase = async (req, res) => {
  try {
    const ctx = context(req, true);

    if (!UUID.test(req.params.id || "")) {
      fail(400, "Invalid GRN ID");
    }

    const invoiceDate = req.body?.invoiceDate;

    if (
      !dateOK(invoiceDate) ||
      invoiceDate > today()
    ) {
      fail(
        400,
        "Valid invoiceDate is required and cannot be in the future"
      );
    }

    const result = await sequelize.transaction(
      async (transaction) => {
        const where = {
          id: req.params.id,
        };

        if (!ctx.admin) {
          Object.assign(where, {
            companyId: ctx.companyId,
            branchId: ctx.branchId,
          });
        }

        const grn = await GRN.findOne({
          where,
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (!grn) {
          fail(404, "GRN not found");
        }

        if (grn.purchaseStatus === "converted") {
          fail(409, "GRN already converted to Purchase");
        }

        if (
          grn.approvalStatus !== "approved" ||
          !grn.inventoryPostedAt
        ) {
          fail(
            409,
            "Approve GRN and post inventory before conversion"
          );
        }

        if (
          [
            grn.grandTotal,
            grn.totalTaxableAmount,
            grn.totalGstAmount,
          ].some((value) => value == null)
        ) {
          fail(
            409,
            "GRN pricing is required before conversion"
          );
        }

        if (!norm(grn.invoiceNumber)) {
          fail(409, "Invoice number is required");
        }

        const supplierName = norm(
          grn.rfqDetails?.supplierName
        );

        const gstin = norm(
          grn.rfqDetails?.supplierGstin
        ).toUpperCase();

        if (!supplierName) {
          fail(409, "Supplier name is required in GRN");
        }

        let supplierCode;

        // AUTO GENERATE SUPPLIER CODE FROM GSTIN

        if (gstin) {
          if (!/^[0-9A-Z]{15}$/.test(gstin)) {
            fail(409, "Invalid GSTIN in GRN");
          }

          supplierCode = "GSTIN-" + gstin;

        } else {
          // MANUAL CODE FOR SUPPLIER WITHOUT GSTIN

          if (
            typeof req.body?.supplierCode !== "string"
          ) {
            fail(
              400,
              "Supplier code is required for a supplier without GSTIN"
            );
          }

          supplierCode = req.body.supplierCode
            .trim()
            .toUpperCase();

          if (
            !/^VND-[A-Z0-9][A-Z0-9-]{0,49}$/.test(
              supplierCode
            )
          ) {
            fail(
              400,
              "Use a stable supplier code such as VND-001"
            );
          }

          await sequelize.query(
            "SELECT pg_advisory_xact_lock(hashtext(:key))",
            {
              replacements: {
                key:
                  "purchase-vendor:" +
                  grn.companyId +
                  ":" +
                  supplierCode,
              },

              transaction,
              type: QueryTypes.SELECT,
            }
          );

          const previous = await GRN.findOne({
            attributes: ["rfqDetails"],

            where: {
              companyId: grn.companyId,
              supplierCode,
              purchaseStatus: "converted",
            },

            transaction,
          });

          if (
            previous &&
            norm(
              previous.rfqDetails?.supplierName
            ).toLowerCase() !==
              supplierName.toLowerCase()
          ) {
            fail(
              409,
              "Supplier code already belongs to a different supplier"
            );
          }
        }

        // CONVERT WITHOUT POSTING INVENTORY AGAIN

        await grn.update(
          {
            purchaseStatus: "converted",

            purchaseNumber:
              "PUR-" + grn.id.toUpperCase(),

            purchaseConvertedAt: new Date(),

            purchaseConvertedBy: ctx.userId,

            invoiceDate,

            supplierCode,
          },
          {
            transaction,
          }
        );

        return {
          id: grn.id,
          grnNumber: grn.grnNumber,
          purchaseNumber: grn.purchaseNumber,
          purchaseStatus: grn.purchaseStatus,

          supplierName,
          supplierCode,

          invoiceNumber: grn.invoiceNumber,
          invoiceDate,

          grandTotal: money(grn.grandTotal),
        };
      }
    );

    return res.status(200).json({
      success: true,
      message: "GRN converted to Purchase successfully",
      data: result,
      inventoryEntriesCreated: 0,
    });

  } catch (error) {
    return errorResponse(res, error);
  }
};

// =====================================================
// BASE QUERY: CONVERTED PURCHASES ONLY
// =====================================================

const BASE = `
WITH scoped AS (
  SELECT
    g.id,
    g.grn_number,
    g.rfq_id,
    g.rfq_number,
    g.supplier_code,

    g.rfq_details->>'supplierName'
      AS supplier_name,

    g.rfq_details->>'supplierGstin'
      AS supplier_gstin,

    g.invoice_number,

    UPPER(BTRIM(g.invoice_number))
      AS invoice_key,

    g.invoice_date,
    g.grand_total,
    g.total_taxable_amount,
    g.total_gst_amount,

    g.purchase_number,
    g.purchase_converted_at,
    g.items,

    g.invoice_file_name,
    g.invoice_mime_type,
    g.invoice_size

  FROM public.grns g

  WHERE g.company_id = :companyIdText

    AND g.branch_id = :branchIdText

    AND g.purchase_status = 'converted'

    AND g.approval_status = 'approved'

    AND g.inventory_posted_at IS NOT NULL

    AND EXISTS (
      SELECT 1
      FROM public.branches b
      WHERE b.id = :branchId
        AND b.company_id = :companyId
    )
)
`;

// =====================================================
// GROUP PURCHASES VENDOR-WISE AND INVOICE-WISE
// =====================================================

const GROUPED = BASE + `,
invoices AS (
  SELECT
    supplier_code,
    invoice_key,
    invoice_date,

    (
      ARRAY_AGG(
        id ORDER BY
        purchase_converted_at DESC,
        id DESC
      )
    )[1] AS grn_id,

    (
      ARRAY_AGG(
        invoice_number ORDER BY
        purchase_converted_at DESC,
        id DESC
      )
    )[1] AS invoice_number,

    (
      ARRAY_AGG(
        supplier_name ORDER BY
        purchase_converted_at DESC,
        id DESC
      )
    )[1] AS supplier_name,

    COUNT(*) AS grn_count,

    SUM(grand_total) AS purchase_value,

    MAX(purchase_converted_at)
      AS last_converted_at,

    BOOL_OR(
      :search = ''
      OR :storeMatch

      OR STRPOS(
        LOWER(COALESCE(supplier_name, '')),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(supplier_code),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(invoice_number),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(grn_number),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(rfq_number),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(purchase_number),
        LOWER(:search)
      ) > 0

    ) AS matches

  FROM scoped

  GROUP BY
    supplier_code,
    invoice_key,
    invoice_date
),

filtered AS (
  SELECT *
  FROM invoices

  WHERE matches

    AND (
      :supplierCode = ''
      OR supplier_code = :supplierCode
    )

    AND (
      CAST(:fromDate AS date) IS NULL
      OR invoice_date >= CAST(:fromDate AS date)
    )

    AND (
      CAST(:toDate AS date) IS NULL
      OR invoice_date <= CAST(:toDate AS date)
    )
),

vendors AS (
  SELECT
    supplier_code,

    (
      ARRAY_AGG(
        supplier_name ORDER BY
        invoice_date DESC,
        last_converted_at DESC,
        grn_id DESC
      )
    )[1] AS supplier_name,

    COUNT(*) AS total_invoices,

    SUM(purchase_value)
      AS total_purchase_value,

    MAX(invoice_date)
      AS recent_invoice_date

  FROM filtered

  GROUP BY supplier_code
)
`;

// =====================================================
// INVOICE DETAIL QUERY
// =====================================================

const DETAILS = BASE + `
SELECT
  s.*,
  a.id AS anchor_id

FROM scoped a

JOIN scoped s
  ON a.supplier_code = s.supplier_code
  AND a.invoice_key = s.invoice_key
  AND a.invoice_date = s.invoice_date

WHERE a.id IN (:ids)

ORDER BY
  s.purchase_converted_at DESC,
  s.id DESC
`;

// =====================================================
// FORMAT INVOICE DETAILS
// =====================================================

function invoiceDetails(rows) {
  if (!rows.length) return null;

  const row = rows[0];

  const sum = (key) =>
    rows
      .reduce(
        (total, item) => total.plus(item[key]),
        new Decimal(0)
      )
      .toFixed(2);

  const rfqNumbers = [
    ...new Set(
      rows.map((item) => item.rfq_number)
    ),
  ];

  const items = rows.flatMap((grn) =>
    (grn.items || []).map((item) => ({
      grnId: grn.id,
      grnNumber: grn.grn_number,

      rfqItemId: item.rfqItemId,

      category: item.category,

      itemName:
        item.productName ||
        item.materialDescription,

      productCode: item.itemCode,

      modelNo: item.modelNo ?? null,

      hsnCode: item.hsnCode,

      quantity: item.quantity,

      uom: item.uom,

      unitPrice: item.unitPrice,

      gstPercent: item.gstPercent,

      taxableAmount: item.taxableAmount,

      gstAmount: item.gstAmount,

      value: item.totalAmount,
    }))
  );

  return {
    invoiceId: row.anchor_id,

    invoiceNumber: row.invoice_number,

    invoiceDate: row.invoice_date,

    supplierName: row.supplier_name,

    supplierCode: row.supplier_code,

    rfqNumber:
      rfqNumbers.length === 1
        ? rfqNumbers[0]
        : null,

    rfqNumbers,

    totalTaxableAmount: sum(
      "total_taxable_amount"
    ),

    totalGstAmount: sum("total_gst_amount"),

    totalPurchaseValue: sum("grand_total"),

    items,

    grns: rows.map((grn) => ({
      id: grn.id,

      grnNumber: grn.grn_number,

      purchaseNumber: grn.purchase_number,

      rfqId: grn.rfq_id,

      rfqNumber: grn.rfq_number,

      viewUrl: `/api/grn/${grn.id}`,

      invoiceFile: {
        fileName: grn.invoice_file_name,

        mimeType: grn.invoice_mime_type,

        size: grn.invoice_size,

        url: `/api/grn/${grn.id}/invoice`,
      },
    })),
  };
}

// =====================================================
// GET STORE PURCHASES
// =====================================================

exports.getStorePurchases = async (req, res) => {
  try {
    const params = scope(req, context(req));

    const page = int(
      req.query.page,
      1,
      1000000
    );

    const limit = int(
      req.query.limit,
      10,
      50
    );

    const invoicePage = int(
      req.query.invoicePage,
      1,
      1000000
    );

    const invoiceLimit = int(
      req.query.invoiceLimit,
      2,
      20
    );

    Object.assign(params, readFilters(req));

    if (
      invoicePage > 1 &&
      !params.supplierCode
    ) {
      fail(
        400,
        "Select a supplier to paginate invoices"
      );
    }

    Object.assign(params, {
      limit,

      offset: (page - 1) * limit,

      invoiceOffset:
        (invoicePage - 1) * invoiceLimit,

      invoiceEnd:
        invoicePage * invoiceLimit,
    });

    const data = await sequelize.transaction(
      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS
            .REPEATABLE_READ,
      },

      async (transaction) => {
        const select = (sql, extra = {}) =>
          sequelize.query(sql, {
            replacements: {
              ...params,
              ...extra,
            },

            type: QueryTypes.SELECT,
            transaction,
          });

        // STORE DETAILS

        const [store] = await select(STORE_SQL);

        if (!store) {
          fail(
            404,
            "Store not found in selected company"
          );
        }

        matchStore(params, store);

        // SUMMARY CARDS

        const [summary] = await select(
          GROUPED + `
            SELECT
              COUNT(DISTINCT supplier_code)
                AS total_suppliers,

              COUNT(*) AS total_invoices,

              COALESCE(
                SUM(purchase_value), 0
              ) AS total_purchase_value

            FROM invoices
          `
        );

        // FILTERED SUPPLIER COUNT

        const [count] = await select(
          GROUPED + `
            SELECT COUNT(*) AS total
            FROM vendors
          `
        );

        // SUPPLIER TABLE

        const vendors = await select(
          GROUPED + `
            SELECT *
            FROM vendors

            ORDER BY
              recent_invoice_date DESC,
              supplier_code

            LIMIT :limit
            OFFSET :offset
          `
        );

        const codes = vendors.map(
          (vendor) => vendor.supplier_code
        );

        // INVOICES UNDER EACH SUPPLIER

        const previews = codes.length
          ? await select(
              GROUPED + `,
              ranked AS (
                SELECT *,
                  ROW_NUMBER() OVER(
                    PARTITION BY supplier_code

                    ORDER BY
                      invoice_date DESC,
                      last_converted_at DESC,
                      grn_id DESC
                  ) AS rn

                FROM filtered

                WHERE supplier_code IN (:codes)
              )

              SELECT *
              FROM ranked

              WHERE rn > :invoiceOffset
                AND rn <= :invoiceEnd

              ORDER BY supplier_code, rn
              `,
              { codes }
            )
          : [];

        // LATEST INVOICE ITEM DETAILS

        const ids = previews
          .filter(
            (invoice) => Number(invoice.rn) === 1
          )
          .map(
            (invoice) => invoice.grn_id
          );

        const details = ids.length
          ? await select(DETAILS, { ids })
          : [];

        const root =
          `/sql/v3/companies/${params.companyId}` +
          `/stores/${params.branchId}/purchases`;

        const total = Number(count.total);

        const filters = filterQuery(params);

        const exportUrl =
          root +
          "/export" +
          (filters ? "?" + filters : "");

        return {
          company: {
            id: store.company_id,
            name: store.company_name,
            code: store.company_code,
            logo: store.logo,
          },

          store: {
            branchId: store.id,
            storeName: store.name,
            storeCode: store.code,
            location: store.location,
            city: store.city,
            state: store.state,
            status: store.status,
          },

          summary: {
            totalSuppliers: Number(
              summary.total_suppliers
            ),

            totalInvoices: Number(
              summary.total_invoices
            ),

            totalPurchaseValue: money(
              summary.total_purchase_value
            ),

            purchaseReturns: null,

            purchaseReturnsEnabled: false,
          },

          actions: {
            canExport: true,
            exportUrl,
          },

          suppliers: vendors.map((vendor) => {
            const list = previews.filter(
              (invoice) =>
                invoice.supplier_code ===
                vendor.supplier_code
            );

            const latest = list.find(
              (invoice) => Number(invoice.rn) === 1
            );

            const invoiceTotal = Number(
              vendor.total_invoices
            );

            return {
              supplierCode: vendor.supplier_code,

              supplierName: vendor.supplier_name,

              totalInvoices: invoiceTotal,

              totalPurchaseValue: money(
                vendor.total_purchase_value
              ),

              recentInvoiceDate:
                vendor.recent_invoice_date,

              invoices: list.map((invoice) => ({
                invoiceId: invoice.grn_id,

                invoiceNumber:
                  invoice.invoice_number,

                invoiceDate:
                  invoice.invoice_date,

                purchaseValue: money(
                  invoice.purchase_value
                ),

                grnCount: Number(
                  invoice.grn_count
                ),

                isLatest:
                  Number(invoice.rn) === 1,

                viewUrl:
                  root +
                  "/invoices/" +
                  invoice.grn_id,
              })),

              latestInvoice: latest
                ? invoiceDetails(
                    details.filter(
                      (detail) =>
                        detail.anchor_id ===
                        latest.grn_id
                    )
                  )
                : null,

              invoicePagination: {
                page: invoicePage,

                limit: invoiceLimit,

                total: invoiceTotal,

                totalPages: Math.ceil(
                  invoiceTotal / invoiceLimit
                ),
              },

              viewAllInvoicesUrl:
                root +
                "?supplierCode=" +
                encodeURIComponent(
                  vendor.supplier_code
                ),
            };
          }),

          pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
          },
        };
      }
    );

    return res.status(200).json({
      success: true,
      message: "Store purchases fetched successfully",
      data,
    });

  } catch (error) {
    return errorResponse(res, error);
  }
};

// =====================================================
// GET SINGLE PURCHASE INVOICE
// =====================================================

exports.getPurchaseInvoice = async (req, res) => {
  try {
    const params = scope(req, context(req));

    if (!UUID.test(req.params.grnId || "")) {
      fail(400, "Invalid GRN ID");
    }

    const rows = await sequelize.query(
      DETAILS,
      {
        replacements: {
          ...params,
          ids: [req.params.grnId],
        },

        type: QueryTypes.SELECT,
      }
    );

    if (!rows.length) {
      fail(
        404,
        "Converted purchase invoice not found"
      );
    }

    return res.status(200).json({
      success: true,
      message: "Purchase invoice fetched successfully",
      data: invoiceDetails(rows),
    });

  } catch (error) {
    return errorResponse(res, error);
  }
};

// =====================================================
// EXPORT PURCHASE HISTORY
// =====================================================

exports.exportStorePurchases = async (req, res) => {
  try {
    const params = {
      ...scope(req, context(req)),
      ...readFilters(req),
    };

    const rows = await sequelize.transaction(
      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS
            .REPEATABLE_READ,
      },

      async (transaction) => {
        const select = (sql) =>
          sequelize.query(sql, {
            replacements: params,
            type: QueryTypes.SELECT,
            transaction,
          });

        const [store] = await select(STORE_SQL);

        if (!store) {
          fail(
            404,
            "Store not found in selected company"
          );
        }

        matchStore(params, store);

        const result = await select(
          GROUPED + `
            SELECT
              supplier_code,
              supplier_name,
              total_invoices,
              total_purchase_value,
              recent_invoice_date

            FROM vendors

            ORDER BY
              recent_invoice_date DESC,
              supplier_code

            LIMIT 10001
          `
        );

        if (result.length > 10000) {
          fail(
            413,
            "Export exceeds 10000 suppliers. Please narrow the filters."
          );
        }

        return result;
      }
    );

    const header = [
      "Supplier Code",
      "Supplier",
      "Total Invoices",
      "Total Purchase Value (INR, GST inclusive)",
      "Recent Invoice Date",
    ];

    const lines = [
      header.map(csvCell).join(","),
    ];

    for (const row of rows) {
      lines.push(
        [
          csvCell(row.supplier_code),

          csvCell(row.supplier_name),

          String(Number(row.total_invoices)),

          money(row.total_purchase_value),

          csvCell(row.recent_invoice_date),
        ].join(",")
      );
    }

    res.setHeader(
      "Content-Type",
      "text/csv; charset=utf-8"
    );

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="purchase-history-${params.companyId}-${params.branchId}.csv"`
    );

    res.setHeader(
      "Cache-Control",
      "no-store"
    );

    return res
      .status(200)
      .send(
        "\uFEFF" +
        lines.join("\r\n") +
        "\r\n"
      );

  } catch (error) {
    return errorResponse(res, error);
  }
};