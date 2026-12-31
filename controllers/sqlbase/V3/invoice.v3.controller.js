const { Op, QueryTypes } = require("sequelize");

const generateGSTInvoicePDF = require("../../../utils/generateGSTInvoicePDF");

const {
  sequelize,
  Invoice,
  InvoiceItem,
  Stock,
  StockMovement,
  ClientLedger,
} = require("../../../model/SQL_Model");


// =====================================================
// VALIDATION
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
    ["string", "number"].includes(typeof value) &&
    /^[1-9]\d*$/.test(String(value)) &&
    Number(value) <= 2147483647,
    "Invalid ID"
  );

  return Number(value);

}


// =====================================================
// SQL HELPER
// =====================================================

function sql(query, replacements = {}, transaction) {

  return sequelize.query(query, {

    replacements,

    type: QueryTypes.SELECT,

    transaction,

  });

}


// =====================================================
// COMMON API HANDLER
// =====================================================

const api = (fn, adminOnly = false) =>

  async (req, res) => {

    try {

      const user = req.user;

      check(user, "Please login again", 401);

      check(
        user.is_active !== false,
        "Inactive account",
        403
      );

      const isAdmin =
        user.role === "super_admin";

      if (adminOnly) {

        check(
          isAdmin,
          "Super Admin access required",
          403
        );

      } else {

        check(

          isAdmin ||

          (
            user.role === "employee" &&
            user.permissions?.sales === true &&
            user.branch_id
          ),

          "Sales access denied",

          403

        );

      }

      res.set("Cache-Control", "private, no-store");

      await fn(req, res, isAdmin);

    } catch (error) {

      if (res.headersSent) return;

      console.error(
        "INVOICE ERROR:",
        error.name,
        error.original?.code,
        error.message
      );

      const duplicate =
        error.name === "SequelizeUniqueConstraintError";

      return res.status(

        error.status || (duplicate ? 409 : 500)

      ).json({

        success: false,

        message: error.status
          ? error.message
          : duplicate
          ? "Invoice already exists"
          : "Invoice operation failed",

      });

    }

  };


// =====================================================
// BRANCH ACCESS
// =====================================================

function invoiceScope(req) {

  if (req.user.role === "super_admin") {

    return req.query.branch_id
      ? { branch_id: id(req.query.branch_id) }
      : {};

  }

  return {
    branch_id: id(req.user.branch_id),
  };

}


// =====================================================
// INVOICE LOOKUP BY ID OR INVOICE NUMBER
// =====================================================

function invoiceLookup(req) {

  const invoiceNo = req.params.invoiceNo;


  // ==========================================
  // EXISTING ID BASED API SUPPORT
  // ==========================================

  if (invoiceNo === undefined) {

    return {

      ...invoiceScope(req),

      id: id(req.params.id),

    };

  }


  // ==========================================
  // INVOICE NUMBER VALIDATION
  // ==========================================

  check(

    typeof invoiceNo === "string" &&

    invoiceNo.trim().length > 0 &&

    invoiceNo.length <= 255 &&

    !/[\x00-\x1f\x7f]/.test(invoiceNo),

    "Invalid invoice number",

    400

  );


  // ==========================================
  // EXACT INVOICE NUMBER SEARCH
  // ==========================================

  return {

    ...invoiceScope(req),

    invoice_no: invoiceNo.trim(),

  };

}

// =====================================================
// INVOICE FORMATTER
// =====================================================

function formatInvoice(record) {

  const row = record.toJSON
    ? record.toJSON()
    : record;

  const snapshot = row.v3_data || {};

  const items = Array.isArray(snapshot.items)

    ? snapshot.items.map((item, index) => ({

        sr_no: index + 1,

        stock_id: item.stock_id,

        brand: item.brand || null,

        hsn: item.hsn || null,

        item_code:
          item.item_code || item.sku || null,

        product_name: item.product_name,

        item_description:
          item.item_description ||
          item.product_name,

        quantity: Number(item.quantity),

        unit: item.unit || null,

        unit_price: Number(item.unit_price),

        discount_percent: Number(
          item.discount_percent ?? 0
        ),

        discount_amount: Number(
          item.discount_amount ?? 0
        ),

        subtotal: Number(item.subtotal),

        gst_percent: Number(
          item.gst_percent ?? 0
        ),

        gst_amount: Number(
          item.gst_amount ?? 0
        ),

        amount: Number(

          item.amount ??

          (
            Number(item.subtotal) +
            Number(item.gst_amount ?? 0)
          )

        ),

    }))

    : [];


  const workflow_state =

    row.workflow_state ||

    (
      ["final", "paid"].includes(row.status)
        ? "completed"
        : "legacy_draft"
    );


  const labels = {

    eway_pending: "E-Way Bill Pending",

    pending_approval: "Pending Approval",

    completed: "Completed",

    rejected: "Rejected",

    legacy_draft: "Legacy Draft",

  };


  const canDownload =

    ["final", "paid"].includes(row.status) &&

    workflow_state === "completed" &&

    items.length > 0;


  return {

    id: row.id,

    invoice_no: row.invoice_no,

    quotation_id:
      row.quotation_id ??
      snapshot.quotation_id ??
      null,

    quotation_no: row.quotation_no,

    sales_order_id: row.sales_order_id,

    so_number: snapshot.so_number || null,

    packing_list_id:
      snapshot.packing_list_id || null,

    packing_number:
      snapshot.packing_number || null,

    delivery_challan_id:
      row.delivery_challan_id,

    challan_number:
      snapshot.challan_number || null,

    branch_id: row.branch_id,

    client_id: row.client_id,

    customer_name:
      snapshot.client?.name || null,

    company_name:
      snapshot.branch?.company_name || null,

    store_name:
      snapshot.branch?.name || null,

    status: row.status,

    workflow_state,

    status_label:

      row.status === "paid"

        ? "Paid"

        : labels[workflow_state] || workflow_state,

    items,

    total_products: items.length,

    subtotal: Number(

      snapshot.subtotal ??

      (
        Number(row.total_amount) -
        Number(row.gst_amount)
      )

    ),

    discount_percent:
      Number(row.discount_percent ?? 0),

    discount_amount:
      Number(row.discount_amount ?? 0),

    gst_amount:
      Number(row.gst_amount),

    total_amount:
      Number(row.total_amount),

    eway_bill_no: row.eway_bill_no,

    eway_bill_date: row.eway_bill_date,

    eway_valid_until: row.eway_valid_until,

    transporter_name: row.transporter_name,

    transporter_id: row.transporter_id,

    vehicle_number: row.vehicle_number,

    submitted_by: row.submitted_by,

    submitted_at: row.submitted_at,

    reviewed_by: row.reviewed_by,

    reviewed_at: row.reviewed_at,

    rejection_reason: row.rejection_reason,

    created_at:
      row.created_at || row.createdAt,

    updated_at:
      row.updated_at || row.updatedAt,

    can_submit:

      row.status === "draft" &&

      !!row.delivery_challan_id &&

      [
        "eway_pending",
        "rejected",
      ].includes(workflow_state),

    can_download: canDownload,


    view_url: "/sql/v3/sales/invoices/by-number/" +
      encodeURIComponent(row.invoice_no),

    pdf_url: canDownload

      ? `/sql/v3/sales/invoices/by-number/${encodeURIComponent(row.invoice_no)}/pdf`

      : null,

    preview_url: canDownload

      ? `/sql/v3/sales/invoices/by-number/${encodeURIComponent(row.invoice_no)}/preview`

      : null,

    dc_pdf_url: snapshot.packing_list_id

      ? `/sql/v3/sales/dc/${snapshot.packing_list_id}/pdf`

      : null,

  };

}


// =====================================================
// GET ALL INVOICES
// =====================================================

exports.listInvoices = api(

  async (req, res, isAdmin) => {

    const page = id(req.query.page || 1);

    const limit = Math.min(
      id(req.query.limit || 20),
      100
    );

    const offset = (page - 1) * limit;

    const where = ["TRUE"];

    const params = {
      limit,
      offset,
    };


    if (!isAdmin) {

      where.push("i.branch_id = :branch_id");

      params.branch_id = id(req.user.branch_id);

    } else if (req.query.branch_id) {

      where.push("i.branch_id = :branch_id");

      params.branch_id = id(req.query.branch_id);

    }


    if (req.query.company_id) {

      where.push("b.company_id = :company_id");

      params.company_id = id(req.query.company_id);

    }


    if (req.query.client_id) {

      where.push("i.client_id = :client_id");

      params.client_id = id(req.query.client_id);

    }


    if (req.query.sales_order_id) {

      where.push(
        "i.sales_order_id = :sales_order_id"
      );

      params.sales_order_id =
        id(req.query.sales_order_id);

    }


    const search =
      String(req.query.search || "").trim();


    if (search) {

      check(search.length <= 150, "Search too long");

      where.push(`

        strpos(

          lower(

            concat_ws(
              ' ',
              i.invoice_no,
              i.quotation_no,
              so.so_number,
              c.name,
              pl.packing_number,
              dc.challan_number
            )

          ),

          lower(:search)

        ) > 0

      `);

      params.search = search;

    }


    const status = req.query.status;


    if (status && status !== "all") {

      if (["draft", "final", "paid"].includes(status)) {

        where.push("i.status::text = :status");

      } else {

        check(

          [
            "eway_pending",
            "pending_approval",
            "completed",
            "rejected",
            "legacy_draft",
          ].includes(status),

          "Invalid invoice status"

        );

        where.push(`

          COALESCE(

            i.workflow_state,

            CASE

              WHEN i.status::text IN ('final','paid')

              THEN 'completed'

              ELSE 'legacy_draft'

            END

          ) = :status

        `);

      }

      params.status = status;

    }


    for (const field of ["from_date", "to_date"]) {

      if (!req.query[field]) continue;

      const value = req.query[field];

      check(

        typeof value === "string" &&

        /^\d{4}-\d{2}-\d{2}$/.test(value) &&

        Number.isFinite(Date.parse(value)) &&

        new Date(value)
          .toISOString()
          .slice(0, 10) === value,

        "Invalid date"

      );

      params[field] = value;

    }


    if (params.from_date) {

      where.push(`

        i.created_at >=

        (
          CAST(:from_date AS date)::timestamp
          AT TIME ZONE 'Asia/Kolkata'
        )

      `);

    }


    if (params.to_date) {

      where.push(`

        i.created_at <

        (
          (CAST(:to_date AS date) + 1)::timestamp
          AT TIME ZONE 'Asia/Kolkata'
        )

      `);

    }


    if (params.from_date && params.to_date) {

      check(
        params.from_date <= params.to_date,
        "Invalid date range"
      );

    }


    const source = `

      FROM public.invoices i

      JOIN public.branches b
        ON b.id = i.branch_id

      JOIN public.clients c
        ON c.id = i.client_id
        AND c.branch_id = i.branch_id

      LEFT JOIN public.v3_sales_orders so
        ON so.id = i.sales_order_id
        AND so.branch_id = i.branch_id
        AND so.client_id = i.client_id

      LEFT JOIN public.v3_delivery_challans dc
        ON dc.id = i.delivery_challan_id
        AND dc.sales_order_id = so.id
        AND dc.branch_id = i.branch_id

      LEFT JOIN public.v3_packing_lists pl
        ON pl.id = dc.packing_list_id
        AND pl.sales_order_id = so.id
        AND pl.branch_id = i.branch_id

      WHERE ${where.join(" AND ")}

    `;


    const [count] = await sql(

      `SELECT COUNT(*) AS total ${source}`,

      params

    );


    const rows = await sql(

      `

        SELECT

          i.*,

          so.so_number,

          c.name AS customer_name,

          pl.packing_number,

          dc.challan_number,

          dc.dispatch_date

        ${source}

        ORDER BY i.id DESC

        LIMIT :limit

        OFFSET :offset

      `,

      params

    );


    const data = rows.map((row) => {

      const formatted = formatInvoice(row);

      delete formatted.items;

      return {

        ...formatted,

        so_number:
          row.so_number || formatted.so_number,

        customer_name: row.customer_name,

        packing_number:
          row.packing_number ||
          formatted.packing_number,

        challan_number:
          row.challan_number ||
          formatted.challan_number,

        dispatch_date: row.dispatch_date,

        can_review:

          isAdmin &&

          row.workflow_state === "pending_approval" &&

          String(row.submitted_by) !==
          String(req.user.id),

      };

    });


    const total = Number(count.total);


    return res.status(200).json({

      success: true,

      message: "Invoices fetched successfully",

      pagination: {

        page,

        limit,

        total,

        totalPages: Math.ceil(total / limit),

      },

      data,

    });

  }

);

// =====================================================
// GET SINGLE INVOICE
// =====================================================

// =====================================================
// GET SINGLE INVOICE
// BY INVOICE ID OR INVOICE NUMBER
// =====================================================

exports.getInvoice = api(

  async (req, res, isAdmin) => {

    const invoice = await Invoice.findOne({

      where: invoiceLookup(req),

    });


    check(

      invoice,

      "Invoice not found",

      404

    );


    const data = formatInvoice(invoice);
    const [dc] = invoice.delivery_challan_id ? await sql(
      "SELECT d.challan_number, d.status, d.dispatch_date, " +
      "d.packing_list_id, p.packing_number, s.so_number " +
      "FROM public.v3_delivery_challans d " +
      "JOIN public.v3_packing_lists p ON p.id=d.packing_list_id " +
      "AND p.branch_id=d.branch_id AND p.client_id=d.client_id " +
      "AND p.sales_order_id=d.sales_order_id " +
      "JOIN public.v3_sales_orders s ON s.id=d.sales_order_id " +
      "AND s.branch_id=d.branch_id AND s.client_id=d.client_id " +
      "WHERE d.id=:dc AND d.branch_id=:branch " +
      "AND d.client_id=:client AND d.sales_order_id=:so",
      {
        dc: invoice.delivery_challan_id,
        branch: invoice.branch_id,
        client: invoice.client_id,
        so: invoice.sales_order_id
      }
    ) : [];

    if (dc) {
      data.so_number = dc.so_number;
      data.packing_list_id = dc.packing_list_id;
      data.packing_number = dc.packing_number;
      data.challan_number = dc.challan_number;
      data.dc_pdf_url = "/sql/v3/sales/dc/" + dc.packing_list_id + "/pdf";
    }

    data.delivery_status = dc?.status ?? null;
    data.dispatch_date = dc?.dispatch_date ?? null;
    const dispatched = ["dispatched", "delivered"].includes(dc?.status);
    const grouped = new Map();
    for (const item of data.items) {
      const unit = item.unit || "Units";
      grouped.set(unit, (grouped.get(unit) || 0) + item.quantity);
    }
    data.dispatched_quantity = !dc || dc.status === "cancelled" ? null :
      !dispatched ? "0" : Array.from(grouped, ([unit, qty]) =>
        Number(qty.toFixed(6)) + " " + unit
      ).join(" / ") || null;

    return res.status(200).json({

      success: true,

      message: "Invoice fetched successfully",

      data: {

        ...data,

        can_review:

          isAdmin &&

          invoice.workflow_state ===
            "pending_approval" &&

          String(invoice.submitted_by) !==
          String(req.user.id),

      },

    });

  }

);
// =====================================================
// EMPLOYEE E-WAY BILL SUBMISSION
// =====================================================

exports.submitEwayBill = api(

  async (req, res, isAdmin) => {

    check(

      !isAdmin && req.user.role === "employee",

      "Employee access required",

      403

    );


    const body = req.body || {};


    function requiredText(key, maxLength) {

      const value = body[key];

      check(

        typeof value === "string" &&

        value.trim().length > 0 &&

        value.trim().length <= maxLength &&

        !/[\x00-\x1f]/.test(value),

        `Invalid ${key}`

      );

      return value.trim();

    }


    const eway_bill_no =
      requiredText("eway_bill_no", 12);


    check(

      /^\d{12}$/.test(eway_bill_no),

      "E-Way Bill number must be 12 digits"

    );


    const transporter_name =
      requiredText("transporter_name", 150);

    const transporter_id =
      requiredText("transporter_id", 40);

    const vehicle_number =
      requiredText("vehicle_number", 30)
        .toUpperCase();


    function parseDate(value) {

      check(

        typeof value === "string" &&

        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/
          .test(value) &&

        Number.isFinite(Date.parse(value)),

        "Valid date with timezone required"

      );

      const day = value.slice(0, 10);

      check(

        Number.isFinite(Date.parse(day)) &&

        new Date(day)
          .toISOString()
          .slice(0, 10) === day,

        "Invalid calendar date"

      );

      return new Date(value);

    }


    const generated =
      parseDate(body.eway_bill_date);

    const validUntil =
      parseDate(body.eway_valid_until);


    check(

      generated <= new Date(),

      "Generation date cannot be in future"

    );


    check(

      validUntil > generated &&

      validUntil > new Date(),

      "Invalid or expired E-Way Bill"

    );


    const result = await sequelize.transaction(

      async (transaction) => {

        const invoice = await Invoice.findOne({

          where: {

            id: id(req.params.id),

            branch_id: id(req.user.branch_id),

          },

          transaction,

          lock: transaction.LOCK.UPDATE,

        });


        check(invoice, "Invoice not found", 404);


        check(

          invoice.status === "draft" &&

          invoice.delivery_challan_id &&

          [
            "eway_pending",
            "rejected",
          ].includes(invoice.workflow_state),

          "Invoice cannot be submitted",

          409

        );


        const [source] = await sql(

          `

            SELECT dc.id

            FROM public.v3_delivery_challans dc

            JOIN public.v3_packing_lists pl
              ON pl.id = dc.packing_list_id
              AND pl.sales_order_id = dc.sales_order_id
              AND pl.branch_id = dc.branch_id

            JOIN public.v3_sales_orders so
              ON so.id = dc.sales_order_id
              AND so.branch_id = dc.branch_id
              AND so.client_id = dc.client_id

            WHERE dc.id = :dc

            AND dc.branch_id = :branch

            AND dc.client_id = :client

            AND dc.sales_order_id = :so

            AND dc.status <> 'cancelled'

            AND pl.approval_state = 'approved'

            AND pl.status <> 'cancelled'

            AND so.status NOT IN ('cancelled','on_hold')

            FOR UPDATE OF so, dc, pl

          `,

          {

            dc: invoice.delivery_challan_id,

            branch: invoice.branch_id,

            client: invoice.client_id,

            so: invoice.sales_order_id,

          },

          transaction

        );


        check(

          source,

          "SO, PL or DC is inactive",

          409

        );


        await invoice.update(

          {

            eway_bill_no,

            eway_bill_date: generated,

            eway_valid_until: validUntil,

            transporter_name,

            transporter_id,

            vehicle_number,

            workflow_state: "pending_approval",

            submitted_by: id(req.user.id),

            submitted_at: new Date(),

            reviewed_by: null,

            reviewed_at: null,

            rejection_reason: null,

          },

          { transaction }

        );


        return invoice;

      }

    );


    return res.status(200).json({

      success: true,

      message:
        "Invoice submitted for Super Admin approval",

      data: formatInvoice(result),

    });

  }

);

// =====================================================
// REJECT INVOICE
// =====================================================

exports.rejectInvoice = api(

  async (req, res) => {

    const reason = req.body?.reason;


    check(

      typeof reason === "string" &&

      reason.trim().length > 0 &&

      reason.trim().length <= 500,

      "Valid rejection reason required"

    );


    const result = await sequelize.transaction(

      async (transaction) => {

        const invoice = await Invoice.findByPk(

          id(req.params.id),

          {

            transaction,

            lock: transaction.LOCK.UPDATE,

          }

        );


        check(invoice, "Invoice not found", 404);


        check(

          invoice.status === "draft" &&

          invoice.workflow_state ===
            "pending_approval",

          "Invoice is not pending approval",

          409

        );


        check(

          String(invoice.submitted_by) !==
          String(req.user.id),

          "Cannot review your own submission",

          403

        );


        await invoice.update(

          {

            workflow_state: "rejected",

            rejection_reason: reason.trim(),

            reviewed_by: id(req.user.id),

            reviewed_at: new Date(),

          },

          { transaction }

        );


        return invoice;

      }

    );


    return res.status(200).json({

      success: true,

      message: "Invoice rejected successfully",

      data: formatInvoice(result),

    });

  },

  true

);



// =====================================================
// APPROVE AND FINALIZE INVOICE
// =====================================================

exports.approveInvoice = api(

  async (req, res) => {

    const invoiceId = id(req.params.id);

    const adminId = id(req.user.id);


    const result = await sequelize.transaction(

      async (transaction) => {

        // ==========================================
        // LOCK INVOICE
        // ==========================================

        const invoice = await Invoice.findByPk(

          invoiceId,

          {

            transaction,

            lock: transaction.LOCK.UPDATE,

          }

        );


        check(invoice, "Invoice not found", 404);


        // ==========================================
        // PREVENT DUPLICATE APPROVAL
        // ==========================================

        if (

          ["final", "paid"].includes(invoice.status) &&

          invoice.workflow_state === "completed"

        ) {

          return {

            invoice,

            alreadyApproved: true,

          };

        }


        check(

          invoice.status === "draft" &&

          invoice.workflow_state ===
            "pending_approval",

          "Invoice is not pending approval",

          409

        );


        check(

          String(invoice.submitted_by) !==
          String(adminId),

          "Cannot approve your own submission",

          403

        );


        check(

          invoice.eway_bill_no &&

          invoice.eway_bill_date &&

          invoice.transporter_name &&

          invoice.transporter_id &&

          invoice.vehicle_number &&

          new Date(invoice.eway_valid_until) >
            new Date(),

          "E-Way Bill incomplete or expired",

          409

        );


        check(

          invoice.delivery_challan_id &&

          invoice.sales_order_id,

          "Delivery challan or sales order missing",

          409

        );


        // ==========================================
        // LOCK AND VALIDATE SOURCE DOCUMENTS
        // ==========================================

        const [source] = await sql(

          `

            SELECT

              so.id,

              so.quotation_id,

              dc.id AS dc_id

            FROM public.v3_sales_orders so

            JOIN public.v3_delivery_challans dc

              ON dc.sales_order_id = so.id

              AND dc.branch_id = so.branch_id

              AND dc.client_id = so.client_id

            JOIN public.v3_packing_lists pl

              ON pl.id = dc.packing_list_id

              AND pl.sales_order_id = so.id

              AND pl.branch_id = so.branch_id

              AND pl.client_id = so.client_id

            WHERE so.id = :so

            AND dc.id = :dc

            AND so.branch_id = :branch

            AND so.client_id = :client

            AND so.status NOT IN (
              'cancelled',
              'on_hold'
            )

            AND dc.status <> 'cancelled'

            AND pl.status <> 'cancelled'

            AND pl.approval_state = 'approved'

            FOR UPDATE OF so, dc, pl

          `,

          {

            so: invoice.sales_order_id,

            dc: invoice.delivery_challan_id,

            branch: invoice.branch_id,

            client: invoice.client_id,

          },

          transaction

        );


        check(

          source,

          "Invalid or inactive SO, PL or DC",

          409

        );


        // ==========================================
        // VALIDATE SNAPSHOT
        // ==========================================

        const items = invoice.v3_data?.items;


        check(

          Array.isArray(items) && items.length > 0,

          "Invoice items not found",

          409

        );


        check(

          Number(invoice.discount_percent) === 0 &&

          Number(invoice.discount_amount) === 0,

          "Discount is currently disabled",

          409

        );


        // ==========================================
        // VERIFY DC, SO AND INVOICE AMOUNTS
        // ==========================================

        const [verified] = await sql(

          `

            WITH draft AS (

              SELECT

                sales_order_item_id,

                packing_list_item_id,

                stock_id,

                quantity,

                unit_price,

                gst_percent,

                subtotal,

                gst_amount,

                amount,

                COALESCE(discount_percent, 0)
                  AS discount_percent,

                COALESCE(discount_amount, 0)
                  AS discount_amount

              FROM jsonb_to_recordset(

                CAST(:items AS jsonb)

              ) AS x(

                sales_order_item_id INTEGER,

                packing_list_item_id INTEGER,

                stock_id INTEGER,

                quantity NUMERIC,

                unit_price NUMERIC,

                gst_percent NUMERIC,

                subtotal NUMERIC,

                gst_amount NUMERIC,

                amount NUMERIC,

                discount_percent NUMERIC,

                discount_amount NUMERIC

              )

            ),

            actual AS (

              SELECT

                di.sales_order_item_id,

                di.packing_list_item_id,

                di.stock_id,

                di.quantity,

                si.unit_price::numeric AS unit_price,

                si.gst_percent::numeric AS gst_percent,

                ROUND(

                  di.quantity::numeric *
                  si.unit_price::numeric,

                  2

                ) AS subtotal

              FROM public.v3_delivery_challan_items di

              JOIN public.v3_sales_order_items si

                ON si.id = di.sales_order_item_id

                AND si.stock_id = di.stock_id

                AND si.sales_order_id = :so

              WHERE di.delivery_challan_id = :dc

            ),

            priced AS (

              SELECT

                *,

                ROUND(

                  subtotal * gst_percent / 100,

                  2

                ) AS gst_amount

              FROM actual

            )

            SELECT

              (

                SELECT COUNT(*) FROM draft

              ) = (

                SELECT COUNT(*)

                FROM public.v3_delivery_challan_items

                WHERE delivery_challan_id = :dc

              )

              AND NOT EXISTS (

                (

                  SELECT

                    sales_order_item_id,

                    packing_list_item_id,

                    stock_id,

                    quantity,

                    unit_price,

                    gst_percent,

                    subtotal,

                    gst_amount,

                    amount

                  FROM draft

                  EXCEPT ALL

                  SELECT

                    sales_order_item_id,

                    packing_list_item_id,

                    stock_id,

                    quantity,

                    unit_price,

                    gst_percent,

                    subtotal,

                    gst_amount,

                    subtotal + gst_amount

                  FROM priced

                )

              )

              AND NOT EXISTS (

                SELECT 1

                FROM draft

                WHERE discount_percent <> 0

                OR discount_amount <> 0

                OR quantity <= 0

                OR unit_price < 0

              )

              AND (

                SELECT SUM(subtotal + gst_amount)

                FROM priced

              ) = CAST(:total AS numeric)

              AND (

                SELECT SUM(gst_amount)

                FROM priced

              ) = CAST(:gst AS numeric)

              AND NOT EXISTS (

                SELECT 1

                FROM public.v3_sales_order_items si

                WHERE si.sales_order_id = :so

                AND (

                  si.ordered_quantity -

                  COALESCE(si.cancelled_quantity, 0)

                ) < (

                  SELECT COALESCE(SUM(di.quantity), 0)

                  FROM public.v3_delivery_challan_items di

                  JOIN public.invoices inv

                    ON inv.delivery_challan_id =
                       di.delivery_challan_id

                  WHERE di.sales_order_item_id = si.id

                  AND (

                    inv.id = :invoiceId

                    OR inv.status::text IN (
                      'final',
                      'paid'
                    )

                  )

                )

              )

              AS ok

          `,

          {

            items: JSON.stringify(items),

            so: invoice.sales_order_id,

            dc: invoice.delivery_challan_id,

            invoiceId: invoice.id,

            total: invoice.total_amount,

            gst: invoice.gst_amount,

          },

          transaction

        );


        check(

          verified?.ok === true,

          "Invoice amounts or quantities do not match SO/DC",

          409

        );


        // ==========================================
        // CHECK PREVIOUS POSTING
        // ==========================================

        const existingItems = await InvoiceItem.count({

          where: {
            invoice_id: invoice.id,
          },

          transaction,

        });


        check(

          existingItems === 0,

          "Invoice items already posted. Review required",

          409

        );


        // ==========================================
        // GROUP STOCK QUANTITIES
        // ==========================================

        const stockQuantities = new Map();


        for (const item of items) {

          const stockId = id(item.stock_id);

          const qty = Number(item.quantity);


          check(

            Number.isFinite(qty) && qty > 0,

            "Invalid invoice quantity",

            409

          );


          stockQuantities.set(

            stockId,

            (stockQuantities.get(stockId) || 0) + qty

          );

        }


        // ==========================================
        // LOCK STOCK ROWS
        // ==========================================

        const stocks = await Stock.findAll({

          where: {

            branch_id: invoice.branch_id,

            status: "GOOD",

            id: {

              [Op.in]: [...stockQuantities.keys()],

            },

          },

          order: [["id", "ASC"]],

          transaction,

          lock: transaction.LOCK.UPDATE,

        });


        check(

          stocks.length === stockQuantities.size,

          "Stock missing or unavailable",

          409

        );


        // ==========================================
        // STOCK DEDUCTION
        // ==========================================

        for (const stock of stocks) {

          const requiredQuantity =

            stockQuantities.get(Number(stock.id));


          const availableQuantity =
            Number(stock.quantity);


          check(

            Number.isFinite(availableQuantity) &&

            availableQuantity >= requiredQuantity,

            `Insufficient stock for ${stock.item}`,

            409

          );


          const remainingQuantity = Number(

            (
              availableQuantity - requiredQuantity
            ).toFixed(6)

          );


          await stock.update(

            {

              quantity: remainingQuantity,

              value:

                stock.rate == null

                  ? null

                  : Number(

                      (
                        remainingQuantity *
                        Number(stock.rate)
                      ).toFixed(2)

                    ),

            },

            { transaction }

          );


          // ========================================
          // STOCK MOVEMENT
          // ========================================

          await StockMovement.create(

            {

              branch_id: invoice.branch_id,

              stock_id: stock.id,

              client_id: invoice.client_id,

              invoice_id: invoice.id,

              type: "SALE",

              quantity: requiredQuantity,

              created_by: adminId,

              reference_type: "INVOICE",

              reference_no: invoice.invoice_no,

            },

            { transaction }

          );

        }


        // ==========================================
        // INSERT INVOICE ITEMS
        // ==========================================

        await InvoiceItem.bulkCreate(

          items.map((item) => ({

            invoice_id: invoice.id,

            product_name: item.product_name,

            quantity: item.quantity,

            unit_price: item.unit_price,

            discount_percent: 0,

            discount_amount: 0,

            subtotal: item.subtotal,

          })),

          {

            transaction,

            validate: true,

          }

        );


        // ==========================================
        // CLIENT LEDGER
        // ==========================================

        await ClientLedger.create(

          {

            branch_id: invoice.branch_id,

            client_id: invoice.client_id,

            type: "SALE",

            amount: invoice.total_amount,

            invoice_no: invoice.invoice_no,

          },

          { transaction }

        );


        // ==========================================
        // UPDATE DC TRANSPORT DETAILS
        // ==========================================

        await sequelize.query(

          `

            UPDATE public.v3_delivery_challans

            SET

              eway_bill_number = :eway,

              transporter_name = :transporter,

              vehicle_number = :vehicle,

              updated_at = NOW()

            WHERE id = :dc

            AND branch_id = :branch

          `,

          {

            replacements: {

              eway: invoice.eway_bill_no,

              transporter: invoice.transporter_name,

              vehicle: invoice.vehicle_number,

              dc: invoice.delivery_challan_id,

              branch: invoice.branch_id,

            },

            transaction,

          }

        );


        // ==========================================
        // FINALIZE INVOICE
        // ==========================================

        await invoice.update(

          {

            status: "final",

            workflow_state: "completed",

            reviewed_by: adminId,

            reviewed_at: new Date(),

            rejection_reason: null,

          },

          { transaction }

        );


        // ==========================================
        // CHECK WHETHER COMPLETE SO IS INVOICED
        // ==========================================

        const [balance] = await sql(

          `

            SELECT NOT EXISTS (

              SELECT 1

              FROM public.v3_sales_order_items si

              WHERE si.sales_order_id = :so

              AND (

                si.ordered_quantity -

                COALESCE(si.cancelled_quantity, 0)

              ) > (

                SELECT COALESCE(SUM(di.quantity), 0)

                FROM public.v3_delivery_challan_items di

                JOIN public.invoices inv

                  ON inv.delivery_challan_id =
                     di.delivery_challan_id

                WHERE di.sales_order_item_id = si.id

                AND inv.sales_order_id = :so

                AND inv.status::text IN (
                  'final',
                  'paid'
                )

              )

            ) AS fully_invoiced

          `,

          {

            so: invoice.sales_order_id,

          },

          transaction

        );


        if (balance?.fully_invoiced) {

          await sequelize.query(

            `

              UPDATE public.v3_sales_orders

              SET

                status = 'invoiced',

                updated_at = NOW()

              WHERE id = :so

              AND branch_id = :branch

            `,

            {

              replacements: {

                so: invoice.sales_order_id,

                branch: invoice.branch_id,

              },

              transaction,

            }

          );


          if (source.quotation_id) {

            await sequelize.query(

              `

                UPDATE public.quotations

                SET

                  status = 'invoiced',

                  updated_at = NOW()

                WHERE id = :quotationId

                AND branch_id = :branch

                AND status = 'approved'

              `,

              {

                replacements: {

                  quotationId: source.quotation_id,

                  branch: invoice.branch_id,

                },

                transaction,

              }

            );

          }

        }


        return {

          invoice,

          alreadyApproved: false,

        };

      }

    );


    return res.status(200).json({

      success: true,

      message: result.alreadyApproved

        ? "Invoice already approved"

        : "Invoice approved and stock updated",

      data: formatInvoice(result.invoice),

    });

  },

  true

);


// =====================================================
// INVOICE PDF
// =====================================================

exports.invoicePdf = api(async (req, res) => {
    const invoice = await Invoice.findOne({ where: invoiceLookup(req) });
    check(invoice, "Invoice not found", 404);
    const data = formatInvoice(invoice);
    check(data.can_download, "PDF available after final approval", 409);

    const snapshot = invoice.v3_data || {};
    const branch = snapshot.branch || {};
    const client = snapshot.client || {};
    const p = snapshot.print || {};

    const file = await generateGSTInvoicePDF({
      branch: {
        ...branch,
        name: branch.company_name || p.company || branch.name,
        gst_number: p.gstin || branch.gst_number,
        email: p.email || branch.email
      },
      invoice: {
        ...invoice.get({ plain: true }),
        invoice_date: data.reviewed_at || data.created_at
      },
      client: {
        ...client,
        name: client.name || p.customer,
        client_code: client.client_code || p.client_code,
        gst_number: p.customer_gst || client.gst_number
      },
      items: data.items,
      details: {
        registeredOffice: p.office || branch.registered_office,
        billingFromAddress: p.from || branch.address,
        cin: p.cin || branch.cin,
        billingAddress: p.billing || client.address,
        shippingName: p.shipping_name || client.shipping_name || client.name,
        shippingAddress: p.shipping || client.shipping_address,
        soNo: snapshot.so_number,
        soDate: snapshot.so_date || p.so_date,
        referenceNo: snapshot.challan_number || invoice.quotation_no,
        placeOfSupply: p.place || p.place_of_supply,
        billToStateCode: p.bill_state,
        shipToStateCode: p.ship_state,
        paymentTerm: p.payment || p.payment_terms,
        otherTerm: p.other,
        reverseCharge: p.reverse,
        remarks: [
          p.remarks, snapshot.packing_number,
          data.eway_bill_no && "E-Way Bill " + data.eway_bill_no,
          data.transporter_name, data.vehicle_number
        ].filter(Boolean).join(" | ")
      }
    });

    const filename = String(data.invoice_no)
      .replace(/[^a-zA-Z0-9_-]/g, "_");


    const disposition =

      req.path.endsWith("/preview")

        ? "inline"

        : "attachment";


    return res

      .set(

        "Content-Disposition",

        `${disposition}; filename="${filename}.pdf"`

      )

      .type("application/pdf")

      .send(file);

  }

);
