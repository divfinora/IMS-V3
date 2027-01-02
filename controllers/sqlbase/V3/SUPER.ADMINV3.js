const { QueryTypes } = require("sequelize");

const {
  sequelize,
} = require("../../../model/SQL_Model");


// =====================================================
// COMMON VALIDATION
// =====================================================

function check(condition, message, status = 400) {

  if (!condition) {

    throw Object.assign(
      new Error(message),
      { status }
    );

  }

}


function id(value) {

  check(

    ["number", "string"].includes(typeof value) &&

    /^[1-9]\d*$/.test(String(value)) &&

    Number(value) <= 2147483647,

    "Invalid ID or pagination value"

  );

  return Number(value);

}


// =====================================================
// COMMON SQL QUERY
// =====================================================

function docQuery(
  sql,
  replacements = {},
  transaction
) {

  return sequelize.query(sql, {

    replacements,

    transaction,

    type: QueryTypes.SELECT,

  });

}


// =====================================================
// COMMON API HANDLER
// SUPER ADMIN ONLY
// =====================================================

const api = (handler) => async (req, res) => {

  try {

    check(
      req.user,
      "Authentication required",
      401
    );

    check(
      req.user.role === "super_admin",
      "Super Admin access required",
      403
    );

    res.set(
      "Cache-Control",
      "private, no-store"
    );

    return await handler(req, res);

  } catch (error) {

    console.error(
      "SUPER ADMIN SALES ERROR:",
      error.message
    );

    if (res.headersSent) return;

    return res.status(
      error.status || 500
    ).json({

      success: false,

      message: error.status
        ? error.message
        : "Failed to fetch sales dashboard",

    });

  }

};


// =====================================================
// DOCUMENT CONFIGURATION
// =====================================================

const tables = {

  so: "public.v3_sales_orders",

  pl: "public.v3_packing_lists",

  dc: "public.v3_delivery_challans",

  invoice: "public.invoices",

  returns: "public.v3_sales_returns",

};


const documentNumbers = {

  so: "x.so_number",

  pl: "x.packing_number",

  dc: "x.challan_number",

  invoice: "x.invoice_no",

  returns: "x.return_number",

};


// =====================================================
// INVOICE WORKFLOW
// SUPPORT EXISTING DATABASE
// =====================================================

const invoiceWorkflow = `

  COALESCE(

    to_jsonb(x)->>'workflow_state',

    CASE

      WHEN x.status IN ('final', 'paid')

      THEN 'completed'

      ELSE 'draft'

    END

  )

`;


const documentStatuses = {

  so: "x.status",

  pl: "x.approval_state",

  dc: "x.status",

  invoice: invoiceWorkflow,

  returns: "x.status",

};


// =====================================================
// STATUS LABELS
// =====================================================

const statusLabels = {

  pending: "Pending",

  confirmed: "Confirmed",

  on_hold: "On Hold",

  partially_packed: "Partially",

  packed: "Packed",

  partially_dispatched: "Partially",

  dispatched: "Dispatched",

  completed: "Completed",

  invoiced: "Completed",

  cancelled: "Cancelled",

  approved: "Approved",

  pending_approval: "Action Required",

  rejected: "Rejected",

  ready_to_dispatch: "Ready to Dispatch",

  delivered: "Delivered",

  eway_pending: "E-Way Bill Pending",

  draft: "Draft",

  final: "Final",

  paid: "Paid",

};


// =====================================================
// COMMON FILTERS
// =====================================================

function buildFilters(query, params) {

  const conditions = ["TRUE"];


  // BRANCH FILTER

  if (params.branch_id) {

    conditions.push(
      "x.branch_id = :branch_id"
    );

  }


  // COMPANY FILTER

  if (params.company_id) {

    conditions.push(

      `EXISTS (

        SELECT 1

        FROM public.branches filter_branch

        WHERE filter_branch.id = x.branch_id

        AND filter_branch.company_id = :company_id

      )`

    );

  }


  // CUSTOMER FILTER

  if (params.client_id) {

    conditions.push(
      "x.client_id = :client_id"
    );

  }


  // DATE VALIDATION

  for (const key of [

    "from_date",

    "to_date",

  ]) {

    const value = query[key];

    if (!value) continue;

    check(

      typeof value === "string" &&

      /^\d{4}-\d{2}-\d{2}$/.test(value) &&

      !value.startsWith("0000") &&

      Number.isFinite(Date.parse(value)) &&

      new Date(value)
        .toISOString()
        .slice(0, 10) === value,

      "Invalid " + key

    );

    params[key] = value;

  }


  check(

    !params.from_date ||

    !params.to_date ||

    params.from_date <= params.to_date,

    "Invalid date range"

  );


  // FROM DATE

  if (params.from_date) {

    conditions.push(

      `x.created_at >= (

        CAST(:from_date AS timestamp)

        AT TIME ZONE 'Asia/Kolkata'

      )`

    );

  }


  // TO DATE

  if (params.to_date) {

    conditions.push(

      `x.created_at < (

        (CAST(:to_date AS date) + 1)::timestamp

        AT TIME ZONE 'Asia/Kolkata'

      )`

    );

  }


  return conditions.join(" AND ");

}


// =====================================================
// DOCUMENT SPECIFIC FIELDS
// =====================================================

const extraFields = {


  // ===================================================
  // SALES ORDER
  // ===================================================

  so: `

    x.total_amount AS order_value,

    x.total_amount AS amount,

    x.subtotal,

    x.gst_amount,

    x.customer_po_number,

    x.billing_address,

    x.shipping_address,

    x.payment_terms,

    x.place_of_supply,

    x.expected_delivery_date,

    x.remarks,


    (

      SELECT COALESCE(

        SUM(si.ordered_quantity),

        0

      )

      FROM public.v3_sales_order_items si

      WHERE si.sales_order_id = x.id

    ) AS total_quantity,


    (

      SELECT COALESCE(

        SUM(si.packed_quantity),

        0

      )

      FROM public.v3_sales_order_items si

      WHERE si.sales_order_id = x.id

    ) AS packed_quantity,


    (

      SELECT COALESCE(

        SUM(si.dispatched_quantity),

        0

      )

      FROM public.v3_sales_order_items si

      WHERE si.sales_order_id = x.id

    ) AS dispatched_quantity,


    (

      SELECT COALESCE(

        SUM(si.pending_packing_quantity),

        0

      )

      FROM public.v3_sales_order_items si

      WHERE si.sales_order_id = x.id

    ) AS pending_packing_quantity,


    (

      SELECT COALESCE(

        SUM(si.pending_dispatch_quantity),

        0

      )

      FROM public.v3_sales_order_items si

      WHERE si.sales_order_id = x.id

    ) AS pending_dispatch_quantity,


    (

      SELECT COUNT(*)

      FROM public.v3_packing_lists pl

      WHERE pl.sales_order_id = x.id

      AND pl.branch_id = x.branch_id

    ) AS packing_list_count,


    (

      SELECT COUNT(*)

      FROM public.v3_delivery_challans dc

      WHERE dc.sales_order_id = x.id

      AND dc.branch_id = x.branch_id

    ) AS delivery_challan_count,


    (

      SELECT COUNT(*)

      FROM public.invoices inv

      WHERE inv.branch_id = x.branch_id

      AND inv.client_id = x.client_id

      AND (

        to_jsonb(inv)->>'sales_order_id'
          = x.id::text

        OR

        (

          to_jsonb(inv)->>'sales_order_id'
            IS NULL

          AND inv.quotation_id = x.quotation_id

        )

      )

    ) AS invoice_count

  `,


  // ===================================================
  // PACKING LIST
  // ===================================================

  pl: `

    x.packing_number,

    x.approval_state,

    x.total_packages,

    x.print_snapshot IS NOT NULL AS printable,

    (

      SELECT COALESCE(

        SUM(pi.quantity),

        0

      )

      FROM public.v3_packing_list_items pi

      WHERE pi.packing_list_id = x.id

    ) AS quantity

  `,


  // ===================================================
  // DELIVERY CHALLAN
  // ===================================================

  dc: `

    x.challan_number AS dc_number,

    x.packing_list_id,

    x.challan_date,

    x.dispatch_date,

    EXISTS (

      SELECT 1

      FROM public.v3_packing_lists pl

      WHERE pl.id = x.packing_list_id

      AND pl.branch_id = x.branch_id

      AND pl.sales_order_id = x.sales_order_id

      AND pl.approval_state = 'approved'

      AND pl.status <> 'cancelled'

      AND pl.print_dc_number = x.challan_number

      AND pl.print_snapshot IS NOT NULL

      AND x.status <> 'cancelled'

    ) AS printable,


    (

      SELECT COALESCE(

        SUM(di.quantity),

        0

      )

      FROM public.v3_delivery_challan_items di

      WHERE di.delivery_challan_id = x.id

    ) AS quantity,


    (

      SELECT

        CASE

          WHEN COUNT(*) = COUNT(si.id)

          THEN SUM(

            ROUND(

              di.quantity * si.unit_price,

              2

            )

            +

            ROUND(

              ROUND(

                di.quantity * si.unit_price,

                2

              )

              * COALESCE(si.gst_percent, 0)

              / 100,

              2

            )

          )

        END

      FROM public.v3_delivery_challan_items di

      LEFT JOIN public.v3_sales_order_items si

        ON si.id = di.sales_order_item_id

        AND si.sales_order_id = x.sales_order_id

        AND si.stock_id = di.stock_id

      WHERE di.delivery_challan_id = x.id

    ) AS amount

  `,


  // ===================================================
  // INVOICE
  // MISSING OPTIONAL COLUMNS HANDLED
  // ===================================================

  invoice: `

    x.invoice_no,

    x.total_amount AS amount,

    to_jsonb(x)->>'delivery_challan_id'
      AS delivery_challan_id,

    to_jsonb(x)->>'eway_bill_no'
      AS eway_bill_no,

    to_jsonb(x)->>'eway_bill_date'
      AS eway_bill_date,

    to_jsonb(x)->>'eway_valid_until'
      AS eway_valid_until,

    to_jsonb(x)->>'transporter_name'
      AS transporter_name,

    to_jsonb(x)->>'transporter_id'
      AS transporter_id,

    to_jsonb(x)->>'vehicle_number'
      AS vehicle_number,

    to_jsonb(x)->>'submitted_by'
      AS submitted_by,

    to_jsonb(x)->>'reviewed_by'
      AS reviewed_by,

    to_jsonb(x)->>'rejection_reason'
      AS rejection_reason,

    (
      to_jsonb(x)->>'v3_data' IS NOT NULL
    ) AS printable,

    ${invoiceWorkflow} AS workflow_state,


    (

      SELECT SUM(

        (entry->>'quantity')::numeric

      )

      FROM jsonb_array_elements(

        CASE

          WHEN jsonb_typeof(

            to_jsonb(x)->'v3_data'->'items'

          ) = 'array'

          THEN to_jsonb(x)->'v3_data'->'items'

          ELSE '[]'::jsonb

        END

      ) entry

      WHERE entry->>'quantity'
        ~ '^[0-9]+([.][0-9]+)?$'

    ) AS quantity

  `,


  // ===================================================
  // SALES RETURN
  // ===================================================

  returns: `

    x.return_number,

    x.total_amount AS amount

  `,

};


// =====================================================
// COMMON DOCUMENT QUERY
// =====================================================

function buildDocumentQuery(tab, where) {

  let joinCondition;


  if (tab === "so") {

    joinCondition = "so.id = x.id";

  } else if (tab === "invoice") {

    joinCondition = `

      (

        to_jsonb(x)->>'sales_order_id'
          = so.id::text

        OR

        (

          to_jsonb(x)->>'sales_order_id'
            IS NULL

          AND x.quotation_id = so.quotation_id

        )

      )

    `;

  } else {

    joinCondition =

      "so.id = x.sales_order_id";

  }


  const joins = `

    FROM ${tables[tab]} x

    LEFT JOIN public.v3_sales_orders so

      ON so.branch_id = x.branch_id

      AND so.client_id = x.client_id

      AND ${joinCondition}


    LEFT JOIN public.clients c

      ON c.id = x.client_id

      AND c.branch_id = x.branch_id


    JOIN public.branches b

      ON b.id = x.branch_id


    JOIN public.companies co

      ON co.id = b.company_id


    LEFT JOIN public.quotations q

      ON q.id = so.quotation_id

      AND q.branch_id = x.branch_id


    WHERE ${where}

  `;


  const statement = `

    SELECT

      x.id,

      x.created_at,

      to_jsonb(x)->>'updated_at'
        AS updated_at,

      x.status,

      x.branch_id,

      x.client_id,

      so.id AS sales_order_id,

      so.so_number,

      so.quotation_id,


      ${tab === "invoice"

        ? "COALESCE(x.quotation_no, q.quotation_no)"

        : "q.quotation_no"

      } AS quotation_no,


      -- CUSTOMER DETAILS

      c.name AS original_customer_name,

      c.client_code,

      c.phone AS customer_phone,

      c.email AS customer_email,

      c.address AS customer_address,

      c.gst_number AS customer_gst,

      to_jsonb(c)->>'po_number'
        AS po_number,

      to_jsonb(c)->>'company_name'
        AS customer_company_name,

      to_jsonb(c)->>'contact_person'
        AS contact_person,


      -- CUSTOMER DISPLAY NAME

      COALESCE(

        NULLIF(

          TRIM(
            to_jsonb(c)->>'company_name'
          ),

          ''

        ),

        NULLIF(TRIM(c.name), ''),

        NULLIF(

          TRIM(
            to_jsonb(c)->>'contact_person'
          ),

          ''

        ),

        'Unknown Customer'

      ) AS customer_name,


      -- BRANCH DETAILS

      b.name AS store_name,

      b.code AS store_code,

      b.company_id,

      COALESCE(

        to_jsonb(b)->>'location',

        to_jsonb(b)->>'address'

      ) AS store_location,


      -- COMPANY DETAILS

      co.company_name,


      ${documentNumbers[tab]} AS number,

      ${documentStatuses[tab]}
        AS display_status,

      ${extraFields[tab]}


    ${joins}

  `;


  return {

    statement,

    joins,

  };

}


// =====================================================
// PREPARE DOCUMENT RESPONSE
// =====================================================

function prepareDocument(req, tab, row, index) {

  const baseUrl = req.baseUrl;

  const isSO = tab === "so";

  const isPL = tab === "pl";

  const isDC = tab === "dc";

  const isInvoice = tab === "invoice";


  const documentId = isDC

    ? row.packing_list_id

    : row.id;


  const documentPath = isInvoice

    ? `${baseUrl}/invoices/${row.id}`

    : `${baseUrl}/${tab}/${documentId}`;


  const canApprovePL =

    isPL &&

    row.approval_state === "pending_approval" &&

    row.status === "packed";


  const canApproveInvoice =

    isInvoice &&

    row.workflow_state === "pending_approval" &&

    row.status === "draft" &&

    row.submitted_by != null &&

    String(row.submitted_by) !==
    String(req.user.id);


  const approvalPath = canApprovePL

    ? `${baseUrl}/packing-lists/${row.id}`

    : canApproveInvoice

      ? documentPath

      : null;


  const available =

    isSO || Boolean(row.printable);


  const canDownload =

    available &&

    (

      !isInvoice ||

      (

        ["final", "paid"].includes(row.status) &&

        row.workflow_state === "completed"

      )

    );


  const actionLabel = canApprovePL

    ? "Approve PL"

    : canApproveInvoice

      ? "Review Invoice"

      : {

          so: "View Details",

          pl: "View PL",

          dc: "View DC",

          invoice: "View Invoice",

          returns: "View Return",

        }[tab];


  const actions = {

    label: actionLabel,

    details_url:

      isSO

        ? `${baseUrl}/admin/stores/${row.branch_id}/sales/orders/${row.id}`

        : null,

    view_url:

      isInvoice

        ? documentPath

        : available

          ? `${documentPath}/json`

          : null,

    pdf_url:

      canDownload

        ? `${documentPath}/pdf`

        : null,

    approve_url:

      approvalPath

        ? `${approvalPath}/approve`

        : null,

    reject_url:

      approvalPath

        ? `${approvalPath}/reject`

        : null,

  };


  const data = {

    s_no: index + 1,

    id: row.id,

    number: row.number,

    sales_order_id: row.sales_order_id,

    so_number: row.so_number,

    quotation_id: row.quotation_id,

    quotation_no: row.quotation_no,

    customer_name: row.customer_name,

    company_name: row.company_name,

    branch_id: row.branch_id,

    store_name: row.store_name,

    created_at: row.created_at,

    updated_at: row.updated_at,

    status: row.status,

    display_status: row.display_status,

    status_label:

      statusLabels[row.display_status] ||

      row.display_status,


    // CUSTOMER DETAILS

    customer: {

      id: row.client_id,

      display_name: row.customer_name,

      name: row.original_customer_name,

      company_name: row.customer_company_name,

      contact_person: row.contact_person,

      client_code: row.client_code,

      phone: row.customer_phone,

      email: row.customer_email,

      address: row.customer_address,

      gst_number: row.customer_gst,

      po_number: row.po_number,

    },


    // COMPANY DETAILS

    company: {

      id: row.company_id,

      name: row.company_name,

    },


    // BRANCH DETAILS

    branch: {

      id: row.branch_id,

      name: row.store_name,

      code: row.store_code,

      location: row.store_location,

    },


    // ACTIONS

    actions,

    action: actionLabel,

    details_url: actions.details_url,

    view_url: actions.view_url,

    pdf_url: actions.pdf_url,

    approve_url: actions.approve_url,

    reject_url: actions.reject_url,

  };


  // =================================================
  // SALES ORDER DETAILS
  // =================================================

  if (isSO) {

    Object.assign(data, {

      order_value: Number(row.order_value),

      amount: Number(row.amount),

      subtotal: Number(row.subtotal),

      gst_amount: Number(row.gst_amount),


      order_details: {

        customer_po_number:
          row.customer_po_number,

        billing_address:
          row.billing_address,

        shipping_address:
          row.shipping_address,

        payment_terms:
          row.payment_terms,

        place_of_supply:
          row.place_of_supply,

        expected_delivery_date:
          row.expected_delivery_date,

        remarks:
          row.remarks,

      },


      quantities: {

        total:
          Number(row.total_quantity),

        packed:
          Number(row.packed_quantity),

        dispatched:
          Number(row.dispatched_quantity),

        pending_packing:
          Number(row.pending_packing_quantity),

        pending_dispatch:
          Number(row.pending_dispatch_quantity),

      },


      documents: {

        packing_lists:
          Number(row.packing_list_count),

        delivery_challans:
          Number(row.delivery_challan_count),

        invoices:
          Number(row.invoice_count),

      },

    });

  }


  // =================================================
  // PACKING LIST DETAILS
  // =================================================

  if (isPL) {

    Object.assign(data, {

      packing_number: row.packing_number,

      approval_state: row.approval_state,

      total_packages: Number(row.total_packages),

      quantity: Number(row.quantity),

      can_approve: canApprovePL,

    });

  }


  // =================================================
  // DELIVERY CHALLAN DETAILS
  // =================================================

  if (isDC) {

    Object.assign(data, {

      dc_number: row.dc_number,

      packing_list_id: row.packing_list_id,

      challan_date: row.challan_date,

      dispatch_date: row.dispatch_date,

      quantity: Number(row.quantity),

      amount:

        row.amount == null

          ? null

          : Number(row.amount),

    });

  }


  // =================================================
  // INVOICE DETAILS
  // =================================================

  if (isInvoice) {

    Object.assign(data, {

      invoice_no: row.invoice_no,

      workflow_state: row.workflow_state,

      delivery_challan_id:
        row.delivery_challan_id,

      amount: Number(row.amount),

      quantity:

        row.quantity == null

          ? null

          : Number(row.quantity),

      eway_bill_no: row.eway_bill_no,

      eway_bill_date: row.eway_bill_date,

      eway_valid_until: row.eway_valid_until,

      transporter_name: row.transporter_name,

      transporter_id: row.transporter_id,

      vehicle_number: row.vehicle_number,

      submitted_by: row.submitted_by,

      reviewed_by: row.reviewed_by,

      rejection_reason: row.rejection_reason,

      can_approve: canApproveInvoice,

      can_download: canDownload,

    });

  }


  if (tab === "returns") {

    data.return_number = row.return_number;

    data.amount = Number(row.amount);

  }


  return data;

}


// =====================================================
// COMMON STORE DETAILS
// =====================================================

async function getStoreDetails(

  branch_id,

  company_id,

  transaction

) {

  if (!branch_id) return null;


  const [store] = await docQuery(

    `
    SELECT

      b.id AS branch_id,

      b.name AS store_name,

      b.code AS store_code,

      COALESCE(

        to_jsonb(b)->>'location',

        to_jsonb(b)->>'address'

      ) AS location,

      b.status,

      b.company_id,

      co.company_name

    FROM public.branches b

    JOIN public.companies co

      ON co.id = b.company_id

    WHERE b.id = :branch_id

    ${company_id
      ? "AND b.company_id = :company_id"
      : ""}

    `,

    {
      branch_id,
      company_id,
    },

    transaction

  );


  check(

    store,

    "Store not found in selected company",

    404

  );


  return store;

}


// =====================================================
// 1. COMPLETE SUPER ADMIN SALES DASHBOARD
// ALL COMPANIES + ALL BRANCHES
// =====================================================

exports.getAdminSalesDashboard = api(

  async (req, res) => {

    const query = req.query || {};


    const branch_id = req.params.branchId

      ? id(req.params.branchId)

      : query.branch_id

        ? id(query.branch_id)

        : null;


    if (req.params.branchId && query.branch_id) {

      check(

        branch_id === id(query.branch_id),

        "Conflicting branch IDs"

      );

    }


    const company_id = query.company_id

      ? id(query.company_id)

      : null;


    const client_id = query.client_id

      ? id(query.client_id)

      : null;


    const page = id(query.page || 1);

    const limit = Math.min(
      id(query.limit || 20),
      100
    );

    const offset = (page - 1) * limit;

    const tab = query.tab || "so";


    check(

      [
        "so",
        "pl",
        "dc",
        "invoice",
        "returns",
      ].includes(tab),

      "Invalid tab"

    );


    for (const key of [

      "search",

      "status",

      "client_name",

    ]) {

      if (query[key] == null) continue;

      check(

        typeof query[key] === "string" &&

        query[key].length <= 255,

        "Invalid " + key

      );

    }


    const search = (
      query.search || ""
    ).trim();

    const status = (
      query.status || ""
    ).trim();

    const client_name = (
      query.client_name || ""
    ).trim();


    const result = await sequelize.transaction(

      {

        isolationLevel: "REPEATABLE READ",

        readOnly: true,

      },

      async (transaction) => {

        const params = {

          branch_id,

          company_id,

          client_id,

          client_name,

          search,

          status,

          limit,

          offset,

        };


        // STORE DETAILS

        const store = await getStoreDetails(

          branch_id,

          company_id,

          transaction

        );


        // COMMON FILTERS

        const commonWhere = buildFilters(

          query,

          params

        );


        // ===========================================
        // CHECK SALES RETURN TABLE
        // ===========================================

        const [returnSource] = await docQuery(

          `

          SELECT COUNT(*) = 8 AS available

          FROM information_schema.columns

          WHERE table_schema = 'public'

          AND table_name = 'v3_sales_returns'

          AND column_name IN (

            'id',

            'branch_id',

            'client_id',

            'sales_order_id',

            'return_number',

            'created_at',

            'status',

            'total_amount'

          )

          `,

          {},

          transaction

        );


        // ===========================================
        // DASHBOARD CARDS
        // ===========================================

        const [summary] = await docQuery(

          `

          SELECT

            -- TOTAL SALES

            (

              SELECT COALESCE(

                SUM(x.total_amount::numeric),

                0

              )

              FROM public.invoices x

              WHERE ${commonWhere}

              AND x.status IN (

                'final',

                'paid'

              )

            ) AS total_sales,


            -- TOTAL SALES ORDERS

            (

              SELECT COUNT(*)

              FROM public.v3_sales_orders x

              WHERE ${commonWhere}

            ) AS total_sales_orders,


            -- TOTAL PACKING LISTS

            (

              SELECT COUNT(*)

              FROM public.v3_packing_lists x

              WHERE ${commonWhere}

            ) AS total_packing_lists,


            -- TOTAL DELIVERY CHALLANS

            (

              SELECT COUNT(*)

              FROM public.v3_delivery_challans x

              WHERE ${commonWhere}

            ) AS total_delivery_challans,


            -- TOTAL INVOICES

            (

              SELECT COUNT(*)

              FROM public.invoices x

              WHERE ${commonWhere}

            ) AS total_invoices,


            -- PENDING PL APPROVALS

            (

              SELECT COUNT(*)

              FROM public.v3_packing_lists x

              WHERE ${commonWhere}

              AND x.approval_state =
                'pending_approval'

              AND x.status = 'packed'

            ) AS pending_packing_approvals,


            -- PENDING INVOICE APPROVALS
            -- SAFE WHEN WORKFLOW COLUMN IS MISSING

            (

              SELECT COUNT(*)

              FROM public.invoices x

              WHERE ${commonWhere}

              AND to_jsonb(x)->>'workflow_state'
                = 'pending_approval'

              AND x.status = 'draft'

            ) AS pending_invoice_approvals,


            -- E-WAY BILL PENDING

            (

              SELECT COUNT(*)

              FROM public.invoices x

              WHERE ${commonWhere}

              AND to_jsonb(x)->>'workflow_state'
                = 'eway_pending'

            ) AS pending_eway_bills,


            -- COMPLETED SALES ORDERS

            (

              SELECT COUNT(*)

              FROM public.v3_sales_orders x

              WHERE ${commonWhere}

              AND x.status IN (

                'completed',

                'invoiced'

              )

            ) AS completed_orders,


            -- PARTIAL SALES ORDERS

            (

              SELECT COUNT(*)

              FROM public.v3_sales_orders x

              WHERE ${commonWhere}

              AND x.status IN (

                'partially_packed',

                'partially_dispatched'

              )

            ) AS partial_orders,


            -- TOTAL CUSTOMERS

            (

              SELECT COUNT(

                DISTINCT x.client_id

              )

              FROM public.v3_sales_orders x

              WHERE ${commonWhere}

            ) AS total_customers,


            -- SALES RETURNS

            ${returnSource.available

              ? `(

                  SELECT COUNT(*)

                  FROM public.v3_sales_returns x

                  WHERE ${commonWhere}

                )`

              : "NULL"

            } AS sales_returns

          `,

          params,

          transaction

        );


        // ===========================================
        // DOCUMENT FILTERS
        // ===========================================

        const filters = [commonWhere];


        if (search) {

          filters.push(

            `

            STRPOS(

              LOWER(

                CONCAT_WS(

                  ' ',

                  so.so_number,

                  c.name,

                  c.client_code,

                  c.phone,

                  c.email,

                  to_jsonb(c)->>'company_name',

                  to_jsonb(c)->>'contact_person',

                  b.name,

                  b.code,

                  co.company_name,

                  ${documentNumbers[tab]}

                )

              ),

              LOWER(:search)

            ) > 0

            `

          );

        }


        if (status) {

          filters.push(

            `(

              ${documentStatuses[tab]} = :status

              OR x.status = :status

            )`

          );

        }


        if (client_name) {

          filters.push(

            `STRPOS(

              LOWER(

                CONCAT_WS(

                  ' ',

                  c.name,

                  to_jsonb(c)->>'company_name',

                  to_jsonb(c)->>'contact_person'

                )

              ),

              LOWER(:client_name)

            ) > 0`

          );

        }


        if (query.sales_order_id) {

          params.sales_order_id = id(

            query.sales_order_id

          );

          filters.push(
            "so.id = :sales_order_id"
          );

        }


        const finalWhere = filters.join(
          " AND "
        );


        // ===========================================
        // FETCH ACTIVE TAB DATA
        // ===========================================

        let total = 0;

        let data = [];


        if (

          tab !== "returns" ||

          returnSource.available

        ) {

          const {

            statement,

            joins,

          } = buildDocumentQuery(

            tab,

            finalWhere

          );


          const [count] = await docQuery(

            `

            SELECT COUNT(*) AS total

            ${joins}

            `,

            params,

            transaction

          );


          total = Number(count.total);


          const rows = await docQuery(

            `

            ${statement}

            ORDER BY x.id DESC

            LIMIT :limit

            OFFSET :offset

            `,

            params,

            transaction

          );


          data = rows.map(

            (row, index) =>

              prepareDocument(

                req,

                tab,

                row,

                offset + index

              )

          );

        }


        // ===========================================
        // TAB URL GENERATOR
        // ===========================================

        function getTabUrl(tabName) {

          const url = new URLSearchParams({

            tab: tabName,

          });


          if (branch_id) {

            url.set(
              "branch_id",
              String(branch_id)
            );

          }


          if (company_id) {

            url.set(
              "company_id",
              String(company_id)
            );

          }


          for (const key of [

            "client_id",

            "client_name",

            "search",

            "from_date",

            "to_date",

            "sales_order_id",

            "limit",

          ]) {

            if (query[key]) {

              url.set(
                key,
                String(query[key])
              );

            }

          }


          return (

            `${req.baseUrl}/admin/sales-dashboard?` +

            url.toString()

          );

        }


        // ===========================================
        // FINAL DASHBOARD RESPONSE
        // ===========================================

        return {

          store,

          tab,

          currency: "INR",


          scope: {

            branch_id,

            company_id,

            client_id,

            all_branches: !branch_id,

            all_companies:
              !company_id && !branch_id,

          },


          // DASHBOARD CARDS

          cards: {

            total_sales:
              Number(summary.total_sales),

            total_sales_orders:
              Number(summary.total_sales_orders),

            pending_approvals:

              Number(
                summary.pending_packing_approvals
              )

              +

              Number(
                summary.pending_invoice_approvals
              ),

            sales_returns:

              summary.sales_returns == null

                ? null

                : Number(summary.sales_returns),

            returns_available:
              returnSource.available,

          },


          // EXTRA SUMMARY

          summary: {

            total_customers:
              Number(summary.total_customers),

            total_packing_lists:
              Number(summary.total_packing_lists),

            total_delivery_challans:
              Number(summary.total_delivery_challans),

            total_invoices:
              Number(summary.total_invoices),

            pending_packing_approvals:
              Number(summary.pending_packing_approvals),

            pending_invoice_approvals:
              Number(summary.pending_invoice_approvals),

            pending_eway_bills:
              Number(summary.pending_eway_bills),

            completed_orders:
              Number(summary.completed_orders),

            partial_orders:
              Number(summary.partial_orders),

          },


          // TAB COUNTS AND URLS

          tabs: {

            sales_orders: {

              count:
                Number(summary.total_sales_orders),

              url: getTabUrl("so"),

            },

            packing_lists: {

              count:
                Number(summary.total_packing_lists),

              url: getTabUrl("pl"),

            },

            delivery_challans: {

              count:
                Number(summary.total_delivery_challans),

              url: getTabUrl("dc"),

            },

            invoices: {

              count:
                Number(summary.total_invoices),

              url: getTabUrl("invoice"),

            },

            returns: {

              count:

                summary.sales_returns == null

                  ? null

                  : Number(summary.sales_returns),

              url: returnSource.available

                ? getTabUrl("returns")

                : null,

            },

          },


          // PAGINATION

          pagination: {

            total,

            page,

            limit,

            totalPages:
              Math.ceil(total / limit),

            hasNextPage:
              page * limit < total,

            hasPreviousPage:
              page > 1,

          },


          // ACTIVE TAB RECORDS

          data,

          sales_orders:

            tab === "so" ? data : [],

          packing_lists:

            tab === "pl" ? data : [],

          delivery_challans:

            tab === "dc" ? data : [],

          invoices:

            tab === "invoice" ? data : [],

          sales_returns:

            tab === "returns" ? data : [],

        };

      }

    );


    return res.status(200).json({

      success: true,

      ...result,

    });

  }

);


// =====================================================
// 2. STORE WISE SALES DASHBOARD
// =====================================================

exports.adminStoreSales =

  exports.getAdminSalesDashboard;


// =====================================================
// 3. SINGLE SALES ORDER COMPLETE OVERVIEW
// =====================================================

exports.adminStoreSalesOrder = api(

  async (req, res) => {

    const branch_id = id(

      req.params.branchId

    );


    const sales_order_id = id(

      req.params.id

    );


    const company_id = req.query.company_id

      ? id(req.query.company_id)

      : null;


    const result = await sequelize.transaction(

      {

        isolationLevel: "REPEATABLE READ",

        readOnly: true,

      },

      async (transaction) => {

        const store = await getStoreDetails(

          branch_id,

          company_id,

          transaction

        );


        const params = {

          branch_id,

          sales_order_id,

        };


        // ===========================================
        // FETCH RELATED DOCUMENTS
        // ===========================================

        async function fetchDocuments(tab) {

          const { statement } =

            buildDocumentQuery(

              tab,

              `

                x.branch_id = :branch_id

                AND so.id = :sales_order_id

              `

            );


          const rows = await docQuery(

            `

            ${statement}

            ORDER BY x.id DESC

            `,

            params,

            transaction

          );


          return rows.map(

            (row, index) =>

              prepareDocument(

                req,

                tab,

                row,

                index

              )

          );

        }


        // SALES ORDER

        const [sales_order] =

          await fetchDocuments("so");


        check(

          sales_order,

          "Sales order not found in selected store",

          404

        );


        // PACKING LISTS

        const packing_lists =

          await fetchDocuments("pl");


        // DELIVERY CHALLANS

        const delivery_challans =

          await fetchDocuments("dc");


        // INVOICES

        const invoices =

          await fetchDocuments("invoice");


        // ===========================================
        // UNIT WISE QUANTITY SUMMARY
        // ===========================================

        const quantities = await docQuery(

          `

          SELECT

            COALESCE(

              NULLIF(TRIM(unit), ''),

              'Units'

            ) AS unit,


            SUM(

              ordered_quantity

            ) AS total_items,


            SUM(

              cancelled_quantity

            ) AS cancelled_items,


            SUM(

              packed_quantity

            ) AS packed_items,


            SUM(

              dispatched_quantity

            ) AS items_sent,


            SUM(

              pending_packing_quantity

            ) AS pending_packing,


            SUM(

              pending_dispatch_quantity

            ) AS pending_items


          FROM public.v3_sales_order_items

          WHERE sales_order_id = :sales_order_id

          GROUP BY 1

          ORDER BY 1

          `,

          params,

          transaction

        );


        // ===========================================
        // FINAL SALES ORDER DETAILS
        // ===========================================

        return {

          store,

          currency: "INR",


          overview: {

            so_number:
              sales_order.so_number,

            customer_name:
              sales_order.customer_name,

            company_name:
              sales_order.company_name,

            packing_numbers:

              packing_lists.map(

                (item) => item.number

              ),

            dc_numbers:

              delivery_challans.map(

                (item) => item.number

              ),

            invoice_numbers:

              invoices.map(

                (item) => item.number

              ),

          },


          counts: {

            packing_lists:
              packing_lists.length,

            delivery_challans:
              delivery_challans.length,

            invoices:
              invoices.length,

          },


          sales_order,

          quantities,

          packing_lists,

          delivery_challans,

          invoices,

        };

      }

    );


    return res.status(200).json({

      success: true,

      ...result,

    });

  }

);

// =====================================================
// SUPER ADMIN - SINGLE SALES ORDER COMPLETE DETAILS
// SALES ORDER + PACKING LIST + DC + INVOICE
// =====================================================

exports.adminStoreSalesOrder = api(

  async (req, res) => {

    // =================================================
    // SUPER ADMIN VALIDATION
    // =================================================

    check(

      req.user?.role === "super_admin",

      "Super Admin access required",

      403

    );


    const sales_order_id = id(
      req.params.id
    );


    const branch_id = req.params.branchId

      ? id(req.params.branchId)

      : null;


    const company_id = req.query.company_id

      ? id(req.query.company_id)

      : null;


    const baseUrl = req.baseUrl;


    const result = await sequelize.transaction(

      {

        isolationLevel: "REPEATABLE READ",

        readOnly: true,

      },

      async (transaction) => {

        // =============================================
        // FETCH SALES ORDER AND VALIDATE BRANCH
        // =============================================

        const [order] = await docQuery(

          `

          SELECT

            so.id,

            so.so_number,

            so.branch_id,

            so.client_id,

            so.quotation_id,

            so.status,

            so.created_at,

            so.updated_at,

            so.subtotal,

            so.gst_amount,

            so.total_amount,

            so.customer_po_number,

            so.billing_address,

            so.shipping_address,

            so.payment_terms,

            so.place_of_supply,

            so.expected_delivery_date,

            so.remarks,


            -- QUOTATION

            q.quotation_no,


            -- CUSTOMER

            COALESCE(

              NULLIF(
                TRIM(
                  to_jsonb(c)->>'company_name'
                ),
                ''
              ),

              NULLIF(TRIM(c.name), ''),

              NULLIF(
                TRIM(
                  to_jsonb(c)->>'contact_person'
                ),
                ''
              ),

              'Unknown Customer'

            ) AS customer_name,


            c.client_code,

            c.phone AS customer_phone,

            c.email AS customer_email,

            c.address AS customer_address,

            c.gst_number AS customer_gst,


            to_jsonb(c)->>'company_name'
              AS customer_company_name,

            to_jsonb(c)->>'contact_person'
              AS contact_person,


            -- STORE

            b.name AS store_name,

            b.code AS store_code,

            b.company_id,

            b.status AS store_status,

            COALESCE(

              to_jsonb(b)->>'location',

              to_jsonb(b)->>'address'

            ) AS store_location,


            -- COMPANY

            co.company_name


          FROM public.v3_sales_orders so


          JOIN public.branches b

            ON b.id = so.branch_id


          JOIN public.companies co

            ON co.id = b.company_id


          LEFT JOIN public.clients c

            ON c.id = so.client_id

            AND c.branch_id = so.branch_id


          LEFT JOIN public.quotations q

            ON q.id = so.quotation_id

            AND q.branch_id = so.branch_id


          WHERE so.id = :sales_order_id


          ${branch_id

            ? "AND so.branch_id = :branch_id"

            : ""

          }


          ${company_id

            ? "AND b.company_id = :company_id"

            : ""

          }

          `,

          {

            sales_order_id,

            branch_id,

            company_id,

          },

          transaction

        );


        check(

          order,

          "Sales order not found",

          404

        );


        const params = {

          sales_order_id: order.id,

          branch_id: order.branch_id,

          client_id: order.client_id,

        };


        // =============================================
        // FETCH RELATED DOCUMENTS
        // =============================================

        async function fetchDocuments(tab) {

          const { statement } = buildDocumentQuery(

            tab,

            `

              x.branch_id = :branch_id

              AND x.client_id = :client_id

              AND so.id = :sales_order_id

            `

          );


          const rows = await docQuery(

            `

            ${statement}

            ORDER BY x.id DESC

            `,

            params,

            transaction

          );


          return rows.map(

            (row, index) =>

              prepareDocument(

                req,

                tab,

                row,

                index

              )

          );

        }


        // =============================================
        // 1. SALES ORDER PRODUCT DETAILS
        // =============================================

        const items = await docQuery(

          `

          SELECT

            si.id,

            si.sales_order_id,

            si.stock_id,

            si.product_name,

            si.item_code,

            si.sku,

            si.category,

            si.sub_category,

            si.brand,

            si.model_no,

            si.serial_no,

            si.batch_no,

            si.hsn,

            si.unit,

            si.item_description,

            si.specification,

            si.ordered_quantity,

            si.packed_quantity,

            si.dispatched_quantity,

            si.cancelled_quantity,

            si.pending_packing_quantity,

            si.pending_dispatch_quantity,

            si.unit_price,

            si.gst_percent,

            si.gst_amount,

            si.subtotal,

            si.total_amount


          FROM public.v3_sales_order_items si

          WHERE si.sales_order_id = :sales_order_id

          ORDER BY si.id ASC

          `,

          params,

          transaction

        );


        // =============================================
        // 2. ALL RELATED PACKING LISTS
        // =============================================

        const packing_lists =

          await fetchDocuments("pl");


        // =============================================
        // 3. ALL RELATED DELIVERY CHALLANS
        // =============================================

        const delivery_challans =

          await fetchDocuments("dc");


        // =============================================
        // 4. ALL RELATED INVOICES
        // =============================================

        const invoices =

          await fetchDocuments("invoice");


        // =============================================
        // 5. COMPLETE QUANTITY SUMMARY
        // =============================================

        const [quantitySummary] = await docQuery(

          `

          SELECT

            COUNT(*) AS total_products,

            COALESCE(

              SUM(ordered_quantity),

              0

            ) AS total_items,


            COALESCE(

              SUM(packed_quantity),

              0

            ) AS packed_items,


            COALESCE(

              SUM(dispatched_quantity),

              0

            ) AS items_sent,


            COALESCE(

              SUM(cancelled_quantity),

              0

            ) AS cancelled_items,


            COALESCE(

              SUM(pending_packing_quantity),

              0

            ) AS pending_packing,


            COALESCE(

              SUM(pending_dispatch_quantity),

              0

            ) AS pending_items


          FROM public.v3_sales_order_items

          WHERE sales_order_id = :sales_order_id

          `,

          params,

          transaction

        );


        // =============================================
        // 6. UNIT WISE QUANTITY SUMMARY
        // =============================================

        const quantities = await docQuery(

          `

          SELECT

            COALESCE(

              NULLIF(TRIM(unit), ''),

              'Units'

            ) AS unit,


            SUM(ordered_quantity)
              AS total_items,


            SUM(packed_quantity)
              AS packed_items,


            SUM(dispatched_quantity)
              AS items_sent,


            SUM(cancelled_quantity)
              AS cancelled_items,


            SUM(pending_packing_quantity)
              AS pending_packing,


            SUM(pending_dispatch_quantity)
              AS pending_items


          FROM public.v3_sales_order_items

          WHERE sales_order_id = :sales_order_id

          GROUP BY 1

          ORDER BY 1

          `,

          params,

          transaction

        );


        // =============================================
        // 7. DOCUMENT COUNTS
        // =============================================

        const approvedPackingLists =

          packing_lists.filter(

            (pl) =>

              pl.approval_state === "approved"

          );


        const pendingPackingLists =

          packing_lists.filter(

            (pl) =>

              pl.approval_state === "pending_approval"

          );


        const rejectedPackingLists =

          packing_lists.filter(

            (pl) =>

              pl.approval_state === "rejected"

          );


        const deliveredChallans =

          delivery_challans.filter(

            (dc) => dc.status === "delivered"

          );


        const completedInvoices =

          invoices.filter(

            (inv) =>

              ["final", "paid"].includes(inv.status)

          );


        // =============================================
        // 8. FINANCIAL SUMMARY
        // =============================================

        const totalInvoicedAmount =

          completedInvoices.reduce(

            (sum, invoice) =>

              sum + Math.round(
                Number(invoice.amount || 0) * 100
              ),

            0

          ) / 100;


        const totalOrderAmount = Number(

          order.total_amount || 0

        );


        const pendingInvoiceAmount = Number(

          (
            totalOrderAmount - totalInvoicedAmount
          ).toFixed(2)

        );


        // =============================================
        // 9. SALES ORDER DOCUMENT
        // =============================================

        const salesOrderDocument = {

          id: order.id,

          document_type: "SALES_ORDER",

          number: order.so_number,

          so_number: order.so_number,

          quotation_id: order.quotation_id,

          quotation_no: order.quotation_no,

          customer_name: order.customer_name,

          client_id: order.client_id,

          branch_id: order.branch_id,

          created_at: order.created_at,

          updated_at: order.updated_at,

          status: order.status,

          status_label:

            statusLabels[order.status] ||

            order.status,

          subtotal: Number(order.subtotal),

          gst_amount: Number(order.gst_amount),

          amount: totalOrderAmount,

          order_value: totalOrderAmount,

          view_url:

            `${baseUrl}/so/${order.id}/json`,

          pdf_url:

            `${baseUrl}/so/${order.id}/pdf`,

        };


        // =============================================
        // 10. COMBINED DOCUMENT LIST
        // SCREEN WISE DOCUMENT CARDS
        // =============================================

        const documents = [

          {

            ...salesOrderDocument,

            title: "Sales Order",

          },


          ...packing_lists.map((pl) => ({

            ...pl,

            title: "Packing List",

            document_type: "PACKING_LIST",

          })),


          ...delivery_challans.map((dc) => ({

            ...dc,

            title: "Delivery Challan",

            document_type: "DELIVERY_CHALLAN",

          })),


          ...invoices.map((invoice) => ({

            ...invoice,

            title: "Invoice",

            document_type: "INVOICE",

          })),

        ];


        // =============================================
        // FINAL RESPONSE
        // =============================================

        return {

          currency: "INR",


          // ===========================================
          // TOP OVERVIEW SECTION
          // ===========================================

          overview: {

            sales_order_id: order.id,

            so_number: order.so_number,

            customer_name: order.customer_name,

            company_name: order.company_name,

            quotation_no: order.quotation_no,


            packing_numbers:

              packing_lists.map(

                (pl) => pl.packing_number

              ),


            dc_numbers:

              delivery_challans.map(

                (dc) => dc.dc_number

              ),


            invoice_numbers:

              invoices.map(

                (invoice) => invoice.invoice_no

              ),

          },


          // ===========================================
          // COMPANY DETAILS
          // ===========================================

          company: {

            id: order.company_id,

            name: order.company_name,

          },


          // ===========================================
          // STORE DETAILS
          // ===========================================

          store: {

            branch_id: order.branch_id,

            store_name: order.store_name,

            store_code: order.store_code,

            location: order.store_location,

            status: order.store_status,

          },


          // ===========================================
          // CUSTOMER DETAILS
          // ===========================================

          customer: {

            id: order.client_id,

            name: order.customer_name,

            company_name:
              order.customer_company_name,

            contact_person:
              order.contact_person,

            client_code:
              order.client_code,

            phone:
              order.customer_phone,

            email:
              order.customer_email,

            address:
              order.customer_address,

            gst_number:
              order.customer_gst,

          },


          // ===========================================
          // ADDITIONAL SALES ORDER DETAILS
          // ===========================================

          order_details: {

            customer_po_number:
              order.customer_po_number,

            billing_address:
              order.billing_address,

            shipping_address:
              order.shipping_address,

            payment_terms:
              order.payment_terms,

            place_of_supply:
              order.place_of_supply,

            expected_delivery_date:
              order.expected_delivery_date,

            remarks:
              order.remarks,

          },


          // ===========================================
          // DOCUMENT COUNTS
          // ===========================================

          counts: {

            total_documents:
              documents.length,

            packing_lists:
              packing_lists.length,

            approved_packing_lists:
              approvedPackingLists.length,

            pending_packing_lists:
              pendingPackingLists.length,

            rejected_packing_lists:
              rejectedPackingLists.length,

            delivery_challans:
              delivery_challans.length,

            delivered_challans:
              deliveredChallans.length,

            invoices:
              invoices.length,

            completed_invoices:
              completedInvoices.length,

          },


          // ===========================================
          // QUANTITY SUMMARY
          // ===========================================

          quantity_summary: {

            total_products:

              Number(quantitySummary.total_products),

            total_items:

              Number(quantitySummary.total_items),

            packed_items:

              Number(quantitySummary.packed_items),

            items_sent:

              Number(quantitySummary.items_sent),

            cancelled_items:

              Number(quantitySummary.cancelled_items),

            pending_packing:

              Number(quantitySummary.pending_packing),

            pending_items:

              Number(quantitySummary.pending_items),

            mixed_units:

              quantities.length > 1,

          },


          // ===========================================
          // UNIT WISE QUANTITIES
          // ===========================================

          quantities: quantities.map((item) => ({

            unit: item.unit,

            total_items:
              Number(item.total_items),

            packed_items:
              Number(item.packed_items),

            items_sent:
              Number(item.items_sent),

            cancelled_items:
              Number(item.cancelled_items),

            pending_packing:
              Number(item.pending_packing),

            pending_items:
              Number(item.pending_items),

          })),


          // ===========================================
          // FINANCIAL SUMMARY
          // ===========================================

          financial_summary: {

            subtotal:

              Number(order.subtotal),

            gst_amount:

              Number(order.gst_amount),

            total_order_amount:

              totalOrderAmount,

            total_invoiced_amount:

              totalInvoicedAmount,

            pending_invoice_amount:

              pendingInvoiceAmount,

          },


          // ===========================================
          // SALES ORDER
          // ===========================================

          sales_order: salesOrderDocument,


          // ===========================================
          // SALES ORDER PRODUCTS
          // ===========================================

          items,


          // ===========================================
          // ALL RELATED DOCUMENTS
          // ===========================================

          packing_lists,

          delivery_challans,

          invoices,


          // ===========================================
          // SINGLE COMBINED LIST FOR SCREEN
          // ===========================================

          documents,

        };

      }

    );


    return res.status(200).json({

      success: true,

      ...result,

    });

  }

);




// =====================================================
// NEW SUPER ADMIN SALES SCREEN
// EXISTING CONTROLLERS REMAIN UNCHANGED
// =====================================================

exports.salesScreen = api(async (req, res) => {

  // ===================================================
  // SUPER ADMIN VALIDATION
  // ===================================================

  check(
    req.user?.role === "super_admin" &&
    req.user.is_active !== false,
    "Super Admin access required",
    403
  );

  const q = req.query;

  const num = (key) =>
    q[key] == null ? null : id(q[key]);


  // ===================================================
  // DATE VALIDATION
  // ===================================================

  const day = (value) => {

    if (value == null) return null;

    check(
      typeof value === "string" &&
      /^[1-9]\d{3}-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
      "Invalid date. Use YYYY-MM-DD"
    );

    return value;

  };


  // ===================================================
  // FILTERS
  // ===================================================

  const p = {

    company: num("company_id"),

    branch: num("branch_id"),

    client: num("client_id"),

    page: num("page") ?? 1,

    limit: num("limit") ?? 20,

    tab: q.tab ?? "sales",

    start: day(q.from),

    end: day(q.to),

    search: q.search ?? "",

    status: q.status ?? "",

  };


  check(
    p.limit <= 100,
    "Maximum limit is 100"
  );

  check(
    ["sales", "pending"].includes(p.tab),
    "Invalid tab"
  );

  check(
    !p.start || !p.end || p.start <= p.end,
    "Invalid date range"
  );

  check(
    typeof p.search === "string" &&
    p.search.length <= 120 &&
    !p.search.includes("\0"),
    "Invalid search"
  );

  check(
    typeof p.status === "string" &&
    /^[a-z_]{0,40}$/.test(p.status),
    "Invalid status"
  );


  p.offset = (p.page - 1) * p.limit;

  p.search = p.search.trim();


  // ===================================================
  // CHECK MAIN DASHBOARD OR EXPANDED CUSTOMER ROW
  // ===================================================

  const expanded =

    req.path.endsWith("/orders") ||

    req.path.endsWith("/orders/");


  if (expanded) {

    check(
      p.branch && p.client,
      "branch_id and client_id required"
    );

  }


  // ===================================================
  // INDIA DATE FILTER
  // ===================================================

  const period = (alias) => `

    (

      :start IS NULL

      OR ${alias}.created_at >= (

        CAST(:start AS date)::timestamp

        AT TIME ZONE 'Asia/Kolkata'

      )

    )

    AND

    (

      :end IS NULL

      OR ${alias}.created_at < (

        (CAST(:end AS date) + 1)::timestamp

        AT TIME ZONE 'Asia/Kolkata'

      )

    )

  `;


  // ===================================================
  // COMPANY + STORE + CUSTOMER
  // ===================================================

  const scope = `

    WITH customers AS (

      SELECT

        b.company_id,

        co.company_name,

        b.id AS branch_id,

        b.name AS store_name,

        b.code AS store_code,

        c.id AS client_id,

        c.client_code,

        c.gst_number,

        COALESCE(

          NULLIF(
            TRIM(to_jsonb(c)->>'company_name'),
            ''
          ),

          c.name

        ) AS customer_name

      FROM public.branches b

      INNER JOIN public.companies co

        ON co.id = b.company_id

      INNER JOIN public.clients c

        ON c.branch_id = b.id

        AND c.client_type = 'CUSTOMER'

      WHERE

        (

          :company IS NULL

          OR b.company_id = :company

        )

        AND

        (

          :branch IS NULL

          OR b.id = :branch

        )

        AND

        (

          :client IS NULL

          OR c.id = :client

        )

        AND STRPOS(

          LOWER(

            CONCAT_WS(

              ' ',

              b.name,

              b.code,

              c.name,

              c.client_code,

              c.gst_number,

              to_jsonb(c)->>'company_name'

            )

          ),

          LOWER(:search)

        ) > 0

    )

  `;


  // ===================================================
  // DATABASE TRANSACTION
  // ===================================================

  const result = await sequelize.transaction(

    {

      readOnly: true,

      isolationLevel: "REPEATABLE READ",

    },

    async (tx) => {

      const one = async (sql) =>

        (await docQuery(sql, p, tx))[0];


      const output = {};


      // ===============================================
      // MAIN DASHBOARD CARDS
      // ===============================================

      if (!expanded) {

        // CHECK SALES RETURN TABLE

        const { available } = await one(`

          SELECT

            COUNT(*) = 3 AS available

          FROM information_schema.columns

          WHERE table_schema = 'public'

          AND table_name = 'v3_sales_returns'

          AND column_name IN (

            'branch_id',

            'client_id',

            'created_at'

          )

        `);


        output.returns_available = available;


        // COMMON COUNT QUERY

        const count = (

          table,

          condition = "true"

        ) => `

          (

            SELECT COUNT(*)::int

            FROM customers

            INNER JOIN public.${table} x

              USING(branch_id, client_id)

            WHERE ${period("x")}

            AND ${condition}

          )

        `;


        // =============================================
        // FOUR DASHBOARD CARDS
        // =============================================

        output.cards = await one(

          scope + `

          SELECT

            (

              SELECT COUNT(*)::int

              FROM customers

            ) AS total_customers,


            ${count(

              "quotations",

              "x.status = 'pending'"

            )} AS pending_quotations,


            ${count(

              "v3_sales_orders",

              `x.status::text NOT IN (

                'completed',

                'invoiced',

                'cancelled'

              )`

            )} AS active_sales_orders,


            ${

              available

                ? count("v3_sales_returns")

                : "NULL"

            } AS sales_returns

          `

        );

      }


      // ===============================================
      // MAIN TABLE OR CUSTOMER EXPANDED TABLE
      // ===============================================

      const rows = expanded

        ? `

          SELECT

            *,

            created_at AS latest

          FROM selected

        `

        : `

          SELECT

            company_id,

            company_name,

            branch_id,

            store_name,

            store_code,

            client_id,

            client_code,

            customer_name,

            gst_number,


            COUNT(*)::int AS total_so,


            COALESCE(

              SUM(order_value)

              FILTER (

                WHERE status <> 'cancelled'

              ),

              0

            )::text AS total_order_value,


            SUM(total_invoice)::int
              AS total_invoice,


            SUM(invoiced_value)::text
              AS total_invoiced_value,


            SUM(pending_value)::text
              AS pending_value,


            BOOL_OR(action_required)
              AS action_required,


            SUM(pending_packing_lists)::int
              AS pending_packing_lists,


            SUM(pending_invoices)::int
              AS pending_invoices,


            MAX(created_at) AS latest


          FROM selected

          GROUP BY

            company_id,

            company_name,

            branch_id,

            store_name,

            store_code,

            client_id,

            client_code,

            customer_name,

            gst_number

        `;


      // ===============================================
      // SORTING
      // ===============================================

      const sort = expanded

        ? "latest DESC, sales_order_id DESC"

        : "latest DESC, branch_id, client_id";


      // ===============================================
      // SALES ORDER CALCULATIONS
      // ===============================================

      const data = await one(

        scope + `

        , amounts AS (

          SELECT

            c.*,

            o.id AS sales_order_id,

            o.so_number,

            o.created_at,

            o.status::text AS status,

            ROUND(

              o.total_amount::numeric,

              2

            ) AS order_value,

            i.*,


            -- PENDING PACKING LIST APPROVALS

            (

              SELECT COUNT(*)::int

              FROM public.v3_packing_lists l

              WHERE l.sales_order_id = o.id

              AND l.branch_id = o.branch_id

              AND l.client_id = o.client_id

              AND l.approval_state =
                'pending_approval'

              AND l.status = 'packed'

            ) AS pending_packing_lists


          FROM customers c

          INNER JOIN public.v3_sales_orders o

            USING(branch_id, client_id)


          CROSS JOIN LATERAL (

            SELECT

              -- TOTAL APPROVED INVOICES

              COUNT(*) FILTER (

                WHERE x.status::text IN (

                  'final',

                  'paid'

                )

              )::int AS total_invoice,


              -- TOTAL INVOICED VALUE

              COALESCE(

                SUM(

                  ROUND(

                    x.total_amount::numeric,

                    2

                  )

                ) FILTER (

                  WHERE x.status::text IN (

                    'final',

                    'paid'

                  )

                ),

                0

              ) AS invoiced_value,


              -- PENDING INVOICE APPROVALS

              COUNT(*) FILTER (

                WHERE x.status::text = 'draft'

                AND to_jsonb(x)->>'workflow_state'
                  = 'pending_approval'

              )::int AS pending_invoices


            FROM public.invoices x

            WHERE x.branch_id = o.branch_id

            AND x.client_id = o.client_id

            AND (

              x.sales_order_id = o.id

              OR

              (

                x.sales_order_id IS NULL

                AND x.quotation_id =
                  o.quotation_id

              )

            )

          ) i


          WHERE ${period("o")}

          AND (

            :status = ''

            OR o.status::text = :status

          )

        ),


        -- ============================================
        -- ACTION REQUIRED AND PENDING VALUE
        -- ============================================

        flags AS (

          SELECT

            *,

            (

              pending_invoices +

              pending_packing_lists > 0

            ) AS action_required,


            CASE

              WHEN status = 'cancelled'

              THEN 0

              ELSE GREATEST(

                order_value - invoiced_value,

                0

              )

            END AS pending_value

          FROM amounts

        ),


        -- ============================================
        -- SALES TAB AND PENDING TAB
        -- ============================================

        selected AS (

          SELECT *

          FROM flags

          WHERE

            :tab = 'sales'

            OR action_required

            OR pending_value > 0

            OR status = 'pending'

        ),


        results AS (

          ${rows}

        ),


        -- ============================================
        -- PAGINATION
        -- ============================================

        page_rows AS (

          SELECT *

          FROM results

          ORDER BY ${sort}

          LIMIT :limit

          OFFSET :offset

        )


        SELECT

          (

            SELECT COUNT(*)::int

            FROM results

          ) AS total,


          COALESCE(

            JSON_AGG(

              page_rows

              ORDER BY ${sort}

            ),

            '[]'

          ) AS records


        FROM page_rows

        `

      );


      // ===============================================
      // FRONTEND ACTION URLS
      // ===============================================

      const base =

        req.baseUrl + "/admin/overview/orders";


      output.records = data.records.map(

        (row, index) => {

          row.s_no = p.offset + index + 1;


          row.action_label =

            row.action_required

              ? "Action Required"

              : null;


          const filters = new URLSearchParams({

            company_id: row.company_id,

            branch_id: row.branch_id,

            client_id: row.client_id,

          });


          // ===========================================
          // CUSTOMER EXPANDED ROW
          // ===========================================

          if (expanded) {

            const path =

              req.baseUrl +

              "/so/" +

              row.sales_order_id;


            row.details_url =

              base +

              "/" +

              row.sales_order_id +

              "?" +

              filters.toString();


            row.view_url =

              path + "/json";


            row.preview_url =

              path + "/html";


            row.pdf_url =

              path + "/pdf";


            row.status_label =

              statusLabels[row.status] ||

              row.status;

          } else {


            // =========================================
            // MAIN CUSTOMER ROW
            // =========================================

            for (const key of [

              "tab",

              "from",

              "to",

              "status",

              "search",

            ]) {

              if (q[key]) {

                filters.set(

                  key,

                  q[key]

                );

              }

            }


            row.orders_url =

              base +

              "?" +

              filters.toString();

          }


          return row;

        }

      );


      // ===============================================
      // PAGINATION RESPONSE
      // ===============================================

      output.pagination = {

        page: p.page,

        limit: p.limit,

        total: data.total,

        total_pages: Math.ceil(

          data.total / p.limit

        ),

      };


      return output;

    }

  );


  // ===================================================
  // FINAL RESPONSE
  // ===================================================

  return res.status(200).json({

    success: true,

    currency: "INR",

    tab: p.tab,

    ...result,

  });

});


// =====================================================
// NEW SUPER ADMIN SALES ORDER DETAILS SCREEN
// REUSE EXISTING ORDER DETAILS CONTROLLER
// =====================================================

exports.salesScreenDetails = api(

  async (req, res) => {

    check(

      req.user?.role === "super_admin" &&

      req.user.is_active !== false,

      "Super Admin access required",

      403

    );


    const q = req.query;


    const params = {

      id: id(req.params.id),

    };


    // STORE VALIDATION

    if (q.branch_id != null) {

      params.branchId = id(q.branch_id);

    }


    // COMPANY VALIDATION

    if (q.company_id != null) {

      id(q.company_id);

    }


    // CUSTOMER VALIDATION

    const client =

      q.client_id == null

        ? null

        : id(q.client_id);


    // REUSE EXISTING CONTROLLER

    const request = Object.create(req);

    request.params = params;


    const response = {

      set: (...args) => res.set(...args),


      status(code) {

        res.status(code);

        return this;

      },


      json(data) {

        if (!data.success) {

          return res.json(data);

        }


        // CUSTOMER OWNERSHIP CHECK

        if (

          client &&

          Number(data.customer.id) !== client

        ) {

          return res.status(404).json({

            success: false,

            message: "Sales order not found",

          });

        }


        // =============================================
        // FRONTEND SECTION VISIBILITY
        // =============================================

        data.sections = {

          sales_order: true,

          packing_lists:

            data.packing_lists.length > 0,

          delivery_challans:

            data.delivery_challans.length > 0,

          invoices:

            data.invoices.length > 0,

        };


        // =============================================
        // SUPER ADMIN ACTION REQUIRED
        // =============================================

        data.action_required = [

          ...data.packing_lists,

          ...data.invoices,

        ].some(

          (document) => document.can_approve

        );


        // =============================================
        // PENDING INVOICE AMOUNT
        // =============================================

        const finance = data.financial_summary;


        finance.pending_invoice_amount =

          data.sales_order.status === "cancelled"

            ? 0

            : Math.max(

                0,

                finance.pending_invoice_amount

              );


        return res.json(data);

      },

    };


    return exports.adminStoreSalesOrder(

      request,

      response

    );

  }

);
