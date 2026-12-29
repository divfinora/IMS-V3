const { QueryTypes, Transaction } = require("sequelize");

const Decimal = require("decimal.js");

const {
  sequelize,
  GRN,
} = require("../../../model/SQL_Model");

const {
  getGRNReservations,
  getItemQuantities,
} = require("../../../utils/grnReservations");

// =====================================================
// COMPANY AND BRANCH WISE RFQs
// =====================================================

const SCOPE = `
WITH store_rfqs AS (
  SELECT
    id,
    rfq_number,
    rfq_date,
    created_at,
    reference_number,
    supplier_name,
    items,
    approval_status,
    status
  FROM public.rfqs
  WHERE company_id = :companyIdText
    AND branch_id = :branchIdText
)
`;

// =====================================================
// SEARCH AND FILTERS
// =====================================================

const FILTERED = SCOPE + `,
filtered_rfqs AS (
  SELECT *
  FROM store_rfqs r
  WHERE (
    :search = ''

    OR STRPOS(
      LOWER(COALESCE(r.rfq_number, '')),
      LOWER(:search)
    ) > 0

    OR STRPOS(
      LOWER(COALESCE(r.supplier_name, '')),
      LOWER(:search)
    ) > 0

    OR STRPOS(
      LOWER(COALESCE(r.reference_number, '')),
      LOWER(:search)
    ) > 0

    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(r.items::jsonb) = 'array'
          THEN r.items::jsonb
          ELSE '[]'::jsonb
        END
      ) AS item

      WHERE STRPOS(
        LOWER(COALESCE(item->>'itemCode', '')),
        LOWER(:search)
      ) > 0

      OR STRPOS(
        LOWER(COALESCE(item->>'materialDescription', '')),
        LOWER(:search)
      ) > 0
    )
  )

  AND (
    :approvalStatus = ''
    OR r.approval_status = :approvalStatus
  )

  AND (
    :receivingStatus = ''
    OR r.status::text = :receivingStatus
  )

  AND (
    CAST(:fromDate AS date) IS NULL

    OR r.created_at >= (
      CAST(:fromDate AS date)::timestamp
      AT TIME ZONE 'Asia/Kolkata'
    )
  )

  AND (
    CAST(:toDate AS date) IS NULL

    OR r.created_at < (
      (CAST(:toDate AS date) + 1)::timestamp
      AT TIME ZONE 'Asia/Kolkata'
    )
  )
)
`;

// =====================================================
// POSITIVE INTEGER VALIDATION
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

  const n = Number(value);

  return (
    Number.isSafeInteger(n) &&
    n >= 1 &&
    n <= max
  )
    ? n
    : null;
}

// =====================================================
// DATE VALIDATION
// =====================================================

function validDate(value) {

  if (value === null) {
    return true;
  }

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const d = new Date(
    value + "T00:00:00.000Z"
  );

  return (
    Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === value
  );
}

// =====================================================
// FORMAT RFQ RESPONSE
// =====================================================

function formatRFQ(
  row,
  reservationMap,
  isAdmin,
  isEmployee
) {

  const items = Array.isArray(row.items)
    ? row.items
    : [];

  const byUom = new Map();

  let hasAvailable = false;
  let hasReserved = false;
  let hasReceived = false;

  // ===================================================
  // CALCULATE TOTAL QUANTITY
  // ===================================================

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
        "Invalid RFQ item quantity"
      );
    }

    byUom.set(
      uom,
      (byUom.get(uom) || new Decimal(0))
        .plus(quantity)
    );

    // CHECK RECEIVED AND RESERVED QUANTITY

    const q = getItemQuantities(
      item,
      reservationMap
    );

    if (q.availableQuantity > 0) {
      hasAvailable = true;
    }

    if (q.reservedQuantity > 0) {
      hasReserved = true;
    }

    if (
      Number(item.receivedQuantity || 0) > 0
    ) {
      hasReceived = true;
    }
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

  // ===================================================
  // CONVERT TO GRN PERMISSION
  // ===================================================

  const isConvertible =
    row.approval_status === "approved" &&
    row.status !== "completed" &&
    hasAvailable;

  const canConvertToGRN =
    isEmployee && isConvertible;

  // ===================================================
  // SUPER ADMIN APPROVAL PERMISSION
  // ===================================================

  const canReview =
    isAdmin &&
    row.approval_status === "pending" &&
    row.status === "pending" &&
    !hasReceived;

  // ===================================================
  // DISPLAY STATUS
  // ===================================================

  let displayStatus;

  if (
    row.approval_status === "rejected"
  ) {

    displayStatus = "Rejected";

  } else if (
    row.approval_status === "pending"
  ) {

    displayStatus = "Pending Approval";

  } else if (
    row.status === "completed"
  ) {

    displayStatus = "Confirmed";

  } else if (isConvertible) {

    displayStatus = "Action Due";

  } else if (hasReserved) {

    displayStatus = "GRN Approval Pending";

  } else if (
    row.status === "partially_received"
  ) {

    displayStatus = "Partially Received";

  } else {

    displayStatus = "Approved";
  }

  // ===================================================
  // FINAL RFQ ROW
  // ===================================================

  return {

    id: row.id,

    rfqNumber: row.rfq_number,

    rfqDate: row.rfq_date,

    createdOn: row.created_at,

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
          (q) => q.quantity + " " + q.uom
        )
        .join(" + ") || "0",

    supplierName: row.supplier_name,

    approvalStatus: row.approval_status,

    receivingStatus: row.status,

    status: displayStatus,

    isConvertible,

    canConvertToGRN,

    // =================================================
    // FRONTEND ACTION BUTTONS
    // =================================================

    actions: {

      canOpen: true,

      openUrl: `/api/rfq/${row.id}`,

      canConvertToGRN,

      grnPreviewUrl: canConvertToGRN
        ? `/api/rfq/${row.id}/grn-preview`
        : null,

      canApprove: canReview,

      approveUrl: canReview
        ? `/api/rfq/${row.id}/approve`
        : null,

      canReject: canReview,

      rejectUrl: canReview
        ? `/api/rfq/${row.id}/reject`
        : null,

      canDownload: false,

      downloadUrl: null,
    },
  };
}

// =====================================================
// GET STORE RFQs
// =====================================================

exports.getStoreRFQs = async (req, res) => {

  try {

    // =================================================
    // AUTHENTICATION
    // =================================================

    const user = req.user;

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const isAdmin =
      user.role === "super_admin" &&
      user.is_active !== false;

    const isEmployee =
      user.role === "employee" &&
      Boolean(user.is_active) &&
      user.id != null &&
      (
        user.permissions?.sales === true ||
        user.permissions?.purchase === true
      );

    if (!isAdmin && !isEmployee) {
      return res.status(403).json({
        success: false,
        message:
          "Super Admin, Sales or Purchase access required",
      });
    }

    // =================================================
    // PARAMS AND QUERY FILTERS
    // =================================================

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

    const receivingStatus =
      req.query.receivingStatus ?? "";

    const fromDate =
      req.query.fromDate || null;

    const toDate =
      req.query.toDate || null;

    // =================================================
    // VALIDATION
    // =================================================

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

      ![
        "",
        "pending",
        "partially_received",
        "completed",
      ].includes(receivingStatus) ||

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
          "Invalid RFQ filters, IDs or date range",
      });
    }

    // =================================================
    // COMPANY AND BRANCH ACCESS CONTROL
    // =================================================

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

    // =================================================
    // DATABASE TRANSACTION
    // =================================================

    const data = await sequelize.transaction(

      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS.REPEATABLE_READ,
      },

      async (transaction) => {

        const params = {

          companyId,

          branchId,

          companyIdText: String(companyId),

          branchIdText: String(branchId),

          page,

          limit,

          offset: (page - 1) * limit,

          search: search.trim(),

          approvalStatus,

          receivingStatus,

          fromDate,

          toDate,
        };

        const select = (sql) =>
          sequelize.query(sql, {
            replacements: params,
            transaction,
            type: QueryTypes.SELECT,
          });

        // =============================================
        // FETCH STORE AND COMPANY DETAILS
        // =============================================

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

        // =============================================
        // SUMMARY CARDS
        // =============================================

        const [summary] = await select(

          SCOPE + `

          SELECT

            COUNT(*) AS total_rfqs,

            COUNT(*) FILTER (
              WHERE approval_status = 'approved'
            ) AS approved_rfqs,

            COUNT(*) FILTER (
              WHERE approval_status = 'pending'
            ) AS pending_rfqs,

            COUNT(*) FILTER (
              WHERE approval_status = 'rejected'
            ) AS rejected_rfqs

          FROM store_rfqs

        `);

        // =============================================
        // TOTAL FILTERED RECORDS
        // =============================================

        const [count] = await select(

          FILTERED + `

          SELECT COUNT(*) AS total
          FROM filtered_rfqs

        `);

        // =============================================
        // FETCH RFQ TABLE
        // =============================================

        const rows = await select(

          FILTERED + `

          SELECT *
          FROM filtered_rfqs

          ORDER BY
            created_at DESC,
            id DESC

          LIMIT :limit
          OFFSET :offset

        `);

        // =============================================
        // CHECK PENDING GRN RESERVATIONS
        // =============================================

        const reservations =
          await getGRNReservations(
            GRN,
            rows.map((r) => r.id),
            transaction
          );

        const total = Number(count.total);

        // =============================================
        // FINAL RESPONSE
        // =============================================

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

            totalRFQs: Number(
              summary.total_rfqs
            ),

            approvedRFQs: Number(
              summary.approved_rfqs
            ),

            pendingRFQs: Number(
              summary.pending_rfqs
            ),

            rejectedRFQs: Number(
              summary.rejected_rfqs
            ),
          },

          rfqs: rows.map((row) =>
            formatRFQ(
              row,
              reservations.get(row.id) ||
                new Map(),
              isAdmin,
              isEmployee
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

    // =================================================
    // STORE NOT FOUND
    // =================================================

    if (!data) {
      return res.status(404).json({
        success: false,
        message:
          "Store not found in selected company",
      });
    }

    return res.status(200).json({
      success: true,
      message:
        "Store RFQs fetched successfully",
      data,
    });

  } catch (error) {

    console.error(
      "Failed to fetch store RFQs:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to fetch store RFQs",
    });
  }
};