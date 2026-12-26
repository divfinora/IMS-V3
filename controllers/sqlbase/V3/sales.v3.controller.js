const { Op } = require("sequelize");

const {
  sequelize,
  Client,
  Stock,
  Branch,
  Quotation,
  QuotationItem,
  Invoice,
  InvoiceItem,
  StockMovement,
  ClientLedger,
} = require("../../../model/SQL_Model");

const PDF = require("pdfkit");


function check(ok, message, status = 400) {
  if (!ok) {
    throw Object.assign(new Error(message), { status });
  }
}


function id(value) {
  check(
    ["number", "string"].includes(typeof value) &&
    /^[1-9]\d*$/.test(value) &&
    Number(value) <= 2147483647,
    "Invalid ID or quantity"
  );

  return Number(value);
}


const api = (fn) => async (req, res) => {
  try {
    await fn(req, res, req.user.branch_id);

  } catch (error) {
    const duplicate =
      error.name === "SequelizeUniqueConstraintError";

    if (!error.status) {
      console.error(
        "V3 Sales Error:",
        error.name,
        error.original?.code
      );
    }

    return res.status(
      error.status || (duplicate ? 409 : 500)
    ).json({
      error: error.status
        ? error.message
        : duplicate
        ? "Already exists"
        : "Sales request failed",
    });
  }
};


const fields = [
  "item",
  "item_code",
  "sku",
  "category",
  "sub_category",
  "brand",
  "model_no",
  "serial_no",
  "material_grade",
  "color",
  "insulation_sheath",
  "type",
  "conductor",
  "core_pair",
  "size",
  "voltage_grade",
  "standard_is",
  "bundle_size",
  "unit",
  "typical_application",
  "item_description",
  "specification",
  "hsn",
  "gst_percent",
  "batch_no",
];


// Get Quotation Items
exports.items = api(async (req, res, branch_id) => {
  const where = {
    branch_id,
    status: "GOOD",
    quantity: {
      [Op.gt]: 0,
    },
  };

  const search = String(req.query.search || "").trim();

  if (search) {
    where[Op.or] = [
      "item",
      "item_code",
      "sku",
      "brand",
    ].map((key) => ({
      [key]: {
        [Op.iLike]: `%${search}%`,
      },
    }));
  }

  if (req.query.category) {
    where.category = String(req.query.category);
  }

  const limit = Math.min(id(req.query.limit ?? 50), 100);
  const page = id(req.query.page ?? 1);

  const { rows, count } = await Stock.findAndCountAll({
    where,

    attributes: [
      "id",
      "quantity",
      "rate",
      ...fields,
    ],

    raw: true,

    order: [
      ["item", "ASC"],
      ["id", "ASC"],
    ],

    limit,
    offset: (page - 1) * limit,
  });

  return res.json({
    total: count,
    page,
    limit,

    data: rows.map((stock) => ({
      ...stock,
      stock_id: stock.id,
      product_name: stock.item,
      unit_price: stock.rate,
    })),
  });
});


function scaled(value) {
  check(
    ["string", "number"].includes(typeof value) &&
    /^\d{1,10}(\.\d{1,2})?$/.test(value),
    "Invalid rate or GST"
  );

  return Math.round(Number(value) * 100);
}


// Create Quotation
exports.createQuotation = api(
  async (req, res, branch_id) => {
    const body = req.body || {};

    const client_id = id(
      body.client_id ?? body.client?.id
    );

    check(
      body.gst_percent === undefined,
      "GST comes from Stock. Omit gst_percent"
    );

    check(
      !body.is_branch_transfer && !body.to_branch_id,
      "Customer quotations only"
    );

    check(
      Array.isArray(body.products) &&
      body.products.length &&
      body.products.length <= 200,
      "Send 1 to 200 products"
    );

    const ids = body.products.map((product) =>
      id(product?.stock_id)
    );

    check(
      new Set(ids).size === ids.length,
      "Combine duplicate stock IDs"
    );

    if (body.valid_till != null) {
      check(
        typeof body.valid_till === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(body.valid_till) &&
        Number.isFinite(Date.parse(body.valid_till)) &&
        new Date(body.valid_till)
          .toISOString()
          .slice(0, 10) === body.valid_till,
        "Invalid valid_till"
      );
    }

    check(
      Quotation.rawAttributes.v3_data &&
      Invoice.rawAttributes.v3_data,
      "Configure v3_data in both models",
      503
    );

    const quotation = await sequelize.transaction(
      async (transaction) => {

        const client = await Client.findOne({
          where: {
            id: client_id,
            branch_id,
            client_type: "CUSTOMER",
          },

          attributes: [
            "id",
            "name",
            "address",
            "gst_number",
            "phone",
            "email",
          ],

          transaction,
          raw: true,
        });

        check(
          client,
          "Client not found in your store",
          404
        );

        const branch = await Branch.findByPk(
          branch_id,
          {
            attributes: [
              "id",
              "name",
              "address",
              "state",
              "gst_number",
              "contact_number",
            ],

            raw: true,
            transaction,
          }
        );

        const stocks = await Stock.findAll({
          where: {
            id: ids,
            branch_id,
            status: "GOOD",
          },

          transaction,
          raw: true,
        });

        const byId = new Map(
          stocks.map((stock) => [stock.id, stock])
        );

        let total = 0;
        let tax = 0;

        const items = body.products.map((product, index) => {
          const stock = byId.get(ids[index]);

          check(
            stock,
            "Stock not found in your store",
            404
          );

          const quantity = id(product.quantity);

          check(
            quantity <= stock.quantity,
            "Insufficient stock for " + stock.item,
            409
          );

          const rate = scaled(
            product.unit_price ?? stock.rate
          );

          const gst = scaled(stock.gst_percent);

          const base = rate * quantity;

          check(
            gst <= 10000 &&
            Number.isSafeInteger(base) &&
            Number.isSafeInteger(base * gst),
            "Invalid tax or amount"
          );

          const fee = Number(
            (BigInt(base) * BigInt(gst) + 5000n) /
            10000n
          );

          total += base + fee;
          tax += fee;

          check(
            Number.isSafeInteger(total),
            "Total too large"
          );

          return {
            ...Object.fromEntries(
              fields.map((key) => [key, stock[key]])
            ),

            stock_id: stock.id,
            product_name: stock.item,
            quantity,
            unit_price: rate / 100,
            subtotal: base / 100,
            gst_amount: fee / 100,
            amount: (base + fee) / 100,
          };
        });

        const [rows] = await sequelize.query(
          "SELECT nextval('public.v3_qt_seq') AS n",
          { transaction }
        );

        const quotation_no =
          `V3-QT-${branch_id}-` +
          String(rows[0].n).padStart(4, "0");

        const qt = await Quotation.create(
          {
            quotation_no,
            client_id,
            branch_id,

            total_amount: total / 100,
            gst_amount: tax / 100,

            status: "pending",
            valid_till: body.valid_till ?? null,

            v3_data: {
              branch,
              client,
              items,

              created_by: req.user.id,

              subtotal: (total - tax) / 100,
              gst_amount: tax / 100,
              total: total / 100,
            },
          },
          { transaction }
        );

        await QuotationItem.bulkCreate(
          items.map((item) => ({
            ...item,
            quotation_id: qt.id,
          })),
          { transaction }
        );

        return qt;
      }
    );

    return res.status(201).json({
      quotation,
    });
  }
);


// Find Branch Document
async function getDoc(Model, req, transaction) {
  const doc = await Model.findOne({
    where: {
      id: id(req.params.id),

      branch_id: req.user.branch_id,

      v3_data: {
        [Op.ne]: null,
      },
    },

    transaction,
    lock: !!transaction,
  });

  check(
    doc?.v3_data,
    "Document not found in your store",
    404
  );

  return doc;
}


// Approve Quotation
exports.approveQuotation = api(async (req, res) => {
  const quotation = await sequelize.transaction(
    async (transaction) => {

      const qt = await getDoc(
        Quotation,
        req,
        transaction
      );

      check(
        qt.status === "pending",
        "Quotation is not pending",
        409
      );

      return qt.update(
        {
          status: "approved",
          approved_by: req.user.id,
          approved_at: new Date(),
        },
        { transaction }
      );
    }
  );

  return res.json({ quotation });
});


// Convert Quotation to Invoice
exports.convertInvoice = api(
  async (req, res, branch_id) => {

    const invoice = await sequelize.transaction(
      async (transaction) => {

        const qt = await getDoc(
          Quotation,
          req,
          transaction
        );

        const existing = await Invoice.findOne({
          where: {
            quotation_id: qt.id,
          },
          transaction,
        });

        if (existing) {
          check(
            existing.branch_id === branch_id &&
            existing.v3_data,
            "Invoice conflict",
            409
          );

          return existing;
        }

        check(
          qt.status === "approved",
          "Approve quotation first",
          409
        );

        const {
          items,
          total,
          gst_amount,
        } = qt.v3_data;

        const client_id = qt.client_id;

        check(
          await Client.count({
            where: {
              id: client_id,
              branch_id,
              client_type: "CUSTOMER",
            },
            transaction,
          }),
          "Client unavailable",
          409
        );

        const stocks = await Stock.findAll({
          where: {
            branch_id,
            status: "GOOD",
            id: items.map((item) => item.stock_id),
          },

          order: [["id", "ASC"]],
          transaction,
          lock: true,
        });

        const byId = new Map(
          stocks.map((stock) => [stock.id, stock])
        );

        const inv = await Invoice.create(
          {
            branch_id,
            client_id,

            quotation_id: qt.id,
            quotation_no: qt.quotation_no,

            invoice_no: `INV-${qt.quotation_no}`,

            total_amount: total,
            gst_amount,
            status: "final",

            v3_data: {
              ...qt.v3_data,
              invoiced_by: req.user.id,
            },
          },
          { transaction }
        );

        for (const item of items) {

          const stock = byId.get(item.stock_id);

          check(
            stock && stock.quantity >= item.quantity,
            "Stock unavailable for " + item.product_name,
            409
          );

          const quantity =
            stock.quantity - item.quantity;

          await stock.update(
            {
              quantity,
              value: quantity * stock.rate,
            },
            { transaction }
          );

          await StockMovement.create(
            {
              branch_id,
              stock_id: stock.id,
              client_id,

              invoice_id: inv.id,

              type: "SALE",
              quantity: item.quantity,

              created_by: req.user.id,

              reference_type: "INVOICE",
              reference_no: inv.invoice_no,
            },
            { transaction }
          );
        }

        await InvoiceItem.bulkCreate(
          items.map((item) => ({
            ...item,
            invoice_id: inv.id,
          })),
          { transaction }
        );

        await ClientLedger.create(
          {
            branch_id,
            client_id,
            type: "SALE",
            amount: total,
            invoice_no: inv.invoice_no,
          },
          { transaction }
        );

        await qt.update(
          {
            status: "invoiced",
          },
          { transaction }
        );

        return inv;
      }
    );

    return res.json({ invoice });
  }
);


// Quotation and Invoice PDF
function printDoc(doc, invoice) {
  const pdf = new PDF({
    size: "A4",
    margin: 38,
  });

  const data = doc.v3_data;

  const number = invoice
    ? doc.invoice_no
    : doc.quotation_no;

  const parts = [];

  const ready = new Promise((resolve, reject) => {
    pdf.on("data", (chunk) => parts.push(chunk));

    pdf.on("end", () => {
      resolve(Buffer.concat(parts));
    });

    pdf.on("error", reject);
  });

  const heading = () => {
    pdf.fillColor("#14365a")
      .font("Helvetica-Bold")
      .fontSize(16)
      .text(
        (invoice ? "INVOICE  " : "QUOTATION  ") +
        number
      );

    pdf.font("Helvetica")
      .fontSize(10)
      .text([
        data.branch.name,
        data.branch.address,
        data.branch.gst_number,
        data.branch.contact_number,
      ].filter(Boolean).join(" | "));

    pdf.text(
      "Date " +
      new Date(doc.created_at)
        .toISOString()
        .slice(0, 10) +
      (
        invoice
          ? "    QT " + doc.quotation_no
          : doc.valid_till
          ? "    Valid till " +
            new Date(doc.valid_till)
              .toISOString()
              .slice(0, 10)
          : ""
      )
    );

    pdf.moveDown()
      .text(
        "Bill to: " +
        [
          data.client.name,
          data.client.address,
          data.client.gst_number,
        ].filter(Boolean).join(" | ")
      )
      .moveDown();
  };

  heading();

  const properties = fields.filter(
    (key) =>
      !["item", "hsn", "unit", "gst_percent"].includes(key)
  );

  data.items.forEach((item, index) => {

    if (pdf.y > 670) {
      pdf.addPage();
      heading();
    }

    pdf.font("Helvetica-Bold")
      .fontSize(11)
      .fillColor("#14365a")
      .text(
        `${index + 1}. ${item.product_name}` +
        `    HSN ${item.hsn || "-"}`
      );

    const description = properties
      .filter((key) =>
        item[key] != null && item[key] !== ""
      )
      .map((key) =>
        key.replace(/_/g, " ") +
        ": " +
        (
          typeof item[key] === "object"
            ? JSON.stringify(item[key])
            : item[key]
        )
      )
      .join("  |  ");

    pdf.font("Helvetica")
      .fontSize(9)
      .fillColor("#475569")
      .text(description);

    pdf.fontSize(10)
      .fillColor("#111827")
      .text(
        `${item.quantity} ${item.unit || ""}` +
        ` x ${item.unit_price.toFixed(2)}` +
        `    Base ${item.subtotal.toFixed(2)}` +
        `    GST ${item.gst_percent}%` +
        `    ${item.gst_amount.toFixed(2)}` +
        `    INR ${item.amount.toFixed(2)}`
      )
      .moveDown();
  });

  if (pdf.y > 720) {
    pdf.addPage();
  }

  pdf.font("Helvetica-Bold")
    .fontSize(12)
    .fillColor("#14365a")
    .text(
      `Subtotal ${data.subtotal.toFixed(2)}` +
      `    GST ${data.gst_amount.toFixed(2)}` +
      `    Total INR ${data.total.toFixed(2)}`,
      {
        align: "right",
      }
    );

  pdf.end();

  return ready;
}


// Quotation and Invoice List, Details and PDF
for (const [name, Model] of [
  ["Quotation", Quotation],
  ["Invoice", Invoice],
]) {

  exports["list" + name + "s"] = api(
    async (req, res, branch_id) => {

      const data = await Model.findAll({
        where: {
          branch_id,

          v3_data: {
            [Op.ne]: null,
          },
        },

        attributes: {
          exclude: ["v3_data"],
        },

        order: [["id", "DESC"]],

        limit: 50,

        offset: (id(req.query.page ?? 1) - 1) * 50,
      });

      return res.json({ data });
    }
  );

  exports["get" + name] = api(
    async (req, res) => {
      const data = await getDoc(Model, req);

      return res.json({ data });
    }
  );

  exports[name.toLowerCase() + "Pdf"] = api(
    async (req, res) => {

      const doc = await getDoc(Model, req);

      const file = await printDoc(
        doc,
        Model === Invoice
      );

      return res.type("application/pdf").send(file);
    }
  );
}

/* =====================================================
   1. CREATE CUSTOMER
===================================================== */

exports.createClient = api(async (req, res, branch_id) => {

  branch_id = id(branch_id);

  const read = (key, max = 255) => {

    const value = req.body?.[key] ?? "";

    check(
      typeof value === "string" &&
      value.trim().length <= max,
      "Invalid " + key
    );

    return value.trim() || null;
  };

  const name =
    read("company_name") ||
    read("contact_person") ||
    read("name");

  check(
    name,
    "Company name or contact person is required"
  );

  const phone = read("phone");

  const email = read("email");

  const address = read("address", 2000);

  const po_number = read("po_number");

  const gst_number =
    read("gst_number", 15)?.toUpperCase() || null;


  const client = await sequelize.transaction(
    async (transaction) => {

      /* =============================================
         CHECK ACTIVE BRANCH
      ============================================= */

      const branch = await Branch.findOne({
        where: {
          id: branch_id,
          status: "ACTIVE",
        },

        transaction,
        lock: true,
      });

      check(
        branch,
        "Active store not found",
        403
      );


      /* =============================================
         AUTO GENERATE CLIENT CODE
      ============================================= */

      const [row] = await sequelize.query(
        `
        SELECT
          COALESCE(
            MAX(
              split_part(client_code, '-', 2)::bigint
            ),
            0
          ) + 1 AS n

        FROM public.clients

        WHERE branch_id = :branch_id
        AND client_code ~ :pattern
        `,
        {
          replacements: {
            branch_id,
            pattern: "^BR" + branch_id + "-[0-9]+$",
          },

          type: sequelize.QueryTypes.SELECT,

          transaction,
        }
      );

      const client_code =
        "BR" +
        branch_id +
        "-" +
        String(row.n).padStart(4, "0");


      /* =============================================
         CREATE CUSTOMER
      ============================================= */

      return Client.create(
        {
          name,
          phone,
          email,
          address,
          po_number,
          gst_number,
          branch_id,
          client_code,
          client_type: "CUSTOMER",
        },
        {
          transaction,
        }
      );
    }
  );


  return res.status(201).json({
    message: "Client created successfully",
    client,
  });

});


/* =====================================================
   2. GET ALL CUSTOMERS + SEARCH
===================================================== */

exports.listClients = api(async (req, res, branch_id) => {

  const where = {
    branch_id: id(branch_id),
    client_type: "CUSTOMER",
  };

  const search = String(
    req.query.search || ""
  ).trim();

  check(
    search.length <= 255,
    "Search too long"
  );


  /* =============================================
     SEARCH CUSTOMER
  ============================================= */

  if (search) {

    const keys = [
      "name",
      "phone",
      "email",
      "address",
      "client_code",
      "gst_number",
    ];

    where[Op.or] = keys.map((key) => ({
      [key]: {
        [Op.iLike]:
          "%" +
          search.replace(/[\\%_]/g, "\\$&") +
          "%",
      },
    }));
  }


  /* =============================================
     FETCH CUSTOMERS
  ============================================= */

  const clients = await Client.findAll({

    where,

    attributes: [
      "id",
      "client_code",
      "name",
      "phone",
      "email",
      "address",
      "gst_number",
      "po_number",
      "credit_limit",
      "branch_id",
      "created_at",
      "updated_at",

      [
        sequelize.col("branch.name"),
        "branch_name",
      ],
    ],

    include: [
      {
        model: Branch,
        as: "branch",
        attributes: [],
      },
    ],

    order: [["id", "DESC"]],

    raw: true,
  });


  return res.status(200).json({
    total: clients.length,
    clients,
  });

});