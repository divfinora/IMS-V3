const { Op } = require("sequelize");

const sequelize = require(
  "../../../config/sqlcon"
);

const Voucher = require(
  "../../../model/SQL_Model/V3MODEL/SalesVoucher"
);

const pdf = require(
  "../../../utils/salesVoucherPdf"
);

const {

  sql,
  scope,
  banks,
  modes,
  input,
  ensure,
  id,
  str,
  date,
  money,
  todayIST,

} = require("../../../utils/salesVoucher");


// =====================================================
// COMMON API HANDLER
// =====================================================

const api = (fn) => async (req, res) => {

  try {

    res.set(
      "Cache-Control",
      "private, no-store"
    );

    await fn(req, res, scope(req));

  } catch (e) {

    if (res.headersSent) {
      return res.destroy(e);
    }

    const conflict = [

      "23505",
      "23503",
      "40P01",
      "40001",

    ].includes(e.original?.code);

    if (!e.status && !conflict) {

      console.error(
        "Sales finance",
        e.name,
        e.original?.code
      );

    }

    return res.status(

      e.status || (conflict ? 409 : 500)

    ).json({

      success: false,

      message: e.status

        ? e.message

        : conflict

          ? "Duplicate reference or data conflict"

          : "Sales finance request failed",

    });

  }

};


// =====================================================
// SUCCESS RESPONSE
// =====================================================

const ok = (res, data, status = 200) =>

  res.status(status).json({

    success: true,

    data,

  });


// =====================================================
// PAGINATION
// =====================================================

function page(q) {

  const page = id(q.page ?? 1);

  const limit = id(q.limit ?? 20);

  ensure(

    page <= 100000 && limit <= 100,

    "Pagination limit exceeded"

  );

  return {

    page,

    limit,

    offset: (page - 1) * limit,

  };

}


// =====================================================
// DATE FILTER
// =====================================================

function range(q) {

  const from = q.from
    ? date(q.from)
    : null;

  const to = q.to
    ? date(q.to)
    : null;

  ensure(

    !from || !to || from <= to,

    "Invalid date range"

  );

  return { from, to };

}


const pagination = ({ page, limit }, total) => ({

  page,

  limit,

  total,

  total_pages: Math.ceil(total / limit),

});


// =====================================================
// COMMON INVOICE AND VOUCHER CALCULATION
// =====================================================

const base = `

  SELECT

    i.id AS invoice_id,

    i.invoice_no,

    i.sales_order_id,

    so.so_number,

    i.client_id,

    i.branch_id,

    b.company_id,

    b.name AS store_name,

    b.code AS store_code,

    c.name AS customer_name,

    c.client_code,

    c.address AS customer_address,

    c.gst_number AS customer_gstin,


    COALESCE(

      to_jsonb(co)->>'company_name',

      to_jsonb(co)->>'name'

    ) AS company_name,


    COALESCE(

      to_jsonb(co)->>'registered_office',

      to_jsonb(co)->>'address'

    ) AS company_address,


    COALESCE(

      to_jsonb(co)->>'gstin',

      to_jsonb(co)->>'gst_number'

    ) AS company_gstin,


    COALESCE(

      to_jsonb(co)->>'cin',

      to_jsonb(co)->>'cin_no'

    ) AS company_cin,


    COALESCE(

      NULLIF(
        to_jsonb(i)->>'invoice_date',
        ''
      )::date,

      (

        COALESCE(

          (to_jsonb(i)->>'reviewed_at')::timestamptz,

          i.created_at::timestamptz

        )

        AT TIME ZONE 'Asia/Kolkata'

      )::date

    ) AS invoice_date,


    ROUND(

      i.total_amount::numeric,

      2

    ) AS invoice_amount,


    v.approved_amount,

    v.pending_approval_amount,

    v.received_amount,


    CASE

      WHEN i.status::text = 'paid'

        THEN 0

      ELSE GREATEST(

        ROUND(i.total_amount::numeric, 2)

        - v.received_amount,

        0

      )

    END AS due_amount,


    (

      i.status::text = 'paid'

      AND v.approved_amount <>

        ROUND(i.total_amount::numeric, 2)

    ) AS requires_reconciliation,


    CASE

      WHEN i.status::text = 'paid'

        AND v.approved_amount <>

          ROUND(i.total_amount::numeric, 2)

        THEN 'reconcile'


      WHEN v.received_amount >=

        ROUND(i.total_amount::numeric, 2)

        THEN 'fully_recorded'


      WHEN v.received_amount > 0

        THEN 'partial'


      ELSE 'unpaid'

    END AS payment_status,


    (

      i.status::text = 'final'

      AND v.received_amount <

        ROUND(i.total_amount::numeric, 2)

      AND (

        i.sales_order_id IS NULL

        OR (

          so.id IS NOT NULL

          AND so.status::text NOT IN (

            'cancelled',

            'on_hold'

          )

        )

      )

    ) AS can_create_voucher


  FROM public.invoices i


  JOIN public.clients c

    ON c.id = i.client_id

    AND c.branch_id = i.branch_id


  JOIN public.branches b

    ON b.id = i.branch_id


  JOIN public.companies co

    ON co.id = b.company_id


  LEFT JOIN public.v3_sales_orders so

    ON so.id = i.sales_order_id

    AND so.branch_id = i.branch_id

    AND so.client_id = i.client_id


  CROSS JOIN LATERAL (

    SELECT

      COALESCE(

        SUM(payment_amount),

        0

      ) AS received_amount,


      COALESCE(

        SUM(payment_amount)

        FILTER (

          WHERE status = 'approved'

        ),

        0

      ) AS approved_amount,


      COALESCE(

        SUM(payment_amount)

        FILTER (

          WHERE status = 'pending_approval'

        ),

        0

      ) AS pending_approval_amount


    FROM public.sales_vouchers

    WHERE invoice_id = i.id

      AND branch_id = i.branch_id

      AND company_id = b.company_id

      AND client_id = i.client_id

      AND status IN (

        'approved',

        'pending_approval'

      )

  ) v


  WHERE

    b.status::text = 'ACTIVE'

    AND co.status::text = 'ACTIVE'

    AND c.client_type::text = 'CUSTOMER'

    AND i.status::text IN (

      'final',

      'paid'

    )

    AND i.total_amount > 0

    AND COALESCE(

      to_jsonb(i)->>'workflow_state',

      'completed'

    ) IN (

      'completed',

      'approved'

    )

    AND (

      :company_id IS NULL

      OR b.company_id = :company_id

    )

    AND (

      :branch_id IS NULL

      OR i.branch_id = :branch_id

    )

`;


// =====================================================
// SINGLE INVOICE HELPER
// =====================================================

async function invoice(key, s, tx) {

  if (tx) {

    await sql(

      `

      SELECT i.id

      FROM public.invoices i

      JOIN public.branches b

        ON b.id = i.branch_id

      WHERE i.id = :key

        AND (

          :branch_id IS NULL

          OR i.branch_id = :branch_id

        )

        AND (

          :company_id IS NULL

          OR b.company_id = :company_id

        )

      FOR UPDATE OF i

      `,

      {

        ...s.params,

        key,

      },

      tx

    );

  }

  const [record] = await sql(

    base + " AND i.id = :key",

    {

      ...s.params,

      key,

    },

    tx

  );

  ensure(

    record,

    "Approved sales invoice not found",

    404

  );

  return record;

}


// =====================================================
// 1. EXISTING SALES FINANCE DASHBOARD
// =====================================================

exports.salesFinanceDashboard = api(

  async (req, res, s) => {

    const q = req.query;

    const pg = page(q);

    const tab = q.tab || "all";

    const search = str(
      q.search,
      "Search",
      100
    );

    ensure(

      [
        "all",
        "received",
        "pending",
        "settled",
      ].includes(tab),

      "Invalid tab"

    );

    const [row] = await sql(

      `

      WITH src AS (

        ${base}

      ),

      filtered AS (

        SELECT *

        FROM src

        WHERE (

          :search IS NULL

          OR invoice_no ILIKE :search

          OR customer_name ILIKE :search

          OR store_name ILIKE :search

          OR store_code ILIKE :search

          OR client_code ILIKE :search

        )

        AND (

          :from IS NULL

          OR invoice_date >= :from

        )

        AND (

          :to IS NULL

          OR invoice_date <= :to

        )

        AND (

          :client IS NULL

          OR client_id = :client

        )

      ),

      chosen AS (

        SELECT *

        FROM filtered

        WHERE :tab = 'all'

        OR (

          :tab = 'received'

          AND received_amount > 0

        )

        OR (

          :tab = 'pending'

          AND due_amount > 0

        )

        OR (

          :tab = 'settled'

          AND approved_amount >= invoice_amount

        )

      ),

      items AS (

        SELECT *

        FROM chosen

        ORDER BY invoice_date DESC, invoice_id DESC

        LIMIT :limit OFFSET :offset

      )

      SELECT

        COUNT(*)::int AS total_invoices,

        COALESCE(
          SUM(invoice_amount), 0
        ) AS total_invoice_amount,

        COALESCE(
          SUM(received_amount), 0
        ) AS total_received,

        COALESCE(
          SUM(due_amount), 0
        ) AS total_pending,

        COALESCE(
          SUM(approved_amount), 0
        ) AS total_approved,

        COALESCE(
          SUM(pending_approval_amount), 0
        ) AS pending_approval_amount,

        COUNT(*) FILTER (

          WHERE requires_reconciliation

        )::int AS reconciliation_count,

        (
          SELECT COUNT(*)::int FROM chosen
        ) AS n,

        (

          SELECT COALESCE(

            JSON_AGG(
              items
              ORDER BY invoice_date DESC, invoice_id DESC
            ),

            '[]'::json

          )

          FROM items

        ) AS records

      FROM filtered

      `,

      {

        ...s.params,

        ...pg,

        ...range(q),

        tab,

        client: q.client_id
          ? id(q.client_id)
          : null,

        search: search
          ? "%" + search + "%"
          : null,

      }

    );

    const { records, n, ...summary } = row;

    return res.json({

      success: true,

      summary,

      pagination: pagination(pg, n),

      data: records,

    });

  }

);


// =====================================================
// 2. STORE BANK LIST
// =====================================================

exports.getBankList = api(

  async (req, res, s) => {

    ensure(
      s.params.branch_id,
      "Select branch_id"
    );

    return ok(

      res,

      await banks(

        s.params.branch_id,

        s.params.company_id

      )

    );

  }

);


// =====================================================
// COMPANY CUSTOMER STORE SNAPSHOT
// =====================================================

const snapshot = (i) => ({

  company: {

    id: i.company_id,

    name: i.company_name,

    address: i.company_address,

    gstin: i.company_gstin,

    cin: i.company_cin,

  },

  store: {

    id: i.branch_id,

    name: i.store_name,

    code: i.store_code,

  },

  customer: {

    id: i.client_id,

    name: i.customer_name,

    code: i.client_code,

    address: i.customer_address,

    gstin: i.customer_gstin,

  },

  order_no: i.so_number,

});


// =====================================================
// 3. CREATE VOUCHER FORM
// =====================================================

exports.getVoucherForm = api(

  async (req, res, s) => {

    const i = await invoice(

      id(req.params.invoiceId),

      s

    );

    return ok(res, {

      ...i,

      ...snapshot(i),

      voucher_type: "incoming",

      voucher_no: null,

      voucher_date: todayIST(),

      pending_amount: i.due_amount,

      payment_amount: i.due_amount,

      payment_modes: modes,

      banks: await banks(

        i.branch_id,

        i.company_id

      ),

    });

  }

);


// =====================================================
// CLEAN VOUCHER RESPONSE
// =====================================================

function clean(row) {

  const v = row.toJSON();

  delete v.request_hash;

  return {

    ...v,

    customer_name:
      v.print_snapshot.customer?.name,

    store_name:
      v.print_snapshot.store?.name,

    can_download_pdf:
      v.status === "approved",

  };

}


// =====================================================
// 4. CREATE INCOMING SALES VOUCHER
// =====================================================

// =====================================================
// CREATE SALES VOUCHER
// DIRECT PAYMENT WITHOUT MANUAL APPROVAL
// =====================================================

exports.createSalesVoucher = api(

  async (req, res, s) => {

    // =====================================================
    // GET INVOICE ID
    // =====================================================

    const key = id(
      req.params.invoiceId
    );


    // =====================================================
    // VALIDATE REQUEST BODY
    // =====================================================

    const fields = input(

      req.body || {},

      key

    );


    // =====================================================
    // START DATABASE TRANSACTION
    // =====================================================

    const result = await sequelize.transaction(

      async (transaction) => {

        // =====================================================
        // FETCH INVOICE DETAILS
        // =====================================================

        const i = await invoice(

          key,

          s,

          transaction

        );


        // =====================================================
        // CHECK DUPLICATE REQUEST
        // =====================================================

        const old = await Voucher.findOne({

          where: {

            branch_id: i.branch_id,

            request_id: fields.request_id,

          },

          transaction,

        });


        if (old) {

          ensure(

            old.request_hash === fields.request_hash &&

            old.company_id === i.company_id &&

            old.invoice_id === key,

            "Request ID already used with different details",

            409

          );


          return {

            voucher: clean(old),

            i,

            replayed: true,

          };

        }


        // =====================================================
        // CHECK INVOICE PAYMENT ELIGIBILITY
        // =====================================================

        ensure(

          i.can_create_voucher,

          "Invoice fully recorded or unavailable",

          409

        );


        // =====================================================
        // VALIDATE VOUCHER DATE
        // =====================================================

        ensure(

          fields.voucher_date >= i.invoice_date,

          "Voucher date cannot be before invoice date"

        );


        // =====================================================
        // VALIDATE PAYMENT AMOUNT
        // =====================================================

        ensure(

          money(fields.payment_amount) <=
          money(i.due_amount, true),

          "Payment exceeds pending amount",

          409

        );


        // =====================================================
        // BANK ACCOUNT DETAILS
        // =====================================================

        let bank = null;


        // EXISTING BANK ACCOUNT

        if (fields.bank_account_id) {

          [bank] = await banks(

            i.branch_id,

            i.company_id,

            fields.bank_account_id,

            transaction

          );


          ensure(

            bank,

            "Bank account not found in this store",

            404

          );


          fields.bank_name = bank.bank_name;

          fields.account_last4 =
            bank.account_number.slice(-4);

          fields.ifsc_code = bank.ifsc_code;


        } else if (fields.bank_name) {

          // MANUAL BANK ACCOUNT

          bank = {

            bank_name: fields.bank_name,

            ifsc_code: fields.ifsc_code,

            account_number:
              "XXXX" + fields.account_last4,

          };

        }


        // =====================================================
        // AUTO GENERATE VOUCHER NUMBER
        // =====================================================

        const [serial] = await sql(

          `

          SELECT nextval(

            pg_get_serial_sequence(

              'public.sales_vouchers',

              'id'

            )

          )::integer AS id

          `,

          {},

          transaction

        );


        const voucher_no = [

          "REC",

          fields.voucher_date.slice(0, 4),

          i.branch_id,

          String(serial.id).padStart(6, "0"),

        ].join("-");


        // =====================================================
        // SAVE SALES VOUCHER
        // =====================================================

        const v = await Voucher.create(

          {

            ...fields,


            // PRIMARY KEY

            id: serial.id,


            // VOUCHER DETAILS

            voucher_no,

            voucher_type: "incoming",


            // COMPANY AND STORE

            company_id: i.company_id,

            branch_id: i.branch_id,


            // CUSTOMER DETAILS

            client_id: i.client_id,


            // SALES ORDER DETAILS

            sales_order_id: i.sales_order_id,


            // INVOICE DETAILS

            invoice_id: key,

            invoice_no: i.invoice_no,

            invoice_date: i.invoice_date,

            invoice_amount: i.invoice_amount,


            // CREATED BY

            created_by: s.user,


            // =====================================================
            // DIRECT PAYMENT CONFIRMATION
            // NO MANUAL APPROVAL REQUIRED
            // =====================================================

            status: "approved",

            approved_by: null,

            approved_at: null,

            rejected_by: null,

            rejected_at: null,

            rejection_reason: null,


            // =====================================================
            // PDF PRINT SNAPSHOT
            // =====================================================

            print_snapshot: {

              ...snapshot(i),

              bank,

            },

          },

          {

            transaction,

          }

        );


        // =====================================================
        // FETCH UPDATED INVOICE BALANCE
        // =====================================================

        const updatedInvoice = await invoice(

          key,

          s,

          transaction

        );


        return {

          voucher: clean(v),

          i: updatedInvoice,

          replayed: false,

        };

      }

    );


    // =====================================================
    // FINAL RESPONSE
    // =====================================================

    const {

      voucher,

      i,

      replayed,

    } = result;


    return ok(

      res,

      {

        voucher,

        replayed,


        // INVOICE DETAILS

        invoice_id: key,

        invoice_no: i.invoice_no,

        invoice_amount: i.invoice_amount,


        // PAYMENT DETAILS

        payment_amount: voucher.payment_amount,

        received_amount: i.received_amount,

        pending_amount: i.due_amount,

        due_amount: i.due_amount,

        payment_status: i.payment_status,


        // VOUCHER DETAILS

        voucher_id: voucher.id,

        voucher_no: voucher.voucher_no,

        voucher_status: voucher.status,


        // ACTION PERMISSIONS

        can_create_voucher:
          i.can_create_voucher,

        can_download_pdf:
          voucher.status === "approved",

        approval_required: false,

      },

      replayed ? 200 : 201

    );

  }

);


// =====================================================
// 5. ALL VOUCHERS + INVOICE WISE HISTORY
// =====================================================

exports.getSalesVouchers = api(

  async (req, res, s) => {

    const q = req.query;

    const pg = page(q);

    const where = { ...s.where };

    const dates = range(q);


    if (req.params.invoiceId) {

      where.invoice_id = id(
        req.params.invoiceId
      );

    }

    if (q.client_id) {

      where.client_id = id(q.client_id);

    }

    if (q.status) {

      ensure(

        [
          "pending_approval",
          "approved",
          "rejected",
        ].includes(q.status),

        "Invalid status"

      );

      where.status = q.status;

    }

    if (q.payment_mode) {

      ensure(

        modes.includes(q.payment_mode),

        "Invalid mode"

      );

      where.payment_mode = q.payment_mode;

    }

    if (q.search) {

      const pattern =

        "%" + str(q.search, "Search", 100) + "%";

      where[Op.or] = [

        "voucher_no",

        "invoice_no",

        "bank_name",

      ].map((key) => ({

        [key]: {

          [Op.iLike]: pattern,

        },

      }));

    }

    if (dates.from || dates.to) {

      where.voucher_date = {};

      if (dates.from) {

        where.voucher_date[Op.gte] =
          dates.from;

      }

      if (dates.to) {

        where.voucher_date[Op.lte] =
          dates.to;

      }

    }

    const { count, rows } =

      await Voucher.findAndCountAll({

        where,

        limit: pg.limit,

        offset: pg.offset,

        order: [

          ["voucher_date", "DESC"],

          ["id", "DESC"],

        ],

      });

    return res.json({

      success: true,

      pagination: pagination(pg, count),

      data: rows.map(clean),

    });

  }

);


// =====================================================
// SINGLE VOUCHER HELPER
// =====================================================

async function find(key, s, transaction) {

  const row = await Voucher.findOne({

    where: {

      id: id(key),

      ...s.where,

    },

    transaction,

    lock: !!transaction,

  });

  ensure(
    row,
    "Voucher not found",
    404
  );

  return row;

}


// =====================================================
// 6. SINGLE VOUCHER DETAILS
// =====================================================

exports.getSalesVoucherById = api(

  async (req, res, s) => {

    return ok(

      res,

      clean(

        await find(req.params.id, s)

      )

    );

  }

);


// =====================================================
// 7. APPROVE AND REJECT VOUCHER
// =====================================================

function review(approve) {

  return api(async (req, res, s) => {

    ensure(

      s.admin,

      "Super admin only",

      403

    );

    const reason = approve

      ? null

      : str(

          req.body?.reason,

          "Rejection reason",

          1000,

          true

        );

    const row = await sequelize.transaction(

      async (transaction) => {

        const v = await find(

          req.params.id,

          s,

          transaction

        );

        ensure(

          v.status === "pending_approval",

          "Voucher already reviewed",

          409

        );

        if (approve) {

          const i = await invoice(

            v.invoice_id,

            s,

            transaction

          );

          ensure(

            i.client_id === v.client_id &&

            i.branch_id === v.branch_id &&

            i.company_id === v.company_id &&

            i.invoice_no === v.invoice_no &&

            i.invoice_date === v.invoice_date &&

            i.sales_order_id === v.sales_order_id &&

            !i.requires_reconciliation &&

            money(i.invoice_amount) ===
              money(v.invoice_amount) &&

            money(i.received_amount, true) <=
              money(i.invoice_amount),

            "Invoice changed, review receipt",

            409

          );


          // VERIFY BANK DETAILS

          if (v.bank_account_id) {

            const [bank] = await banks(

              v.branch_id,

              v.company_id,

              v.bank_account_id,

              transaction

            );

            ensure(

              bank &&

              bank.bank_name === v.bank_name &&

              bank.account_number.slice(-4) ===
                v.account_last4 &&

              bank.ifsc_code === v.ifsc_code,

              "Bank changed, review receipt",

              409

            );

          }

        }


        return v.update(

          approve

            ? {

                status: "approved",

                approved_by: s.user,

                approved_at: new Date(),

              }

            : {

                status: "rejected",

                rejected_by: s.user,

                rejected_at: new Date(),

                rejection_reason: reason,

              },

          { transaction }

        );

      }

    );

    return ok(res, clean(row));

  });

}


exports.approveSalesVoucher = review(true);

exports.rejectSalesVoucher = review(false);


// =====================================================
// 8. VOUCHER PDF PREVIEW AND DOWNLOAD
// =====================================================

exports.salesVoucherPDF = api(

  async (req, res, s) => {

    const v = await find(

      req.params.id,

      s

    );

    ensure(

      v.status === "approved",

      "Voucher PDF available after approval",

      409

    );

    return pdf(

      clean(v),

      res,

      req.query.download === "1"

    );

  }

);


// =====================================================
// 9. EMPLOYEE AND SUPER ADMIN FINANCE DASHBOARD
// =====================================================

function roleDashboard(role) {

  return api(async (req, res, s) => {

    ensure(

      req.user.role === role,

      "Dashboard access denied",

      403

    );

    const q = req.query;

    const pg = page(q);

    const tab = q.tab ?? "all";

    const search = str(
      q.search,
      "Search",
      100
    );

    ensure(

      [

        "all",

        "received",

        "pending",

        "settled",

      ].includes(tab),

      "Invalid tab"

    );


    const {

      company_id,

      branch_id,

    } = s.params;


    // =================================================
    // AUTHORIZED STORE LIST
    // =================================================

    const stores = await sql(

      `

      SELECT

        c.id AS company_id,

        c.company_name,

        c.company_code,

        b.id AS branch_id,

        b.name AS store_name,

        b.code AS store_code,

        b.address AS store_address,

        b.city,

        b.state

      FROM public.branches b

      JOIN public.companies c

        ON c.id = b.company_id

      WHERE b.status::text = 'ACTIVE'

        AND c.status::text = 'ACTIVE'

        AND (

          :company IS NULL

          OR c.id = :company

        )

        AND (

          :branch IS NULL

          OR b.id = :branch

        )

      ORDER BY

        c.company_name,

        b.name,

        b.id

      `,

      {

        company: s.admin ? null : company_id,

        branch: s.admin ? null : branch_id,

      }

    );


    // =================================================
    // COMPANY AND STORE FILTER
    // =================================================

    const available = stores.filter(

      (b) =>

        !company_id ||

        Number(b.company_id) === company_id

    );

    const selected = available.filter(

      (b) =>

        !branch_id ||

        Number(b.branch_id) === branch_id

    );

    if (branch_id) {

      ensure(

        selected.length,

        "Store not found in selected company",

        404

      );

    }


    const params = {

      ...s.params,

      ...pg,

      ...range(q),

      tab,

      client: q.client_id == null

        ? null

        : id(q.client_id),

      term: search

        ? "%" + search + "%"

        : null,

    };


    // =================================================
    // DASHBOARD SQL
    // =================================================

    const [row] = await sql(

      `

      WITH src AS (

        ${base}

      ),

      f AS (

        SELECT *

        FROM src

        WHERE (

          :term IS NULL

          OR invoice_no ILIKE :term

          OR customer_name ILIKE :term

          OR store_name ILIKE :term

          OR store_code ILIKE :term

          OR client_code ILIKE :term

          OR company_name ILIKE :term

        )

        AND (

          :from IS NULL

          OR invoice_date >= :from

        )

        AND (

          :to IS NULL

          OR invoice_date <= :to

        )

        AND (

          :client IS NULL

          OR client_id = :client

        )

      ),

      chosen AS (

        SELECT *

        FROM f

        WHERE :tab = 'all'

        OR (

          :tab = 'received'

          AND received_amount > 0

        )

        OR (

          :tab = 'pending'

          AND due_amount > 0

        )

        OR (

          :tab = 'settled'

          AND approved_amount >= invoice_amount

        )

      ),

      items AS (

        SELECT

          *,

          received_amount AS paid_amount,

          due_amount AS balance

        FROM chosen

        ORDER BY

          invoice_date DESC,

          invoice_id DESC

        LIMIT :limit

        OFFSET :offset

      ),


      totals AS (

        SELECT

          company_id,

          company_name,

          branch_id,

          store_name,

          store_code,

          COUNT(*)::int
            AS total_invoices,

          COUNT(DISTINCT branch_id)::int
            AS stores_with_invoices,

          SUM(invoice_amount)
            AS total_invoice_amount,

          SUM(received_amount)
            AS total_received,

          SUM(approved_amount)
            AS total_approved,

          SUM(due_amount)
            AS due_receivable,

          SUM(pending_approval_amount)
            AS pending_approval_amount,

          COUNT(*) FILTER (

            WHERE due_amount > 0

          )::int AS pending_invoices,

          COUNT(*) FILTER (

            WHERE approved_amount >= invoice_amount

          )::int AS settled_invoices

        FROM f

        GROUP BY GROUPING SETS (

          (

            company_id,

            company_name,

            branch_id,

            store_name,

            store_code

          ),

          (

            company_id,

            company_name

          )

        )

      ),


      customers AS (

        SELECT

          company_id,

          branch_id,

          store_name,

          client_id,

          client_code,

          customer_name,

          COUNT(*)::int
            AS total_invoices,

          SUM(invoice_amount)
            AS total_invoice_amount,

          SUM(received_amount)
            AS total_received,

          SUM(due_amount)
            AS due_receivable

        FROM f

        GROUP BY

          company_id,

          branch_id,

          store_name,

          client_id,

          client_code,

          customer_name

        HAVING SUM(due_amount) > 0

        ORDER BY

          due_receivable DESC,

          branch_id,

          client_id

        LIMIT 5

      ),


      vouchers AS (

        SELECT

          COUNT(*)::int AS total_vouchers,

          COUNT(*) FILTER (

            WHERE v.status = 'approved'

          )::int AS approved_vouchers,

          COUNT(*) FILTER (

            WHERE v.status = 'pending_approval'

          )::int AS pending_vouchers,

          COUNT(*) FILTER (

            WHERE v.status = 'rejected'

          )::int AS rejected_vouchers

        FROM public.sales_vouchers v

        JOIN f

          ON f.invoice_id = v.invoice_id

          AND f.branch_id = v.branch_id

          AND f.company_id = v.company_id

          AND f.client_id = v.client_id

      )


      SELECT

        COUNT(*)::int AS total_invoices,


        COUNT(*) FILTER (

          WHERE received_amount > 0

        )::int AS received_invoices,


        COUNT(*) FILTER (

          WHERE due_amount > 0

        )::int AS pending_invoices,


        COUNT(*) FILTER (

          WHERE approved_amount >= invoice_amount

        )::int AS settled_invoices,


        COUNT(*) FILTER (

          WHERE payment_status = 'partial'

        )::int AS partial_invoices,


        COUNT(*) FILTER (

          WHERE payment_status = 'unpaid'

        )::int AS unpaid_invoices,


        COUNT(*) FILTER (

          WHERE requires_reconciliation

        )::int AS reconciliation_count,


        COALESCE(

          SUM(invoice_amount),

          0

        ) AS total_invoice_amount,


        COALESCE(

          SUM(received_amount),

          0

        ) AS total_received,


        COALESCE(

          SUM(approved_amount),

          0

        ) AS total_approved,


        COALESCE(

          SUM(pending_approval_amount),

          0

        ) AS pending_approval_amount,


        COALESCE(

          SUM(due_amount),

          0

        ) AS due_receivable,


        (

          SELECT ROW_TO_JSON(vouchers)

          FROM vouchers

        ) AS voucher_summary,


        (

          SELECT JSON_AGG(

            t ORDER BY company_name, store_name

          )

          FROM totals t

          WHERE branch_id IS NOT NULL

        ) AS store_summary,


        (

          SELECT JSON_AGG(

            t ORDER BY company_name

          )

          FROM totals t

          WHERE branch_id IS NULL

        ) AS company_summary,


        (

          SELECT JSON_AGG(

            c ORDER BY

              due_receivable DESC,

              branch_id,

              client_id

          )

          FROM customers c

        ) AS top_receivables,


        (

          SELECT COUNT(*)::int

          FROM chosen

        ) AS n,


        (

          SELECT JSON_AGG(

            i ORDER BY

              invoice_date DESC,

              invoice_id DESC

          )

          FROM items i

        ) AS records

      FROM f

      `,

      params

    );


    // =================================================
    // PREPARE DASHBOARD RESPONSE
    // =================================================

    const {

      voucher_summary,

      store_summary,

      company_summary,

      top_receivables,

      n,

      records,

      ...summary

    } = row;


    // =================================================
    // COMPANY DROPDOWN
    // =================================================

    const companies = [

      ...new Map(

        stores.map(

          ({

            company_id,

            company_name,

            company_code,

          }) => [

            company_id,

            {

              company_id,

              company_name,

              company_code,

            },

          ]

        )

      ).values(),

    ];


    // =================================================
    // FINAL DASHBOARD RESPONSE
    // =================================================

    return res.json({

      success: true,

      message:
        "Sales finance dashboard fetched successfully",

      role,

      section: "receivable",

      tab,


      permissions: {

        can_view_receivable: true,

        can_create_voucher: true,

        can_view_voucher: true,

        can_select_company: s.admin,

        can_select_store: s.admin,

        can_approve_voucher: s.admin,

        can_reject_voucher: s.admin,

        can_view_all_stores: s.admin,

      },


      filters: {

        company_id,

        branch_id,

        client_id: params.client,

        from: params.from,

        to: params.to,

        search,

      },


      summary: {

        ...summary,

        total_pending: summary.due_receivable,

        total_stores: selected.length,

        total_companies: new Set(

          selected.map(

            (b) => b.company_id

          )

        ).size,

      },


      voucher_summary,


      top_receivables: top_receivables ?? [],


      ...(s.admin

        ? {

            companies,

            stores: available,

            store_summary: store_summary ?? [],

            company_summary: company_summary ?? [],

          }

        : {

            store: selected[0],

          }

      ),


      pagination: pagination(pg, n),

      data: records ?? [],

    });

  });

}

// =====================================================
// GET SALES VOUCHER FORM DETAILS BY INVOICE ID
// EMPLOYEE + SUPER ADMIN
// =====================================================

exports.getVoucherForm = api(

  async (req, res, s) => {

    // =====================================================
    // VALIDATE INVOICE ID
    // =====================================================

    const invoice_id = id(

      req.params.invoiceId,

      "Invoice ID"

    );


    // =====================================================
    // FETCH INVOICE WITH ROLE BASED ACCESS
    // =====================================================

    const i = await invoice(

      invoice_id,

      s

    );


    // =====================================================
    // FETCH BANK ACCOUNTS AND INVOICE ITEMS
    // =====================================================

    const [bankAccounts, invoiceItems] =

      await Promise.all([

        banks(

          i.branch_id,

          i.company_id

        ),

        sql(

          `

          SELECT

              ii.id,

              ii.invoice_id,

              ii.product_name,

              ii.quantity,

              ii.unit_price,

              ii.subtotal

          FROM public.invoice_items ii

          WHERE ii.invoice_id = :invoice_id

          ORDER BY ii.id ASC

          `,

          {

            invoice_id: i.invoice_id,

          }

        ),

      ]);


    // =====================================================
    // FETCH PREVIOUS PAYMENT HISTORY
    // =====================================================

    const previousPayments = await sql(

      `

      SELECT

          id AS voucher_id,

          voucher_no,

          voucher_date,

          payment_amount,

          payment_mode,

          bank_name,

          account_last4,

          cheque_no,

          cheque_date,

          transaction_reference,

          narration,

          status,

          created_at

      FROM public.sales_vouchers

      WHERE invoice_id = :invoice_id

      AND company_id = :company_id

      AND branch_id = :branch_id

      AND client_id = :client_id

      AND status IN (

          'approved',

          'pending_approval'

      )

      ORDER BY voucher_date DESC, id DESC

      `,

      {

        invoice_id: i.invoice_id,

        company_id: i.company_id,

        branch_id: i.branch_id,

        client_id: i.client_id,

      }

    );


    // =====================================================
    // FINAL RESPONSE
    // =====================================================

    return res.status(200).json({

      success: true,

      message: "Voucher form details fetched successfully",

      data: {

        // PRESERVE EXISTING RESPONSE FIELDS

        ...i,

        ...snapshot(i),


        // ================================================
        // VOUCHER BASIC DETAILS
        // ================================================

        voucher_no: null,

        voucher_type: "incoming",

        voucher_date: todayIST(),

        voucher_number_auto_generated: true,


        // ================================================
        // COMPANY DETAILS
        // ================================================

        company: {

          id: i.company_id,

          name: i.company_name,

          address: i.company_address,

          gstin: i.company_gstin,

          cin: i.company_cin,

        },


        // ================================================
        // STORE DETAILS
        // ================================================

        store: {

          id: i.branch_id,

          name: i.store_name,

          code: i.store_code,

        },


        // ================================================
        // CUSTOMER DETAILS
        // ================================================

        customer: {

          id: i.client_id,

          name: i.customer_name,

          code: i.client_code,

          address: i.customer_address,

          gstin: i.customer_gstin,

        },


        // ================================================
        // EXCEL VOUCHER FIELD MAPPING
        // ================================================

        payment_received_from: i.customer_name,

        vendor_name: i.customer_name,

        vendor_code: i.client_code,


        // ================================================
        // SALES ORDER DETAILS
        // ================================================

        sales_order: {

          id: i.sales_order_id,

          so_number: i.so_number,

        },


        // ================================================
        // INVOICE DETAILS
        // ================================================

        invoice: {

          id: i.invoice_id,

          invoice_no: i.invoice_no,

          invoice_date: i.invoice_date,

          invoice_amount: i.invoice_amount,

          payment_status: i.payment_status,

        },


        // ================================================
        // INVOICE PRODUCTS
        // ================================================

        invoice_items: invoiceItems,


        // ================================================
        // PAYMENT SUMMARY
        // ================================================

        payment_summary: {

          invoice_amount: i.invoice_amount,

          received_amount: i.received_amount,

          approved_amount: i.approved_amount,

          pending_amount: i.due_amount,

          due_amount: i.due_amount,

          max_payment_amount: i.due_amount,

          payment_status: i.payment_status,

          total_payments: previousPayments.length,

        },


        // ================================================
        // DEFAULT PAYMENT AMOUNT
        // ================================================

        payment_amount: i.due_amount,

        pending_amount: i.due_amount,


        // ================================================
        // PAYMENT MODE DROPDOWN
        // ================================================

        payment_modes: modes,


        // ================================================
        // BANK ACCOUNT DROPDOWN
        // ================================================

        banks: bankAccounts,


        // ================================================
        // PREVIOUS VOUCHER HISTORY
        // ================================================

        previous_payments: previousPayments,


        // ================================================
        // ACTION PERMISSIONS
        // ================================================

        can_create_voucher: i.can_create_voucher,

        approval_required: false,

      },

    });

  }

);


// =====================================================
// 10. EMPLOYEE FINANCE DASHBOARD
// =====================================================

exports.employeeFinanceDashboard =
  roleDashboard("employee");


// =====================================================
// 11. SUPER ADMIN FINANCE DASHBOARD
// =====================================================

exports.adminFinanceDashboard =
  roleDashboard("super_admin");
