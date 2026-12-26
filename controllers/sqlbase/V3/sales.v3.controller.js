const { Op, QueryTypes } = require("sequelize");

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
/* =====================================================
   APPROVE QUOTATION + AUTO CREATE SALES ORDER
===================================================== */

exports.approveQuotation = api(
  async (req, res, branch_id) => {

    const result = await sequelize.transaction(
      async (transaction) => {

        const qt = await getDoc(
          Quotation,
          req,
          transaction
        );


        check(
          ["pending", "approved"].includes(qt.status),
          "Quotation cannot be approved",
          409
        );


        // Check existing Sales Order

        const [existingSO] = await sequelize.query(
          `
          SELECT *

          FROM public.v3_sales_orders

          WHERE quotation_id = :quotation_id

          AND branch_id = :branch_id

          LIMIT 1
          `,
          {
            replacements: {
              quotation_id: qt.id,
              branch_id,
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        if (existingSO) {

          check(
            qt.status === "approved",
            "Quotation and sales order status conflict",
            409
          );

          return {
            quotation: qt,
            sales_order: existingSO,
            created: false,
          };
        }


        // Validate quotation items

        const data = qt.v3_data;

        check(
          data &&
          Array.isArray(data.items) &&
          data.items.length > 0,
          "Quotation items not found"
        );


        // Check customer

        const client = await Client.findOne({

          where: {
            id: qt.client_id,
            branch_id,
            client_type: "CUSTOMER",
          },

          transaction,
        });


        check(
          client,
          "Customer not found",
          404
        );


        // Approve quotation

        if (qt.status === "pending") {

          await qt.update(
            {
              status: "approved",
              approved_by: req.user.id,
              approved_at: new Date(),
            },
            {
              transaction,
            }
          );
        }


        // Generate Sales Order Number

        const [sequence] = await sequelize.query(
          `
          SELECT nextval(
            'public.v3_so_seq'
          ) AS number
          `,
          {
            type: QueryTypes.SELECT,
            transaction,
          }
        );


        const so_number =
          `SO-${branch_id}-` +
          String(sequence.number).padStart(4, "0");


        // Create Sales Order

        const [salesOrder] = await sequelize.query(
          `
          INSERT INTO public.v3_sales_orders (

            so_number,
            quotation_id,
            client_id,
            branch_id,

            customer_po_number,

            billing_address,
            shipping_address,

            subtotal,
            gst_amount,
            total_amount,

            status,
            created_by

          )

          VALUES (

            :so_number,
            :quotation_id,
            :client_id,
            :branch_id,

            :customer_po_number,

            :billing_address,
            :shipping_address,

            :subtotal,
            :gst_amount,
            :total_amount,

            'pending',
            :created_by

          )

          RETURNING *
          `,
          {
            replacements: {

              so_number,

              quotation_id: qt.id,

              client_id: qt.client_id,

              branch_id,

              customer_po_number:
                client.po_number || null,

              billing_address:
                data.client?.address ||
                client.address ||
                null,

              shipping_address:
                data.client?.address ||
                client.address ||
                null,

              subtotal: data.subtotal,

              gst_amount: data.gst_amount,

              total_amount: data.total,

              created_by: req.user.id,
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        // Copy all quotation items into Sales Order

        for (const item of data.items) {

          await sequelize.query(
            `
            INSERT INTO public.v3_sales_order_items (

              sales_order_id,
              stock_id,

              category,
              sub_category,
              product_name,

              item_code,
              sku,
              model_no,

              material_grade,
              color,
              insulation_sheath,

              type,
              conductor,
              core_pair,

              size,
              voltage_grade,
              standard_is,

              bundle_size,
              unit,
              typical_application,

              brand,
              hsn,
              item_description,

              serial_no,
              batch_no,
              specification,

              ordered_quantity,

              unit_price,
              gst_percent,
              gst_amount,

              subtotal,
              total_amount

            )

            VALUES (

              :sales_order_id,
              :stock_id,

              :category,
              :sub_category,
              :product_name,

              :item_code,
              :sku,
              :model_no,

              :material_grade,
              :color,
              :insulation_sheath,

              :type,
              :conductor,
              :core_pair,

              :size,
              :voltage_grade,
              :standard_is,

              :bundle_size,
              :unit,
              :typical_application,

              :brand,
              :hsn,
              :item_description,

              :serial_no,
              :batch_no,
              CAST(:specification AS JSONB),

              :ordered_quantity,

              :unit_price,
              :gst_percent,
              :gst_amount,

              :subtotal,
              :total_amount

            )
            `,
            {
              replacements: {

                sales_order_id: salesOrder.id,

                stock_id: item.stock_id,

                category: item.category ?? null,

                sub_category:
                  item.sub_category ?? null,

                product_name: item.product_name,

                item_code: item.item_code ?? null,

                sku: item.sku ?? null,

                model_no: item.model_no ?? null,

                material_grade:
                  item.material_grade ?? null,

                color: item.color ?? null,

                insulation_sheath:
                  item.insulation_sheath ?? null,

                type: item.type ?? null,

                conductor: item.conductor ?? null,

                core_pair: item.core_pair ?? null,

                size: item.size ?? null,

                voltage_grade:
                  item.voltage_grade ?? null,

                standard_is:
                  item.standard_is ?? null,

                bundle_size:
                  item.bundle_size ?? null,

                unit: item.unit ?? null,

                typical_application:
                  item.typical_application ?? null,

                brand: item.brand ?? null,

                hsn: item.hsn ?? null,

                item_description:
                  item.item_description ?? null,

                serial_no:
                  item.serial_no ?? null,

                batch_no:
                  item.batch_no ?? null,

                specification:
                  JSON.stringify(
                    item.specification ?? {}
                  ),

                ordered_quantity: item.quantity,

                unit_price: item.unit_price,

                gst_percent: item.gst_percent,

                gst_amount: item.gst_amount,

                subtotal: item.subtotal,

                total_amount: item.amount,
              },

              transaction,
            }
          );
        }


        return {
          quotation: qt,
          sales_order: salesOrder,
          created: true,
        };

      }
    );


    return res.status(200).json({

      success: true,

      message: result.created
        ? "Quotation approved and sales order created"
        : "Sales order already exists",

      ...result,

    });

  }
);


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

/* =====================================================
   SINGLE SALES ORDER DETAILS
===================================================== */

exports.getSingleSalesOrder = api(
  async (req, res, branch_id) => {

    const sales_order_id = id(req.params.id);


    const [order] = await sequelize.query(
      `
      SELECT

        so.*,

        c.name AS customer_name,

        c.phone AS customer_phone,

        c.email AS customer_email,

        c.client_code,

        c.gst_number,

        q.quotation_no

      FROM public.v3_sales_orders so

      JOIN public.clients c

        ON c.id = so.client_id

        AND c.branch_id = so.branch_id

      JOIN public.quotations q

        ON q.id = so.quotation_id

        AND q.branch_id = so.branch_id

      WHERE so.id = :sales_order_id

      AND so.branch_id = :branch_id
      `,
      {
        replacements: {
          sales_order_id,
          branch_id,
        },

        type: QueryTypes.SELECT,
      }
    );


    check(
      order,
      "Sales order not found",
      404
    );


    const items = await sequelize.query(
      `
      SELECT *

      FROM public.v3_sales_order_items

      WHERE sales_order_id = :sales_order_id

      ORDER BY id ASC
      `,
      {
        replacements: {
          sales_order_id,
        },

        type: QueryTypes.SELECT,
      }
    );


    const packing_lists = await sequelize.query(
      `
      SELECT *

      FROM public.v3_packing_lists

      WHERE sales_order_id = :sales_order_id

      AND branch_id = :branch_id

      ORDER BY id DESC
      `,
      {
        replacements: {
          sales_order_id,
          branch_id,
        },

        type: QueryTypes.SELECT,
      }
    );


    const delivery_challans = await sequelize.query(
      `
      SELECT *

      FROM public.v3_delivery_challans

      WHERE sales_order_id = :sales_order_id

      AND branch_id = :branch_id

      ORDER BY id DESC
      `,
      {
        replacements: {
          sales_order_id,
          branch_id,
        },

        type: QueryTypes.SELECT,
      }
    );


    return res.status(200).json({

      success: true,

      sales_order: {

        ...order,

        completed: [
          "dispatched",
          "invoiced",
        ].includes(order.status),

        items,

        packing_lists,

        delivery_challans,

      },

    });

  }
);

/* =====================================================
   SALES ORDER ACTIONS

   confirm
   hold
   resume
   cancel
===================================================== */

exports.updateSalesOrderStatus = api(
  async (req, res, branch_id) => {

    const sales_order_id = id(req.params.id);

    const action = String(
      req.params.action
    ).toLowerCase();

    const body = req.body || {};

    const allowedActions = [
      "confirm",
      "hold",
      "resume",
      "cancel",
    ];


    check(
      allowedActions.includes(action),
      "Invalid sales order action"
    );


    const result = await sequelize.transaction(
      async (transaction) => {

        const [order] = await sequelize.query(
          `
          SELECT *

          FROM public.v3_sales_orders

          WHERE id = :sales_order_id

          AND branch_id = :branch_id

          FOR UPDATE
          `,
          {
            replacements: {
              sales_order_id,
              branch_id,
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        check(
          order,
          "Sales order not found",
          404
        );


        let query;

        const replacements = {

          sales_order_id,

          branch_id,

          user_id: req.user.id,

        };


        // =============================================
        // CONFIRM SALES ORDER
        // =============================================

        if (action === "confirm") {

          check(
            order.status === "pending",
            "Only pending orders can be confirmed",
            409
          );


          query = `
            UPDATE public.v3_sales_orders

            SET

              status = 'confirmed',

              confirmed_by = :user_id,

              confirmed_at = NOW(),

              customer_po_number =
                COALESCE(
                  :customer_po_number,
                  customer_po_number
                ),

              shipping_address =
                COALESCE(
                  :shipping_address,
                  shipping_address
                ),

              billing_address =
                COALESCE(
                  :billing_address,
                  billing_address
                ),

              payment_terms =
                COALESCE(
                  :payment_terms,
                  payment_terms
                ),

              place_of_supply =
                COALESCE(
                  :place_of_supply,
                  place_of_supply
                ),

              expected_delivery_date =
                COALESCE(
                  :expected_delivery_date,
                  expected_delivery_date
                ),

              remarks =
                COALESCE(
                  :remarks,
                  remarks
                ),

              updated_at = NOW()

            WHERE id = :sales_order_id

            AND branch_id = :branch_id

            RETURNING *
          `;


          Object.assign(replacements, {

            customer_po_number:
              body.customer_po_number || null,

            shipping_address:
              body.shipping_address || null,

            billing_address:
              body.billing_address || null,

            payment_terms:
              body.payment_terms || null,

            place_of_supply:
              body.place_of_supply || null,

            expected_delivery_date:
              body.expected_delivery_date || null,

            remarks:
              body.remarks || null,

          });

        }


        // =============================================
        // HOLD SALES ORDER
        // =============================================

        if (action === "hold") {

          check(
            [
              "pending",
              "confirmed",
              "partially_packed",
              "packed",
              "partially_dispatched",
            ].includes(order.status),

            "Cannot hold this sales order",
            409
          );


          check(
            typeof body.hold_reason === "string" &&
            body.hold_reason.trim(),

            "Hold reason is required"
          );


          query = `
            UPDATE public.v3_sales_orders

            SET

              previous_status = status,

              status = 'on_hold',

              hold_reason = :hold_reason,

              updated_at = NOW()

            WHERE id = :sales_order_id

            AND branch_id = :branch_id

            RETURNING *
          `;


          replacements.hold_reason =
            body.hold_reason.trim();

        }


        // =============================================
        // RESUME SALES ORDER
        // =============================================

        if (action === "resume") {

          check(
            order.status === "on_hold" &&
            order.previous_status,

            "Sales order is not on hold",
            409
          );


          query = `
            UPDATE public.v3_sales_orders

            SET

              status = previous_status,

              previous_status = NULL,

              hold_reason = NULL,

              updated_at = NOW()

            WHERE id = :sales_order_id

            AND branch_id = :branch_id

            RETURNING *
          `;

        }


        // =============================================
        // CANCEL SALES ORDER
        // =============================================

        if (action === "cancel") {

          check(
            [
              "pending",
              "confirmed",
              "on_hold",
              "partially_packed",
              "packed",
            ].includes(order.status),

            "Sales order cannot be cancelled",
            409
          );


          check(
            typeof body.cancellation_reason === "string" &&
            body.cancellation_reason.trim(),

            "Cancellation reason required"
          );


          const [dispatched] = await sequelize.query(
            `
            SELECT id

            FROM public.v3_sales_order_items

            WHERE sales_order_id = :sales_order_id

            AND dispatched_quantity > 0

            LIMIT 1
            `,
            {
              replacements: {
                sales_order_id,
              },

              type: QueryTypes.SELECT,

              transaction,
            }
          );


          check(
            !dispatched,
            "Cannot cancel after dispatch",
            409
          );


          await sequelize.query(
            `
            UPDATE public.v3_packing_lists

            SET

              status = 'cancelled',

              updated_at = NOW()

            WHERE sales_order_id = :sales_order_id

            AND branch_id = :branch_id

            AND status = 'packed'
            `,
            {
              replacements: {
                sales_order_id,
                branch_id,
              },

              transaction,
            }
          );


          await sequelize.query(
            `
            UPDATE public.v3_sales_order_items

            SET

              packed_quantity = 0,

              cancelled_quantity = ordered_quantity,

              updated_at = NOW()

            WHERE sales_order_id = :sales_order_id
            `,
            {
              replacements: {
                sales_order_id,
              },

              transaction,
            }
          );


          query = `
            UPDATE public.v3_sales_orders

            SET

              status = 'cancelled',

              cancellation_reason =
                :cancellation_reason,

              previous_status = NULL,

              hold_reason = NULL,

              updated_at = NOW()

            WHERE id = :sales_order_id

            AND branch_id = :branch_id

            RETURNING *
          `;


          replacements.cancellation_reason =
            body.cancellation_reason.trim();

        }


        const [updatedOrder] =
          await sequelize.query(
            query,
            {
              replacements,

              type: QueryTypes.SELECT,

              transaction,
            }
          );


        return updatedOrder;

      }
    );


    return res.status(200).json({

      success: true,

      message: "Sales order updated successfully",

      sales_order: result,

    });

  }
);

/* =====================================================
   CREATE PACKING LIST
===================================================== */

exports.createPackingList = api(
  async (req, res, branch_id) => {

    const sales_order_id = id(req.params.id);

    const {
      items,
      request_id,
      total_packages = 1,
      remarks,
    } = req.body || {};


    check(
      typeof request_id === "string" &&
      request_id.trim() &&
      request_id.length <= 100,

      "Valid request_id required"
    );


    check(
      Array.isArray(items) &&
      items.length > 0 &&
      items.length <= 500,

      "Packing items required"
    );


    const packageCount = id(total_packages);


    const result = await sequelize.transaction(
      async (transaction) => {

        // Lock Sales Order

        const [order] = await sequelize.query(
          `
          SELECT *

          FROM public.v3_sales_orders

          WHERE id = :sales_order_id

          AND branch_id = :branch_id

          FOR UPDATE
          `,
          {
            replacements: {
              sales_order_id,
              branch_id,
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        check(
          order,
          "Sales order not found",
          404
        );


        check(
          [
            "confirmed",
            "partially_packed",
            "partially_dispatched",
          ].includes(order.status),

          "Sales order unavailable for packing",
          409
        );


        // Duplicate packing prevention

        const [existing] = await sequelize.query(
          `
          SELECT id

          FROM public.v3_packing_lists

          WHERE sales_order_id = :sales_order_id

          AND request_id = :request_id
          `,
          {
            replacements: {

              sales_order_id,

              request_id: request_id.trim(),
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        check(
          !existing,
          "Packing request already exists",
          409
        );


        // Generate Packing Number

        const [sequence] = await sequelize.query(
          `
          SELECT nextval(
            'public.v3_packing_seq'
          ) AS number
          `,
          {
            type: QueryTypes.SELECT,
            transaction,
          }
        );


        const packing_number =
          `PL-${branch_id}-` +
          String(sequence.number).padStart(4, "0");


        // Create Packing List

        const [packing] = await sequelize.query(
          `
          INSERT INTO public.v3_packing_lists (

            packing_number,

            sales_order_id,

            branch_id,

            client_id,

            total_packages,

            packed_by,

            remarks,

            request_id,

            status

          )

          VALUES (

            :packing_number,

            :sales_order_id,

            :branch_id,

            :client_id,

            :total_packages,

            :packed_by,

            :remarks,

            :request_id,

            'packed'

          )

          RETURNING *
          `,
          {
            replacements: {

              packing_number,

              sales_order_id,

              branch_id,

              client_id: order.client_id,

              total_packages: packageCount,

              packed_by: req.user.id,

              remarks: remarks || null,

              request_id: request_id.trim(),
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        const packedItems = [];


        // Process each packing item

        for (const item of items) {

          const stock_id = id(item?.stock_id);

          const quantity = id(item?.quantity);


          const [product] = await sequelize.query(
            `
            SELECT *

            FROM public.v3_sales_order_items

            WHERE sales_order_id = :sales_order_id

            AND stock_id = :stock_id

            FOR UPDATE
            `,
            {
              replacements: {

                sales_order_id,

                stock_id,
              },

              type: QueryTypes.SELECT,

              transaction,
            }
          );


          check(
            product,
            "Product not found in sales order",
            404
          );


          check(
            quantity <=
              Number(product.pending_packing_quantity),

            "Only " +
              product.pending_packing_quantity +
              " quantity remaining for " +
              product.product_name,

            409
          );


          // Create packing item

          const [packedItem] =
            await sequelize.query(
              `
              INSERT INTO public.v3_packing_list_items (

                packing_list_id,

                sales_order_item_id,

                stock_id,

                product_name,

                package_number,

                batch_no,

                serial_no,

                quantity,

                unit

              )

              VALUES (

                :packing_list_id,

                :sales_order_item_id,

                :stock_id,

                :product_name,

                :package_number,

                :batch_no,

                :serial_no,

                :quantity,

                :unit

              )

              RETURNING *
              `,
              {
                replacements: {

                  packing_list_id: packing.id,

                  sales_order_item_id: product.id,

                  stock_id,

                  product_name:
                    product.product_name,

                  package_number:
                    item.package_number || null,

                  batch_no:
                    item.batch_no ||
                    product.batch_no ||
                    null,

                  serial_no:
                    product.serial_no || null,

                  quantity,

                  unit: product.unit || null,

                },

                type: QueryTypes.SELECT,

                transaction,
              }
            );


          // Update Sales Order packed quantity

          await sequelize.query(
            `
            UPDATE public.v3_sales_order_items

            SET

              packed_quantity =
                packed_quantity + :quantity,

              updated_at = NOW()

            WHERE id = :item_id
            `,
            {
              replacements: {

                quantity,

                item_id: product.id,
              },

              transaction,
            }
          );


          packedItems.push(packedItem);

        }


        // Check remaining packing quantity

        const [summary] = await sequelize.query(
          `
          SELECT

            COUNT(*) FILTER (
              WHERE pending_packing_quantity > 0
            ) AS pending_items,

            COUNT(*) FILTER (
              WHERE dispatched_quantity > 0
            ) AS dispatched_items

          FROM public.v3_sales_order_items

          WHERE sales_order_id = :sales_order_id
          `,
          {
            replacements: {
              sales_order_id,
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        let status;

        if (Number(summary.dispatched_items) > 0) {

          status = "partially_dispatched";

        } else if (Number(summary.pending_items) === 0) {

          status = "packed";

        } else {

          status = "partially_packed";

        }


        // Update SO Status Automatically

        const [updatedOrder] = await sequelize.query(
          `
          UPDATE public.v3_sales_orders

          SET

            status = :status,

            updated_at = NOW()

          WHERE id = :sales_order_id

          AND branch_id = :branch_id

          RETURNING *
          `,
          {
            replacements: {

              status,

              sales_order_id,

              branch_id,
            },

            type: QueryTypes.SELECT,

            transaction,
          }
        );


        return {

          packing_list: packing,

          items: packedItems,

          sales_order: updatedOrder,

        };

      }
    );


    return res.status(201).json({

      success: true,

      message: "Packing list created successfully",

      ...result,

    });

  }
);

/* =====================================================
   GET PACKING LISTS
===================================================== */

exports.getPackingLists = api(
  async (req, res, branch_id) => {

    const sales_order_id = id(req.params.id);


    const packingLists = await sequelize.query(
      `
      SELECT

        pl.*,

        so.so_number,

        c.name AS customer_name,

        COALESCE(

          jsonb_agg(

            to_jsonb(pli)

            ORDER BY pli.id

          ) FILTER (

            WHERE pli.id IS NOT NULL

          ),

          '[]'::jsonb

        ) AS items

      FROM public.v3_packing_lists pl

      JOIN public.v3_sales_orders so

        ON so.id = pl.sales_order_id

        AND so.branch_id = pl.branch_id

      JOIN public.clients c

        ON c.id = pl.client_id

        AND c.branch_id = pl.branch_id

      LEFT JOIN public.v3_packing_list_items pli

        ON pli.packing_list_id = pl.id

      WHERE pl.sales_order_id = :sales_order_id

      AND pl.branch_id = :branch_id

      GROUP BY

        pl.id,

        so.so_number,

        c.name

      ORDER BY pl.id DESC
      `,
      {
        replacements: {

          sales_order_id,

          branch_id,
        },

        type: QueryTypes.SELECT,
      }
    );


    return res.status(200).json({

      success: true,

      total: packingLists.length,

      packing_lists: packingLists,

    });

  }
);

/* =====================================================
   GET ALL SALES ORDERS
   SEARCH + FILTER + PAGINATION
===================================================== */

exports.getSalesOrders = api(
  async (req, res, branch_id) => {

    const status = req.query.status || null;

    const search = String(
      req.query.search || ""
    ).trim();

    const page = id(req.query.page || 1);

    const limit = Math.min(
      id(req.query.limit || 20),
      100
    );

    const offset = (page - 1) * limit;


    // Allowed Sales Order Status

    const allowedStatuses = [
      "pending",
      "confirmed",
      "on_hold",
      "partially_packed",
      "packed",
      "partially_dispatched",
      "dispatched",
      "completed",
      "invoiced",
      "cancelled",
    ];


    if (status) {

      check(
        allowedStatuses.includes(status),
        "Invalid sales order status"
      );

    }


    // Fetch Sales Orders

    const orders = await sequelize.query(
      `
      SELECT

        so.*,

        c.name AS customer_name,

        c.phone AS customer_phone,

        c.email AS customer_email,

        c.client_code,

        c.gst_number,

        q.quotation_no,


        CASE

          WHEN so.status IN (
            'dispatched',
            'invoiced'
          )

          THEN TRUE

          ELSE FALSE

        END AS completed,


        (
          SELECT COUNT(*)

          FROM public.v3_sales_order_items i

          WHERE i.sales_order_id = so.id

        ) AS total_products,


        (
          SELECT COUNT(*)

          FROM public.v3_sales_order_items i

          WHERE i.sales_order_id = so.id

          AND i.pending_packing_quantity > 0

        ) AS pending_packing_items,


        (
          SELECT COUNT(*)

          FROM public.v3_sales_order_items i

          WHERE i.sales_order_id = so.id

          AND i.pending_dispatch_quantity > 0

        ) AS pending_dispatch_items,


        (
          SELECT COUNT(*)

          FROM public.v3_packing_lists p

          WHERE p.sales_order_id = so.id

          AND p.status != 'cancelled'

        ) AS total_packing_lists,


        (
          SELECT COUNT(*)

          FROM public.v3_delivery_challans d

          WHERE d.sales_order_id = so.id

        ) AS total_delivery_challans,


        COUNT(*) OVER() AS total_records


      FROM public.v3_sales_orders so


      JOIN public.clients c

        ON c.id = so.client_id

        AND c.branch_id = so.branch_id


      JOIN public.quotations q

        ON q.id = so.quotation_id

        AND q.branch_id = so.branch_id


      WHERE so.branch_id = :branch_id


      AND (

        :status IS NULL

        OR so.status = :status

        OR (

          :status = 'completed'

          AND so.status IN (
            'dispatched',
            'invoiced'
          )

        )

      )


      AND (

        so.so_number ILIKE :search

        OR c.name ILIKE :search

        OR c.phone ILIKE :search

        OR c.client_code ILIKE :search

        OR q.quotation_no ILIKE :search

        OR so.customer_po_number ILIKE :search

      )


      ORDER BY so.id DESC

      LIMIT :limit

      OFFSET :offset
      `,
      {
        replacements: {

          branch_id,

          status,

          search: "%" + search + "%",

          limit,

          offset,

        },

        type: sequelize.QueryTypes.SELECT,

      }
    );


    // Pagination

    const total = Number(
      orders[0]?.total_records || 0
    );


    return res.status(200).json({

      success: true,

      message: "Sales orders fetched successfully",

      pagination: {

        total,

        page,

        limit,

        totalPages: Math.ceil(total / limit),

      },

      orders,

    });

  }
);