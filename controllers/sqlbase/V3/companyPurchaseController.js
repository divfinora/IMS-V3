const { QueryTypes, Transaction } = require("sequelize");

const Decimal = require("decimal.js");

const {
  sequelize,
} = require("../../../model/SQL_Model");

// =====================================================
// COMMON HELPERS
// =====================================================

const Money = Decimal.clone({
  precision: 40,
});

const money = (value) =>
  new Money(value ?? 0).toFixed(2);

function fail(status, message) {
  throw Object.assign(
    new Error(message),
    { status }
  );
}

// =====================================================
// SUPER ADMIN ACCESS
// =====================================================

function adminOnly(req) {
  if (!req.user) {
    fail(401, "Authentication required");
  }

  if (
    req.user.role !== "super_admin" ||
    req.user.is_active === false
  ) {
    fail(403, "Super Admin access required");
  }
}

// =====================================================
// INTEGER VALIDATION
// =====================================================

function positiveInt(
  value,
  fallback,
  max = 2147483647
) {
  if (
    value === undefined &&
    fallback !== undefined
  ) {
    return fallback;
  }

  if (
    !["string", "number"].includes(
      typeof value
    ) ||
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
}

// =====================================================
// DATE VALIDATION
// =====================================================

function validDate(value) {
  if (
    typeof value !== "string" ||
    !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(
    value + "T00:00:00Z"
  );

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

// =====================================================
// PURCHASE FILTERS
// =====================================================

function filters(req) {
  adminOnly(req);

  const companyId = positiveInt(
    req.params.companyId
  );

  const q = req.query || {};

  const search = q.search ?? "";

  const supplierCode = q.supplierCode ?? "";

  const fromDate = q.fromDate || null;

  const toDate = q.toDate || null;

  if (
    typeof search !== "string" ||
    search.length > 150 ||

    typeof supplierCode !== "string" ||
    supplierCode.length > 100 ||

    (fromDate && !validDate(fromDate)) ||

    (toDate && !validDate(toDate)) ||

    (
      fromDate &&
      toDate &&
      fromDate > toDate
    )
  ) {
    fail(400, "Invalid purchase filters");
  }

  return {
    companyId,

    companyIdText: String(companyId),

    branchId: q.branchId
      ? positiveInt(q.branchId)
      : null,

    search: search.trim(),

    supplierCode: supplierCode
      .trim()
      .toUpperCase(),

    fromDate,

    toDate,
  };
}

// =====================================================
// ERROR HANDLER
// =====================================================

function handleError(res, error) {
  if (
    [400, 401, 403, 404, 413].includes(
      error.status
    )
  ) {
    return res.status(error.status).json({
      success: false,
      message: error.message,
    });
  }

  console.error(
    "Company purchase error:",
    error
  );

  return res.status(500).json({
    success: false,
    message: "Company purchase operation failed",
  });
}

// =====================================================
// BASE PURCHASE SQL
// =====================================================
// Only approved, inventory-posted and converted GRNs.
// Selected company stores only.
// =====================================================

const BASE = `

WITH scoped AS (

  SELECT

    g.id,

    b.id AS branch_id,

    b.name AS store_name,

    b.code AS store_code,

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

    g.purchase_converted_at

  FROM public.grns g

  JOIN public.branches b

    ON g.branch_id = CAST(b.id AS text)

    AND b.company_id = :companyId

  WHERE g.company_id = :companyIdText

    AND g.approval_status = 'approved'

    AND g.purchase_status = 'converted'

    AND g.inventory_posted_at IS NOT NULL

    AND NULLIF(
      BTRIM(g.supplier_code),
      ''
    ) IS NOT NULL

    AND NULLIF(
      BTRIM(g.invoice_number),
      ''
    ) IS NOT NULL

    AND g.grand_total IS NOT NULL

    AND g.invoice_date IS NOT NULL

)

`;

// =====================================================
// STORE-WISE AND SUPPLIER-WISE PURCHASE GROUPING
// =====================================================
// Multiple GRNs belonging to the same supplier invoice
// in one store are grouped into a single invoice.
// =====================================================

const GROUPED = BASE + `

,

invoices AS (

  SELECT

    branch_id,

    store_name,

    store_code,

    supplier_code,

    invoice_key,

    invoice_date,

    (
      ARRAY_AGG(
        id

        ORDER BY

          purchase_converted_at DESC NULLS LAST,

          id DESC
      )
    )[1] AS grn_id,

    (
      ARRAY_AGG(
        invoice_number

        ORDER BY

          purchase_converted_at DESC NULLS LAST,

          id DESC
      )
    )[1] AS invoice_number,

    (
      ARRAY_AGG(
        supplier_name

        ORDER BY

          purchase_converted_at DESC NULLS LAST,

          id DESC
      )
    )[1] AS supplier_name,

    COUNT(*) AS grn_count,

    SUM(grand_total) AS purchase_value,

    MAX(purchase_converted_at)
      AS last_converted_at,

    BOOL_OR(

      :search = ''

      OR

      STRPOS(

        LOWER(

          CONCAT_WS(

            ' ',

            store_name,

            store_code,

            supplier_name,

            supplier_code,

            invoice_number,

            grn_number,

            rfq_number,

            purchase_number

          )

        ),

        LOWER(:search)

      ) > 0

    ) AS matches

  FROM scoped

  GROUP BY

    branch_id,

    store_name,

    store_code,

    supplier_code,

    invoice_key,

    invoice_date

),

filtered AS (

  SELECT *

  FROM invoices

  WHERE matches

    AND (

      CAST(:branchId AS integer) IS NULL

      OR branch_id = :branchId

    )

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

    branch_id,

    store_name,

    store_code,

    supplier_code,

    (

      ARRAY_AGG(

        supplier_name

        ORDER BY

          invoice_date DESC,

          last_converted_at DESC NULLS LAST,

          grn_id DESC

      )

    )[1] AS supplier_name,

    COUNT(*) AS total_invoices,

    SUM(purchase_value)
      AS total_purchase_value,

    MAX(invoice_date)
      AS recent_invoice_date

  FROM filtered

  GROUP BY

    branch_id,

    store_name,

    store_code,

    supplier_code

)

`;

// =====================================================
// SUPPLIER SORTING AND PAGINATION
// =====================================================

const ORDER = `

  ORDER BY

    recent_invoice_date DESC,

    branch_id,

    supplier_code

`;

const VENDOR_PAGE = `

  SELECT *

  FROM vendors

  ${ORDER}

  LIMIT :limit

  OFFSET :offset

`;

// =====================================================
// FETCH SUPPLIER INVOICE HISTORY
// =====================================================

const PREVIEWS = GROUPED + `

,

visible_vendors AS (

  ${VENDOR_PAGE}

),

ranked AS (

  SELECT

    i.*,

    ROW_NUMBER() OVER (

      PARTITION BY

        i.branch_id,

        i.supplier_code

      ORDER BY

        i.invoice_date DESC,

        i.last_converted_at DESC NULLS LAST,

        i.grn_id DESC

    ) AS rn

  FROM filtered i

  JOIN visible_vendors v

    USING (branch_id, supplier_code)

)

SELECT *

FROM ranked

WHERE rn > :invoiceOffset

  AND rn <= :invoiceEnd

ORDER BY

  branch_id,

  supplier_code,

  rn

`;

// =====================================================
// FETCH COMPLETE INVOICE DETAILS
// =====================================================

const DETAILS = BASE + `

SELECT

  a.id AS anchor_id,

  s.*,

  g.items,

  g.invoice_file_name,

  g.invoice_mime_type,

  g.invoice_size

FROM scoped a

JOIN scoped s

  ON s.branch_id = a.branch_id

  AND s.supplier_code = a.supplier_code

  AND s.invoice_key = a.invoice_key

  AND s.invoice_date = a.invoice_date

JOIN public.grns g

  ON g.id = s.id

WHERE a.id IN (:ids)

ORDER BY

  s.purchase_converted_at DESC NULLS LAST,

  s.id DESC

`;

// =====================================================
// FORMAT COMPLETE INVOICE DETAILS
// =====================================================

function detail(rows, companyId) {
  if (!rows.length) {
    return null;
  }

  const r = rows[0];

  const sum = (field) =>
    rows
      .reduce(
        (total, record) =>
          total.plus(
            record[field] ?? 0
          ),

        new Money(0)
      )
      .toFixed(2);

  const root =
    "/sql/v3/companies/" +
    companyId +
    "/stores/" +
    r.branch_id +
    "/purchases";

  const rfqNumbers = [
    ...new Set(
      rows.map(
        (record) => record.rfq_number
      )
    ),
  ];

  return {
    invoiceId: r.anchor_id,

    invoiceNumber: r.invoice_number,

    invoiceDate: r.invoice_date,

    supplierCode: r.supplier_code,

    supplierName: r.supplier_name,

    supplierGstin: r.supplier_gstin,

    branchId: r.branch_id,

    storeName: r.store_name,

    storeCode: r.store_code,

    rfqNumber:
      rfqNumbers.length === 1
        ? rfqNumbers[0]
        : null,

    rfqNumbers,

    totalTaxableAmount: sum(
      "total_taxable_amount"
    ),

    totalGstAmount: sum(
      "total_gst_amount"
    ),

    totalPurchaseValue: sum(
      "grand_total"
    ),

    viewUrl:
      root +
      "/invoices/" +
      r.anchor_id,

    // =================================================
    // INVOICE PRODUCTS
    // =================================================

    items: rows.flatMap((g) =>
      (
        Array.isArray(g.items)
          ? g.items
          : []
      ).map((item) => ({

        grnId: g.id,

        grnNumber: g.grn_number,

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
    ),

    // =================================================
    // RELATED GRNS
    // =================================================

    grns: rows.map((g) => ({

      id: g.id,

      grnNumber: g.grn_number,

      purchaseNumber: g.purchase_number,

      rfqId: g.rfq_id,

      rfqNumber: g.rfq_number,

      viewUrl:
        "/api/grn/" + g.id,

      invoiceFile: {

        fileName: g.invoice_file_name,

        mimeType: g.invoice_mime_type,

        size: g.invoice_size,

        url:
          "/api/grn/" +
          g.id +
          "/invoice",

      },

    })),

  };
}

// =====================================================
// VALIDATE SELECTED COMPANY AND STORE
// =====================================================

async function withCompany(params, work) {
  return sequelize.transaction(

    {
      isolationLevel:
        Transaction.ISOLATION_LEVELS
          .REPEATABLE_READ,
    },

    async (transaction) => {

      const select = (
        sql,
        extra = {}
      ) =>
        sequelize.query(sql, {

          replacements: {

            ...params,

            ...extra,

          },

          type: QueryTypes.SELECT,

          transaction,

        });

      // ===============================================
      // GET COMPANY DETAILS
      // ===============================================

      const [company] = await select(`

        SELECT

          id,

          company_name,

          company_code

        FROM public.companies

        WHERE id = :companyId

      `);

      if (!company) {
        fail(404, "Company not found");
      }

      // ===============================================
      // GET COMPANY STORES
      // ===============================================

      const stores = await select(`

        SELECT

          id AS "branchId",

          name AS "storeName",

          code AS "storeCode",

          status

        FROM public.branches

        WHERE company_id = :companyId

        ORDER BY name, id

      `);

      if (
        params.branchId &&

        !stores.some(
          (store) =>
            Number(store.branchId) ===
            params.branchId
        )
      ) {
        fail(
          404,
          "Store not found in selected company"
        );
      }

      return work(
        select,
        company,
        stores
      );

    }

  );
}

// =====================================================
// GENERATE FILTER QUERY STRING
// =====================================================

function queryString(
  params,
  extra = {}
) {
  const search = new URLSearchParams();

  const values = {

    search: params.search,

    supplierCode: params.supplierCode,

    branchId: params.branchId,

    fromDate: params.fromDate,

    toDate: params.toDate,

    ...extra,

  };

  for (
    const [key, value] of
    Object.entries(values)
  ) {

    if (
      value != null &&
      value !== ""
    ) {

      search.set(
        key,
        String(value)
      );

    }

  }

  return search.size
    ? "?" + search.toString()
    : "";
}

// =====================================================
// GET COMPANY PURCHASE HISTORY
// =====================================================
// GET /sql/v3/companies/:companyId/purchases
// =====================================================

exports.getCompanyPurchases = async (
  req,
  res
) => {

  try {

    const params = filters(req);

    const q = req.query || {};

    // ===============================================
    // MAIN TABLE PAGINATION
    // ===============================================

    const page = positiveInt(
      q.page,
      1,
      1000000
    );

    const limit = positiveInt(
      q.limit,
      4,
      50
    );

    // ===============================================
    // INVOICE PAGINATION
    // ===============================================

    const invoicePage = positiveInt(
      q.invoicePage,
      1,
      1000000
    );

    const invoiceLimit = positiveInt(
      q.invoiceLimit,
      2,
      20
    );

    if (
      invoicePage > 1 &&

      (
        !params.branchId ||
        !params.supplierCode
      )
    ) {

      fail(
        400,
        "Select a store and supplier to paginate invoices"
      );

    }

    Object.assign(params, {

      limit,

      offset:
        (page - 1) * limit,

      invoiceOffset:
        (invoicePage - 1) *
        invoiceLimit,

      invoiceEnd:
        invoicePage *
        invoiceLimit,

    });

    // ===============================================
    // FETCH PURCHASE HISTORY DATA
    // ===============================================

    const data = await withCompany(

      params,

      async (
        select,
        company,
        stores
      ) => {

        // ===========================================
        // COMPANY-WISE SUMMARY CARDS
        // ===========================================

        const [summary] = await select(

          GROUPED + `

            SELECT

              COUNT(
                DISTINCT supplier_code
              ) AS total_suppliers,

              COUNT(*) AS total_invoices,

              COALESCE(
                SUM(purchase_value),
                0
              ) AS total_purchase_value

            FROM invoices

          `

        );

        // ===========================================
        // TOTAL SUPPLIER TABLE ROWS
        // ===========================================

        const [count] = await select(

          GROUPED + `

            SELECT

              COUNT(*) AS total

            FROM vendors

          `

        );

        // ===========================================
        // GET VENDOR-WISE PURCHASE HISTORY
        // ===========================================

        const vendors = await select(

          GROUPED +

          VENDOR_PAGE

        );

        // ===========================================
        // GET INVOICES FOR VISIBLE SUPPLIERS
        // ===========================================

        const previews = vendors.length

          ? await select(PREVIEWS)

          : [];

        // ===========================================
        // GET LATEST INVOICE IDS
        // ===========================================

        const latestIds = previews

          .filter(
            (invoice) =>
              Number(invoice.rn) === 1
          )

          .map(
            (invoice) =>
              invoice.grn_id
          );

        // ===========================================
        // GET LATEST INVOICE ITEM DETAILS
        // ===========================================

        const details = latestIds.length

          ? await select(

              DETAILS,

              {
                ids: latestIds,
              }

            )

          : [];

        const root =
          "/sql/v3/companies/" +
          params.companyId +
          "/purchases";

        // ===========================================
        // FORMAT SUPPLIER ROWS
        // ===========================================

        const supplierRows = vendors.map(
          (v) => {

            // FILTER PARTICULAR STORE AND SUPPLIER

            const list = previews.filter(
              (invoice) =>

                invoice.branch_id ===
                  v.branch_id &&

                invoice.supplier_code ===
                  v.supplier_code
            );

            const latest = list.find(
              (invoice) =>
                Number(invoice.rn) === 1
            );

            const total = Number(
              v.total_invoices
            );

            const storeRoot =
              "/sql/v3/companies/" +
              params.companyId +
              "/stores/" +
              v.branch_id +
              "/purchases";

            return {

              // STORE DETAILS

              branchId: v.branch_id,

              storeName: v.store_name,

              storeCode: v.store_code,

              // SUPPLIER DETAILS

              supplierCode: v.supplier_code,

              supplierName: v.supplier_name,

              // PURCHASE SUMMARY

              totalInvoices: total,

              totalPurchaseValue: money(
                v.total_purchase_value
              ),

              recentInvoiceDate:
                v.recent_invoice_date,

              // =====================================
              // SUPPLIER INVOICES
              // =====================================

              invoices: list.map(
                (invoice) => ({

                  invoiceId:
                    invoice.grn_id,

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

                    storeRoot +

                    "/invoices/" +

                    invoice.grn_id,

                })
              ),

              // =====================================
              // LATEST INVOICE COMPLETE DETAILS
              // =====================================

              latestInvoice: latest

                ? detail(

                    details.filter(
                      (record) =>

                        record.anchor_id ===
                        latest.grn_id
                    ),

                    params.companyId

                  )

                : null,

              // =====================================
              // INVOICE PAGINATION
              // =====================================

              invoicePagination: {

                page: invoicePage,

                limit: invoiceLimit,

                total,

                totalPages: Math.ceil(
                  total / invoiceLimit
                ),

              },

              // =====================================
              // VIEW ALL INVOICES URL
              // =====================================

              viewAllInvoicesUrl:

                root +

                queryString(params, {

                  branchId:
                    v.branch_id,

                  supplierCode:
                    v.supplier_code,

                  page: 1,

                  invoicePage: 1,

                  invoiceLimit: 20,

                }),

            };

          }
        );

        const total = Number(count.total);

        // ===========================================
        // FINAL API RESPONSE
        // ===========================================

        return {

          company: {

            id: company.id,

            name: company.company_name,

            code: company.company_code,

          },

          // =========================================
          // TOP SUMMARY CARDS
          // =========================================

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

          // =========================================
          // AVAILABLE FILTERS
          // =========================================

          filters: {

            stores,

          },

          // =========================================
          // EXPORT ACTION
          // =========================================

          actions: {

            canExport: true,

            exportUrl:

              root +

              "/export" +

              queryString(params),

          },

          // =========================================
          // VENDOR-WISE PURCHASE HISTORY
          // =========================================

          suppliers: supplierRows,

          // =========================================
          // MAIN TABLE PAGINATION
          // =========================================

          pagination: {

            page,

            limit,

            total,

            totalPages: Math.ceil(
              total / limit
            ),

          },

        };

      }

    );

    res.setHeader(
      "Cache-Control",
      "private, no-store"
    );

    return res.status(200).json({

      success: true,

      message:
        "Company purchases fetched successfully",

      data,

    });

  } catch (error) {

    return handleError(
      res,
      error
    );

  }

};

// =====================================================
// CSV HELPER
// =====================================================

function csvCell(value) {

  let text = String(
    value ?? ""
  );

  // Prevent spreadsheet formula injection.

  if (
    /^[\s\uFEFF]*[=+\-@]/.test(text) ||

    /^[\t\r\n]/.test(text)
  ) {

    text = "'" + text;

  }

  return (
    '"' +

    text.replace(/"/g, '""') +

    '"'
  );

}

// =====================================================
// EXPORT COMPANY PURCHASE HISTORY
// =====================================================
// GET /sql/v3/companies/:companyId/purchases/export
// =====================================================

exports.exportCompanyPurchases = async (
  req,
  res
) => {

  try {

    const params = filters(req);

    // ===============================================
    // GET ALL MATCHING SUPPLIER ROWS
    // ===============================================

    const rows = await withCompany(

      params,

      async (select) => {

        const result = await select(

          GROUPED +

          " SELECT * FROM vendors " +

          ORDER +

          " LIMIT 10001 "

        );

        if (result.length > 10000) {

          fail(
            413,
            "Export exceeds 10000 rows. Apply filters."
          );

        }

        return result;

      }

    );

    // ===============================================
    // CSV HEADERS
    // ===============================================

    const headers = [

      "Store Code",

      "Store",

      "Supplier Code",

      "Supplier",

      "Total Invoices",

      "Total Purchase Value (INR, including GST)",

      "Recent Invoice Date",

    ];

    // ===============================================
    // GENERATE CSV DATA
    // ===============================================

    const lines = [

      headers.map(csvCell).join(","),

    ];

    for (const r of rows) {

      lines.push(

        [

          csvCell(r.store_code),

          csvCell(r.store_name),

          csvCell(r.supplier_code),

          csvCell(r.supplier_name),

          String(
            Number(r.total_invoices)
          ),

          money(
            r.total_purchase_value
          ),

          csvCell(
            r.recent_invoice_date
          ),

        ].join(",")

      );

    }

    // ===============================================
    // CSV DOWNLOAD RESPONSE
    // ===============================================

    res.setHeader(

      "Cache-Control",

      "private, no-store"

    );

    res.setHeader(

      "Content-Type",

      "text/csv; charset=utf-8"

    );

    res.setHeader(

      "Content-Disposition",

      'attachment; filename="company-purchases-' +

        params.companyId +

        '.csv"'

    );

    return res.status(200).send(

      "\uFEFF" +

      lines.join("\r\n") +

      "\r\n"

    );

  } catch (error) {

    return handleError(
      res,
      error
    );

  }

};