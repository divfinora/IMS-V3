const {
  QueryTypes,
  Transaction,
} = require("sequelize");

const Decimal = require("decimal.js");

const {
  sequelize,
} = require("../../../model/SQL_Model");

// =====================================================
// GRN BASE QUERY
// =====================================================

const SCOPE = `
WITH store_grns AS (
  SELECT
    id,
    grn_number,
    rfq_id,
    rfq_number,
    created_at,
    receiving_date,
    company_id,
    branch_id,

    purchase_status,
    purchase_number,
    invoice_date,
    supplier_code,

    grand_total,
    total_taxable_amount,
    total_gst_amount,

    rfq_details->>'supplierName'
      AS supplier_name,

    items,
    approval_status,
    inventory_posted_at,

    invoice_number,
    invoice_file_name,
    invoice_mime_type,
    invoice_size,

    (
      invoice_data IS NOT NULL
      AND invoice_size > 0
      AND invoice_mime_type IN (
        'application/pdf',
        'image/jpeg',
        'image/png'
      )
    ) AS has_invoice

  FROM public.grns

  WHERE company_id = :companyIdText

    AND branch_id = :branchIdText
)
`;

// =====================================================
// SEARCH AND FILTER QUERY
// =====================================================

const FILTERED = SCOPE + `,
filtered_grns AS (
  SELECT *
  FROM store_grns g

  WHERE (
    :search = ''

    OR :storeSearchMatch

    OR STRPOS(
      LOWER(COALESCE(g.grn_number, '')),
      LOWER(:search)
    ) > 0

    OR STRPOS(
      LOWER(COALESCE(g.rfq_number, '')),
      LOWER(:search)
    ) > 0

    OR STRPOS(
      LOWER(COALESCE(g.supplier_name, '')),
      LOWER(:search)
    ) > 0

    OR STRPOS(
      LOWER(COALESCE(g.invoice_number, '')),
      LOWER(:search)
    ) > 0

    OR EXISTS (
      SELECT 1

      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(g.items) = 'array'
          THEN g.items
          ELSE '[]'::jsonb
        END
      ) AS item

      WHERE STRPOS(
        LOWER(COALESCE(item->>'itemCode', '')),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(COALESCE(item->>'productName', '')),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(
          COALESCE(
            item->>'materialDescription', ''
          )
        ),
        LOWER(:search)
      ) > 0
    )
  )

  AND (
    :approvalStatus = ''
    OR g.approval_status = :approvalStatus
  )

  AND (
    CAST(:fromDate AS date) IS NULL

    OR g.created_at >= (
      CAST(:fromDate AS date)::timestamp
      AT TIME ZONE 'Asia/Kolkata'
    )
  )

  AND (
    CAST(:toDate AS date) IS NULL

    OR g.created_at < (
      (CAST(:toDate AS date) + 1)::timestamp
      AT TIME ZONE 'Asia/Kolkata'
    )
  )
)
`;

// =====================================================
// VALIDATION HELPERS
// =====================================================

function positiveInt(value, fallback, max) {
  if (value === undefined) {
    return fallback;
  }

  if (
    !["string", "number"].includes(typeof value) ||
    !/^\d+$/.test(String(value))
  ) {
    return null;
  }

  const number = Number(value);

  return (
    Number.isSafeInteger(number) &&
    number >= 1 &&
    number <= max
  )
    ? number
    : null;
}

function validDate(value) {
  if (value === null) {
    return true;
  }

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith("0000-")
  ) {
    return false;
  }

  const date = new Date(
    value + "T00:00:00.000Z"
  );

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

// =====================================================
// FORMAT GRN TABLE ROW
// =====================================================

function formatGRN(
  row,
  isAdmin,
  canPurchase
) {
  const items = Array.isArray(row.items)
    ? row.items
    : [];

  const byUom = new Map();

  // CALCULATE QUANTITY UNIT-WISE

  for (const item of items) {
    const uom =
      String(item.uom || "")
        .trim()
        .toUpperCase() || "UNKNOWN";

    const quantity = new Decimal(
      item.quantity
    );

    if (
      !quantity.isFinite() ||
      quantity.lte(0)
    ) {
      throw new Error(
        "Invalid GRN item quantity"
      );
    }

    byUom.set(
      uom,
      (
        byUom.get(uom) ||
        new Decimal(0)
      ).plus(quantity)
    );
  }

  const quantityByUom = [
    ...byUom.entries(),
  ].map(([uom, quantity]) => ({
    uom,
    quantity: quantity.toNumber(),
  }));

  const singleUnit =
    quantityByUom.length === 1 &&
    quantityByUom[0].uom !== "UNKNOWN";

  // INVENTORY STATUS

  const inventoryPosted = Boolean(
    row.inventory_posted_at
  );

  // APPROVAL STATUS

  const status = {
    pending: "Pending Approval",
    approved: "Approved",
    rejected: "Rejected",
  }[row.approval_status] || "Unknown";

  const canReview =
    isAdmin &&
    row.approval_status === "pending" &&
    !inventoryPosted;

  // =====================================================
  // CONVERT TO PURCHASE BUTTON
  // =====================================================

  const canConvertToPurchase =
    canPurchase &&
    row.approval_status === "approved" &&
    inventoryPosted &&
    row.purchase_status === "not_converted" &&
    row.grand_total != null &&
    row.total_taxable_amount != null &&
    row.total_gst_amount != null &&
    Boolean(
      String(row.supplier_name || "").trim()
    );

  const canViewPurchase =
    row.purchase_status === "converted";

  // =====================================================
  // INVOICE DOWNLOAD
  // =====================================================

  const hasInvoice =
    row.has_invoice === true;

  const invoiceUrl = hasInvoice
    ? `/api/grn/${row.id}/invoice`
    : null;

  // =====================================================
  // RESPONSE
  // =====================================================

  return {
    id: row.id,

    grnNumber: row.grn_number,

    rfqId: row.rfq_id,

    rfqNumber: row.rfq_number,

    createdOn: row.created_at,

    receivingDate: row.receiving_date,

    items: items.length,

    totalQuantity: singleUnit
      ? quantityByUom[0].quantity
      : quantityByUom.length === 0
        ? 0
        : null,

    uom: singleUnit
      ? quantityByUom[0].uom
      : null,

    quantityByUom,

    totalQuantityDisplay:
      quantityByUom
        .map(
          (item) =>
            item.quantity + " " + item.uom
        )
        .join(" + ") || "0",

    supplierName: row.supplier_name,

    invoiceNumber: row.invoice_number,

    approvalStatus: row.approval_status,

    status,

    inventoryPosted,

    // PURCHASE DETAILS

    purchaseStatus: row.purchase_status,

    purchaseNumber: row.purchase_number,

    invoiceDate: row.invoice_date,

    supplierCode: row.supplier_code,

    // INVOICE FILE

    invoiceFile: hasInvoice
      ? {
          fileName: row.invoice_file_name,

          mimeType: row.invoice_mime_type,

          size: row.invoice_size,

          url: invoiceUrl,
        }
      : null,

    // ACTIONS

    actions: {
      canView: true,

      viewUrl:
        `/api/grn/${row.id}`,

      canViewInvoice: hasInvoice,

      viewInvoiceUrl: invoiceUrl,

      canDownload: hasInvoice,

      downloadUrl: invoiceUrl,

      canApprove: canReview,

      approveUrl: canReview
        ? `/api/grn/${row.id}/approve`
        : null,

      canReject: canReview,

      rejectUrl: canReview
        ? `/api/grn/${row.id}/reject`
        : null,

      canConvertToPurchase,

      convertPurchaseUrl: canConvertToPurchase
        ? `/api/grn/${row.id}/convert-purchase`
        : null,

      canViewPurchase,

      purchaseDetailUrl: canViewPurchase
        ? `/sql/v3/companies/${row.company_id}/stores/${row.branch_id}/purchases/invoices/${row.id}`
        : null,
    },
  };
}

// =====================================================
// GET STORE GRNs
// =====================================================

exports.getStoreGRNs = async (req, res) => {
  try {
    const user = req.user;

    // AUTHENTICATION CHECK

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    // ROLE VALIDATION

    const isAdmin =
      user.role === "super_admin" &&
      user.is_active !== false;

    const isEmployee =
      user.role === "employee" &&
      Boolean(user.is_active) &&
      user.id != null &&
      [
        "sales",
        "purchase",
        "inventory",
      ].some(
        (permission) =>
          user.permissions?.[permission] === true
      );

    if (!isAdmin && !isEmployee) {
      return res.status(403).json({
        success: false,
        message:
          "Super Admin, Sales, Purchase or Inventory access required",
      });
    }

    // =====================================================
    // REQUEST PARAMETERS
    // =====================================================

    const companyId = positiveInt(
      req.params.companyId,
      null,
      2147483647
    );

    const branchId = positiveInt(
      req.params.branchId,
      null,
      2147483647
    );

    const page = positiveInt(
      req.query.page,
      1,
      1000000
    );

    const limit = positiveInt(
      req.query.limit,
      10,
      100
    );

    const search =
      req.query.search ?? "";

    const approvalStatus =
      req.query.approvalStatus ?? "";

    const fromDate =
      req.query.fromDate || null;

    const toDate =
      req.query.toDate || null;

    // =====================================================
    // FILTER VALIDATION
    // =====================================================

    if (
      !companyId ||
      !branchId ||
      !page ||
      !limit ||
      typeof search !== "string" ||
      search.trim().length > 150 ||
      ![
        "",
        "pending",
        "approved",
        "rejected",
      ].includes(approvalStatus) ||
      !validDate(fromDate) ||
      !validDate(toDate) ||
      (
        fromDate &&
        toDate &&
        fromDate > toDate
      )
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid GRN filters, IDs or date range",
      });
    }

    // =====================================================
    // EMPLOYEE COMPANY AND STORE ACCESS
    // =====================================================

    if (
      !isAdmin &&
      (
        String(user.company_id) !==
          String(companyId) ||

        String(user.branch_id) !==
          String(branchId)
      )
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Access denied for this company or store",
      });
    }

    // =====================================================
    // DATABASE TRANSACTION
    // =====================================================

    const data = await sequelize.transaction(
      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS
            .REPEATABLE_READ,
      },

      async (transaction) => {
        const params = {
          companyId,
          branchId,

          companyIdText: String(companyId),

          branchIdText: String(branchId),

          search: search.trim(),

          storeSearchMatch: false,

          approvalStatus,

          fromDate,
          toDate,

          limit,

          offset: (page - 1) * limit,
        };

        const select = (sql) =>
          sequelize.query(sql, {
            replacements: params,
            transaction,
            type: QueryTypes.SELECT,
          });

        // =====================================================
        // STORE DETAILS
        // =====================================================

        const [store] = await select(`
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
        `);

        if (!store) {
          return null;
        }

        params.storeSearchMatch =
          Boolean(params.search) &&
          [store.name, store.code].some(
            (value) =>
              String(value || "")
                .toLowerCase()
                .includes(
                  params.search.toLowerCase()
                )
          );

        // =====================================================
        // SUMMARY CARDS
        // =====================================================

        const [summary] = await select(`
          SELECT
            COUNT(*) AS total_grns,

            COUNT(*) FILTER (
              WHERE approval_status = 'approved'
            ) AS approved_grns,

            COUNT(*) FILTER (
              WHERE approval_status = 'pending'
            ) AS pending_grns,

            COUNT(*) FILTER (
              WHERE approval_status = 'rejected'
            ) AS rejected_grns

          FROM public.grns

          WHERE company_id = :companyIdText
            AND branch_id = :branchIdText
        `);

        // =====================================================
        // TOTAL FILTERED RECORDS
        // =====================================================

        const [count] = await select(
          FILTERED + `
            SELECT COUNT(*) AS total
            FROM filtered_grns
          `
        );

        // =====================================================
        // GRN TABLE DATA
        // =====================================================

        const rows = await select(
          FILTERED + `
            SELECT *
            FROM filtered_grns

            ORDER BY
              created_at DESC,
              id DESC

            LIMIT :limit
            OFFSET :offset
          `
        );

        const total = Number(count.total);

        // =====================================================
        // FINAL RESPONSE DATA
        // =====================================================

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
            totalGRNs: Number(
              summary.total_grns
            ),

            approvedGRNs: Number(
              summary.approved_grns
            ),

            pendingGRNs: Number(
              summary.pending_grns
            ),

            rejectedGRNs: Number(
              summary.rejected_grns
            ),
          },

          grns: rows.map(
            (row) =>
              formatGRN(
                row,
                isAdmin,
                isAdmin ||
                  user.permissions?.purchase === true
              )
          ),

          pagination: {
            total,
            page,
            limit,

            totalPages: Math.ceil(
              total / limit
            ),
          },
        };
      }
    );

    // STORE NOT FOUND

    if (!data) {
      return res.status(404).json({
        success: false,
        message:
          "Store not found in selected company",
      });
    }

    // SUCCESS RESPONSE

    return res.status(200).json({
      success: true,
      message: "Store GRNs fetched successfully",
      data,
    });

  } catch (error) {
    console.error(
      "Failed to fetch store GRNs:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to fetch store GRNs",
    });
  }
};