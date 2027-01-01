const { Op } = require("sequelize");

const sequelize = require(
  "../../../config/sqlcon"
);

const SalesVoucher = require(
  "../../../model/SQL_Model/SalesVoucher"
);

const BranchBankAccount = require(
  "../../../model/SQL_Model/BranchBankAccount"
);

const generateVoucherPDF = require(
  "../../../utils/salesVoucherPdf"
);

const {

  check,
  id,
  text,
  todayIST,
  validDate,
  money,
  rupees,
  sql,
  getScope,
  generateVoucherNo,
  getBankDetails,
  requestHash,

} = require("../../../utils/salesVoucher");


// =====================================================
// COMMON API ERROR HANDLER
// =====================================================

function api(fn) {

  return async (req, res) => {

    try {

      const scope = getScope(req);

      res.set(
        "Cache-Control",
        "private, no-store"
      );

      return await fn(req, res, scope);

    } catch (error) {

      if (res.headersSent) return;

      if (
        error.name === "SequelizeUniqueConstraintError"
      ) {

        return res.status(409).json({

          success: false,

          message:
            "Duplicate voucher or transaction reference",

        });

      }

      if (!error.status) {

        console.error(
          "SALES FINANCE ERROR:",
          error.name,
          error.original?.code
        );

      }

      return res.status(
        error.status || 500
      ).json({

        success: false,

        message: error.status
          ? error.message
          : "Sales finance request failed",

      });

    }

  };

}


// =====================================================
// PAGINATION
// =====================================================

function pagination(req) {

  const page = id(
    req.query.page || 1
  );

  const limit = id(
    req.query.limit || 20
  );

  check(
    limit <= 100 && page <= 100000,
    "Pagination limit exceeded"
  );

  return {

    page,

    limit,

    offset: (page - 1) * limit,

  };

}


// =====================================================
// COMMON INVOICE QUERY
// =====================================================

const invoiceQuery = `

  SELECT

    i.id AS invoice_id,

    i.invoice_no,

    i.sales_order_id,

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
      i.created_at::date
    ) AS invoice_date,

    ROUND(
      i.total_amount::numeric,
      2
    ) AS invoice_amount,

    COALESCE(
      payment.received_amount,
      0
    ) AS received_amount,

    COALESCE(
      payment.approved_amount,
      0
    ) AS approved_amount,

    COALESCE(
      payment.pending_approval_amount,
      0
    ) AS pending_approval_amount,

    GREATEST(

      ROUND(i.total_amount::numeric, 2)

      - COALESCE(
          payment.received_amount,
          0
        ),

      0

    ) AS due_amount,

    CASE

      WHEN COALESCE(
        payment.received_amount,
        0
      ) >= ROUND(i.total_amount::numeric, 2)

        THEN 'fully_recorded'

      WHEN COALESCE(
        payment.received_amount,
        0
      ) > 0

        THEN 'partial'

      ELSE 'unpaid'

    END AS payment_status,

    (

      COALESCE(
        payment.received_amount,
        0
      ) < ROUND(i.total_amount::numeric, 2)

      AND i.status::text <> 'paid'

      AND (

        i.sales_order_id IS NULL

        OR so.status::text NOT IN (
          'cancelled',
          'on_hold'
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

  LEFT JOIN LATERAL (

    SELECT

      SUM(v.payment_amount)

        FILTER (

          WHERE v.status IN (
            'approved',
            'pending_approval'
          )

        ) AS received_amount,

      SUM(v.payment_amount)

        FILTER (

          WHERE v.status = 'approved'

        ) AS approved_amount,

      SUM(v.payment_amount)

        FILTER (

          WHERE v.status = 'pending_approval'

        ) AS pending_approval_amount

    FROM public.sales_vouchers v

    WHERE v.invoice_id = i.id

      AND v.branch_id = i.branch_id

      AND v.company_id = b.company_id

      AND v.client_id = i.client_id

  ) payment ON TRUE

  WHERE

    b.status::text = 'ACTIVE'

    AND c.client_type::text = 'CUSTOMER'

    AND i.status::text IN (
      'final',
      'paid'
    )

    AND i.total_amount > 0

    AND (

      to_jsonb(i)->>'workflow_state' IS NULL

      OR

      to_jsonb(i)->>'workflow_state' IN (
        'completed',
        'approved'
      )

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
// GET SINGLE INVOICE INTERNAL HELPER
// =====================================================

async function getInvoice(
  invoice_id,
  scope,
  transaction
) {

  const [invoice] = await sql(

    invoiceQuery + `

      AND i.id = :invoice_id

    `,

    {

      company_id: scope.company_id,

      branch_id: scope.branch_id,

      invoice_id,

    },

    transaction

  );

  check(
    invoice,
    "Approved sales invoice not found",
    404
  );

  return invoice;

}


// =====================================================
// 1. SALES FINANCE DASHBOARD
// =====================================================

exports.salesFinanceDashboard = api(

  async (req, res, scope) => {

    const {

      page,

      limit,

      offset,

    } = pagination(req);

    const tab = req.query.tab || "all";

    check(

      [
        "all",
        "received",
        "pending",
        "settled",
      ].includes(tab),

      "Invalid tab"

    );

    const search = text(
      req.query.search,
      "Search",
      100
    );

    const from = req.query.from
      ? validDate(req.query.from)
      : null;

    const to = req.query.to
      ? validDate(req.query.to)
      : null;

    check(
      !from || !to || from <= to,
      "Invalid date range"
    );

    const [result] = await sql(

      `

      WITH invoices AS (

        ${invoiceQuery}

      ),

      filtered AS (

        SELECT *

        FROM invoices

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
          :client_id IS NULL
          OR client_id = :client_id
        )

      ),

      selected AS (

        SELECT *

        FROM filtered

        WHERE

          :tab = 'all'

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

        FROM selected

        ORDER BY
          invoice_date DESC,
          invoice_id DESC

        LIMIT :limit

        OFFSET :offset

      )

      SELECT

        COUNT(*)::int AS total_invoices,

        COALESCE(
          SUM(invoice_amount),
          0
        ) AS total_invoice_amount,

        COALESCE(
          SUM(received_amount),
          0
        ) AS total_received,

        COALESCE(
          SUM(due_amount),
          0
        ) AS total_pending,

        COALESCE(
          SUM(approved_amount),
          0
        ) AS total_approved,

        COALESCE(
          SUM(pending_approval_amount),
          0
        ) AS pending_approval_amount,

        (
          SELECT COUNT(*)::int
          FROM selected
        ) AS total_records,

        (
          SELECT COALESCE(

            JSON_AGG(
              items
              ORDER BY
                invoice_date DESC,
                invoice_id DESC
            ),

            '[]'::json

          )

          FROM items

        ) AS records

      FROM filtered

      `,

      {

        company_id: scope.company_id,

        branch_id: scope.branch_id,

        client_id: req.query.client_id
          ? id(req.query.client_id)
          : null,

        search: search
          ? `%${search}%`
          : null,

        from,

        to,

        tab,

        limit,

        offset,

      }

    );

    return res.status(200).json({

      success: true,

      message: "Sales finance dashboard fetched",

      summary: {

        total_invoices: result.total_invoices,

        total_invoice_amount:
          result.total_invoice_amount,

        total_received:
          result.total_received,

        total_pending:
          result.total_pending,

        total_approved:
          result.total_approved,

        pending_approval_amount:
          result.pending_approval_amount,

      },

      pagination: {

        page,

        limit,

        total: result.total_records,

        total_pages: Math.ceil(
          result.total_records / limit
        ),

      },

      data: result.records,

    });

  }

);


// =====================================================
// 2. GET STORE BANK LIST
// =====================================================

exports.getBankList = api(

  async (req, res, scope) => {

    check(
      scope.branch_id,
      "Select branch_id"
    );

    const banks = await sql(

      `

      SELECT

        a.id,

        a.bank_name,

        a.account_holder_name,

        a.ifsc_code,

        a.branch_name,

        a.account_type,

        CONCAT(
          'XXXX',
          RIGHT(TRIM(a.account_number), 4)
        ) AS account_number

      FROM public.branch_bank_accounts a

      JOIN public.branches b

        ON b.id = a.branch_id

      WHERE a.branch_id = :branch_id

        AND b.status::text = 'ACTIVE'

        AND (
          :company_id IS NULL
          OR b.company_id = :company_id
        )

      ORDER BY a.bank_name ASC

      `,

      {

        branch_id: scope.branch_id,

        company_id: scope.company_id,

      }

    );

    return res.status(200).json({

      success: true,

      data: banks,

    });

  }

);


// =====================================================
// 3. CREATE VOUCHER FORM DETAILS
// =====================================================

exports.getVoucherForm = api(

  async (req, res, scope) => {

    const invoice_id = id(
      req.params.invoiceId
    );

    const invoice = await getInvoice(
      invoice_id,
      scope
    );

    const banks = await BranchBankAccount.findAll({

      where: {
        branch_id: invoice.branch_id,
      },

      attributes: [

        "id",

        "bank_name",

        "account_holder_name",

        "account_number",

        "ifsc_code",

        "branch_name",

        "account_type",

      ],

      order: [["bank_name", "ASC"]],

      raw: true,

    });

    const bank_list = banks.map((bank) => ({

      ...bank,

      account_number:
        "XXXX" +
        String(bank.account_number).trim().slice(-4),

    }));

    return res.status(200).json({

      success: true,

      message: "Voucher form details fetched",

      data: {

        voucher_type: "incoming",

        voucher_no: null,

        voucher_date: todayIST(),

        invoice_id: invoice.invoice_id,

        invoice_no: invoice.invoice_no,

        invoice_date: invoice.invoice_date,

        sales_order_id: invoice.sales_order_id,

        invoice_amount: invoice.invoice_amount,

        received_amount: invoice.received_amount,

        pending_amount: invoice.due_amount,

        payment_amount: invoice.due_amount,

        can_create_voucher:
          invoice.can_create_voucher,

        customer: {

          id: invoice.client_id,

          name: invoice.customer_name,

          code: invoice.client_code,

          address: invoice.customer_address,

          gstin: invoice.customer_gstin,

        },

        store: {

          id: invoice.branch_id,

          name: invoice.store_name,

          code: invoice.store_code,

        },

        company: {

          id: invoice.company_id,

          name: invoice.company_name,

          address: invoice.company_address,

          gstin: invoice.company_gstin,

          cin: invoice.company_cin,

        },

        banks: bank_list,

        payment_modes: [

          "cash",

          "bank_transfer",

          "upi",

          "cheque",

          "card",

          "other",

        ],

      },

    });

  }

);


// =====================================================
// 4. CREATE INCOMING VOUCHER
// =====================================================

exports.createSalesVoucher = api(

  async (req, res, scope) => {

    const invoice_id = id(
      req.params.invoiceId
    );

    const body = req.body || {};

    const payment_amount = rupees(
      money(body.payment_amount)
    );

    const payment_mode = body.payment_mode;

    const request_id = text(
      body.request_id,
      "Request ID",
      100,
      true
    );

    const narration = text(
      body.narration,
      "Narration",
      1000,
      true
    );

    const voucher_date = validDate(
      body.voucher_date || todayIST()
    );

    check(
      voucher_date <= todayIST(),
      "Future voucher date is not allowed"
    );

    check(

      [

        "cash",

        "bank_transfer",

        "upi",

        "cheque",

        "card",

        "other",

      ].includes(payment_mode),

      "Invalid payment mode"

    );

    const transaction_reference = text(
      body.transaction_reference,
      "Transaction reference",
      150
    );

    if (

      [
        "upi",
        "bank_transfer",
        "card",
      ].includes(payment_mode)

    ) {

      check(
        transaction_reference,
        "Transaction reference required"
      );

    }

    const cheque_no = text(
      body.cheque_no,
      "Cheque number",
      40
    );

    const cheque_date = body.cheque_date
      ? validDate(body.cheque_date)
      : null;

    if (payment_mode !== "cheque") {

      check(
        !cheque_no && !cheque_date,
        "Cheque details apply only to cheque payments"
      );

    }

    check(
      !cheque_date || cheque_date <= voucher_date,
      "Invalid cheque date"
    );

    const hash = requestHash({

      invoice_id,

      payment_amount,

      payment_mode,

      voucher_date,

      narration,

      transaction_reference,

      cheque_no,

      cheque_date,

      bank_account_id: body.bank_account_id ?? null,

      bank_name: body.bank_name ?? null,

      account_number: body.account_number ?? null,

      ifsc_code: body.ifsc_code ?? null,

    });

    const result = await sequelize.transaction(

      async (transaction) => {

        // LOCK INVOICE TO PREVENT OVERPAYMENT

        const [lockedInvoice] = await sql(

          `

          SELECT i.id

          FROM public.invoices i

          JOIN public.branches b
            ON b.id = i.branch_id

          WHERE i.id = :invoice_id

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

            invoice_id,

            branch_id: scope.branch_id,

            company_id: scope.company_id,

          },

          transaction

        );

        check(
          lockedInvoice,
          "Invoice not found",
          404
        );


        // FETCH LATEST INVOICE BALANCE

        const invoice = await getInvoice(

          invoice_id,

          scope,

          transaction

        );


        // CHECK DUPLICATE REQUEST

        const existing = await SalesVoucher.findOne({

          where: {

            branch_id: invoice.branch_id,

            request_id,

          },

          transaction,

        });

        if (existing) {

          check(

            existing.request_hash === hash &&

            existing.company_id === invoice.company_id,

            "Request ID already used with different details",

            409

          );

          return {

            replayed: true,

            voucher: existing,

            invoice,

          };

        }


        // VALIDATE PAYMENT

        check(

          invoice.can_create_voucher,

          "Invoice fully received or unavailable",

          409

        );

        check(

          voucher_date >= invoice.invoice_date,

          "Voucher date cannot be before invoice date"

        );

        check(

          money(payment_amount) <=
          money(invoice.due_amount, true),

          "Payment amount exceeds pending amount",

          409

        );


        // GET BANK DETAILS

        const bank = await getBankDetails(

          body,

          invoice.branch_id,

          transaction

        );


        // GENERATE VOUCHER NUMBER

        const voucherNumber = await generateVoucherNo(

          invoice.branch_id,

          voucher_date,

          transaction

        );


        // STORE PDF DETAILS

        const print_snapshot = {

          company: {

            name: invoice.company_name,

            address: invoice.company_address,

            cin: invoice.company_cin,

            gstin: invoice.company_gstin,

          },

          customer: {

            name: invoice.customer_name,

            code: invoice.client_code,

            address: invoice.customer_address,

            gstin: invoice.customer_gstin,

          },

          store: {

            name: invoice.store_name,

            code: invoice.store_code,

          },

          bank,

        };


        // CREATE VOUCHER

        const voucher = await SalesVoucher.create(

          {

            id: voucherNumber.id,

            voucher_no: voucherNumber.voucher_no,

            voucher_type: "incoming",

            voucher_date,

            company_id: invoice.company_id,

            branch_id: invoice.branch_id,

            client_id: invoice.client_id,

            sales_order_id: invoice.sales_order_id,

            invoice_id,

            invoice_no: invoice.invoice_no,

            invoice_date: invoice.invoice_date,

            invoice_amount: invoice.invoice_amount,

            payment_amount,

            payment_mode,

            ...bank,

            transaction_reference,

            cheque_no,

            cheque_date,

            narration,

            status: "pending_approval",

            created_by: scope.user_id,

            request_id,

            request_hash: hash,

            print_snapshot,

          },

          { transaction }

        );


        // GET UPDATED BALANCE

        const updatedInvoice = await getInvoice(

          invoice_id,

          scope,

          transaction

        );

        return {

          replayed: false,

          voucher,

          invoice: updatedInvoice,

        };

      }

    );

    const voucherData = result.voucher.toJSON();

    delete voucherData.request_hash;

    return res.status(
      result.replayed ? 200 : 201
    ).json({

      success: true,

      message: result.replayed
        ? "Voucher already created"
        : "Incoming voucher created successfully",

      data: {

        voucher: voucherData,

        invoice_amount:
          result.invoice.invoice_amount,

        received_amount:
          result.invoice.received_amount,

        pending_amount:
          result.invoice.due_amount,

        payment_status:
          result.invoice.payment_status,

        can_create_voucher:
          result.invoice.can_create_voucher,

      },

    });

  }

);


// =====================================================
// 5. GET ALL VOUCHERS / INVOICE WISE VOUCHERS
// =====================================================

exports.getSalesVouchers = api(

  async (req, res, scope) => {

    const {

      page,

      limit,

      offset,

    } = pagination(req);

    const where = {};

    if (scope.company_id) {

      where.company_id = scope.company_id;

    }

    if (scope.branch_id) {

      where.branch_id = scope.branch_id;

    }

    if (req.params.invoiceId) {

      where.invoice_id = id(
        req.params.invoiceId
      );

    }

    if (req.query.client_id) {

      where.client_id = id(
        req.query.client_id
      );

    }

    if (req.query.status) {

      check(

        [

          "approved",

          "pending_approval",

          "rejected",

        ].includes(req.query.status),

        "Invalid status"

      );

      where.status = req.query.status;

    }

    if (req.query.payment_mode) {

      where.payment_mode = text(
        req.query.payment_mode,
        "Payment mode",
        30
      );

    }

    if (req.query.search) {

      const search = text(
        req.query.search,
        "Search",
        100
      );

      where[Op.or] = [

        {
          voucher_no: {
            [Op.iLike]: `%${search}%`,
          },
        },

        {
          invoice_no: {
            [Op.iLike]: `%${search}%`,
          },
        },

        {
          bank_name: {
            [Op.iLike]: `%${search}%`,
          },
        },

      ];

    }

    if (req.query.from || req.query.to) {

      where.voucher_date = {};

      if (req.query.from) {

        where.voucher_date[Op.gte] =
          validDate(req.query.from);

      }

      if (req.query.to) {

        where.voucher_date[Op.lte] =
          validDate(req.query.to);

      }

    }

    const { count, rows } =
      await SalesVoucher.findAndCountAll({

        where,

        attributes: {
          exclude: ["request_hash"],
        },

        limit,

        offset,

        order: [

          ["voucher_date", "DESC"],

          ["id", "DESC"],

        ],

      });

    const data = rows.map((row) => {

      const voucher = row.toJSON();

      return {

        ...voucher,

        customer_name:
          voucher.print_snapshot?.customer?.name,

        store_name:
          voucher.print_snapshot?.store?.name,

        can_download_pdf:
          voucher.status === "approved",

      };

    });

    return res.status(200).json({

      success: true,

      pagination: {

        page,

        limit,

        total: count,

        total_pages: Math.ceil(count / limit),

      },

      data,

    });

  }

);


// =====================================================
// GET AUTHORIZED SINGLE VOUCHER
// =====================================================

async function findVoucher(voucherId, scope, transaction) {

  const where = {

    id: id(voucherId),

  };

  if (scope.company_id) {

    where.company_id = scope.company_id;

  }

  if (scope.branch_id) {

    where.branch_id = scope.branch_id;

  }

  const voucher = await SalesVoucher.findOne({

    where,

    attributes: {
      exclude: ["request_hash"],
    },

    transaction,

    ...(transaction
      ? { lock: transaction.LOCK.UPDATE }
      : {}),

  });

  check(
    voucher,
    "Voucher not found",
    404
  );

  return voucher;

}


// =====================================================
// 6. GET SINGLE VOUCHER
// =====================================================

exports.getSalesVoucherById = api(

  async (req, res, scope) => {

    const voucher = await findVoucher(
      req.params.id,
      scope
    );

    return res.status(200).json({

      success: true,

      data: voucher,

    });

  }

);


// =====================================================
// 7. APPROVE OR REJECT VOUCHER
// =====================================================

function reviewVoucher(approve) {

  return api(

    async (req, res, scope) => {

      check(
        scope.is_admin,
        "Super admin only",
        403
      );

      const reason = approve
        ? null
        : text(
            req.body?.reason,
            "Rejection reason",
            1000,
            true
          );

      const updatedVoucher =
        await sequelize.transaction(

          async (transaction) => {

            const voucher = await findVoucher(

              req.params.id,

              scope,

              transaction

            );

            check(

              voucher.status === "pending_approval",

              "Voucher already reviewed",

              409

            );

            if (approve) {

              await sql(

                `
                SELECT id
                FROM public.invoices
                WHERE id = :invoice_id
                FOR UPDATE
                `,

                {
                  invoice_id: voucher.invoice_id,
                },

                transaction

              );

              const invoice = await getInvoice(

                voucher.invoice_id,

                {

                  branch_id: voucher.branch_id,

                  company_id: voucher.company_id,

                },

                transaction

              );

              check(

                invoice.client_id === voucher.client_id &&

                money(invoice.invoice_amount) ===
                money(voucher.invoice_amount) &&

                money(invoice.received_amount, true) <=
                money(invoice.invoice_amount),

                "Invoice changed or payment exceeds balance",

                409

              );

              await voucher.update(

                {

                  status: "approved",

                  approved_by: scope.user_id,

                  approved_at: new Date(),

                },

                { transaction }

              );

            } else {

              await voucher.update(

                {

                  status: "rejected",

                  rejected_by: scope.user_id,

                  rejected_at: new Date(),

                  rejection_reason: reason,

                },

                { transaction }

              );

            }

            return voucher;

          }

        );

      return res.status(200).json({

        success: true,

        message: approve
          ? "Voucher approved successfully"
          : "Voucher rejected successfully",

        data: updatedVoucher,

      });

    }

  );

}


exports.approveSalesVoucher = reviewVoucher(true);

exports.rejectSalesVoucher = reviewVoucher(false);


// =====================================================
// 8. VOUCHER PDF
// =====================================================

exports.salesVoucherPDF = api(

  async (req, res, scope) => {

    const voucher = await findVoucher(

      req.params.id,

      scope

    );

    check(

      voucher.status === "approved",

      "Voucher PDF available after approval",

      409

    );

    return generateVoucherPDF(

      voucher.toJSON(),

      res,

      req.query.download === "1"

    );

  }

);
