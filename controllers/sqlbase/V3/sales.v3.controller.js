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
const { generateDCPDF } = require(
  "../../../utils/deliveryChallan.pdf"
);

const generateSOPDF = require(
  "../../../utils/generateSOPDF"
);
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
    "Invalid ID or quantity"
  );

  return Number(value);

}


function scaled(value) {

  check(
    ["string", "number"].includes(typeof value) &&
    /^\d{1,10}(\.\d{1,2})?$/.test(String(value)),
    "Invalid rate or GST"
  );

  return Math.round(Number(value) * 100);

}



// =====================================================
// CLEAN SALES ORDER RESPONSE
// =====================================================

function cleanSalesOrder(order) {

  if (!order) return null;

  const {
    so_pdf,
    ...data
  } = order;

  const pdfGenerated = Boolean(
    order.so_pdf_generated_at
  );

  return {
    ...data,

    pdf_generated: pdfGenerated,

    pdf_url: pdfGenerated
      ? `/sql/v3/sales/sales-orders/${order.id}/pdf`
      : null,
  };
}
// =====================================================
// COMMON API ERROR HANDLER
// =====================================================

const api = (fn) => async (req, res) => {

  try {

    check(req.user, "Authentication required", 401);

    await fn(req, res, req.user.branch_id);

  } catch (error) {

    const duplicate =
      error.name === "SequelizeUniqueConstraintError";

    if (!error.status) {

      console.error(
        "V3 Sales Error:",
        error.name,
        error.original?.code,
        error.message
      );

    }

    if (res.headersSent) return;

    return res.status(
      error.status || (duplicate ? 409 : 500)
    ).json({

      success: false,

      error: error.status
        ? error.message
        : duplicate
        ? "Already exists"
        : "Sales request failed",

    });

  }

};


// =====================================================
// COMMON SQL QUERY
// =====================================================

const docQuery = (
  sql,
  replacements = {},
  transaction
) => {

  return sequelize.query(sql, {

    replacements,

    transaction,

    type: QueryTypes.SELECT,

  });

};


// =====================================================
// STOCK PRODUCT FIELDS
// =====================================================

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


// =====================================================
// 1. GET STOCK ITEMS FOR QUOTATION
// =====================================================

exports.items = api(async (req, res, branch_id) => {

  branch_id = id(branch_id);

  const where = {

    branch_id,

    status: "GOOD",

    quantity: {
      [Op.gt]: 0,
    },

  };

  const search = String(
    req.query.search || ""
  ).trim();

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

  const limit = Math.min(
    id(req.query.limit ?? 50),
    100
  );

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

  return res.status(200).json({

    success: true,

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


// =====================================================
// 2. CREATE CUSTOMER
// =====================================================

exports.createClient = api(
  async (req, res, branch_id) => {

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
      "Company name or contact person required"
    );

    const phone = read("phone");

    const email = read("email");

    const address = read("address", 2000);

    const po_number = read("po_number");

    const gst_number =
      read("gst_number", 15)?.toUpperCase() || null;


    const client = await sequelize.transaction(
      async (transaction) => {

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


        const [row] = await docQuery(
          `
          SELECT

            COALESCE(
              MAX(
                split_part(
                  client_code,
                  '-',
                  2
                )::bigint
              ),
              0
            ) + 1 AS n

          FROM public.clients

          WHERE branch_id = :branch_id

          AND client_code ~ :pattern
          `,
          {
            branch_id,
            pattern: "^BR" + branch_id + "-[0-9]+$",
          },
          transaction
        );


        const client_code =
          "BR" +
          branch_id +
          "-" +
          String(row.n).padStart(4, "0");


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

          { transaction }

        );

      }
    );


    return res.status(201).json({

      success: true,

      message: "Client created successfully",

      client,

    });

  }
);


// =====================================================
// 3. GET ALL CUSTOMERS
// =====================================================

exports.listClients = api(
  async (req, res, branch_id) => {

    const where = {

      branch_id: id(branch_id),

      client_type: "CUSTOMER",

    };

    const search = String(
      req.query.search || ""
    ).trim();

    check(search.length <= 255, "Search too long");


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

      success: true,

      total: clients.length,

      clients,

    });

  }
);


// =====================================================
// 4. CREATE QUOTATION
// =====================================================

exports.createQuotation = api(

  
  async (req, res, branch_id) => {

    branch_id = id(branch_id);

    const body = req.body || {};
    // =====================================================
// DIRECT SALES ORDER OPTION
// =====================================================

const directFlag =
  body.directly_convert_to_so ?? false;


check(

  [

    true,

    false,

    "true",

    "false",

    1,

    0,

    "1",

    "0",

  ].includes(directFlag),

  "Invalid directly_convert_to_so value"

);


const directlyConvertToSO = [

  true,

  "true",

  1,

  "1",

].includes(directFlag);


if (directlyConvertToSO) {

  check(

    body.quotation_id == null,

    "Use quotation approval for existing quotations"

  );


  const optionalFields = [

    "customer_po_number",

    "billing_address",

    "shipping_address",

    "payment_terms",

    "place_of_supply",

    "remarks",

  ];


  for (const key of optionalFields) {

    if (body[key] == null) continue;


    check(

      typeof body[key] === "string" &&

      body[key].length <= 2000,

      "Invalid " + key

    );

  }


  if (body.expected_delivery_date) {

    const date = body.expected_delivery_date;

    check(

      typeof date === "string" &&

      /^\d{4}-\d{2}-\d{2}$/.test(date) &&

      Number.isFinite(Date.parse(date)) &&

      new Date(date)
        .toISOString()
        .slice(0, 10) === date,

      "Invalid expected_delivery_date"

    );

  }

}

    const client_id = id(
      body.client_id ?? body.client?.id
    );


    check(
      body.gst_percent === undefined,
      "GST comes from stock"
    );

    check(
      !body.is_branch_transfer &&
      !body.to_branch_id,
      "Customer quotations only"
    );

    check(
      Array.isArray(body.products) &&
      body.products.length > 0 &&
      body.products.length <= 200,
      "Send 1 to 200 products"
    );


    const ids = body.products.map(
      (product) => id(product?.stock_id)
    );

    check(
      new Set(ids).size === ids.length,
      "Combine duplicate stock IDs"
    );


   if (
  !directlyConvertToSO &&
  body.valid_till != null
) {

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

if (!directlyConvertToSO) {

  check(

    Quotation.rawAttributes.v3_data &&

    Invoice.rawAttributes.v3_data,

    "Configure v3_data in both models",

    503

  );

}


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

  "po_number",

],

          transaction,

          raw: true,

        });


        check(
          client,
          "Customer not found",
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

        check(branch, "Branch unavailable", 404);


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

          stocks.map((stock) => [
            Number(stock.id),
            stock,
          ])

        );


        let total = 0;

        let tax = 0;


        const items = body.products.map(
          (product, index) => {

            const stock = byId.get(ids[index]);

            check(
              stock,
              "Stock not found",
              404
            );


            const quantity = id(product.quantity);

            check(
              quantity <= Number(stock.quantity),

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

              (
                BigInt(base) * BigInt(gst) +
                5000n
              ) / 10000n

            );


            total += base + fee;

            tax += fee;


            check(
              Number.isSafeInteger(total),
              "Total amount too large"
            );


            return {

              ...Object.fromEntries(

                fields.map((key) => [
                  key,
                  stock[key],
                ])

              ),

              stock_id: stock.id,

              product_name: stock.item,

              quantity,

              unit_price: rate / 100,

              subtotal: base / 100,

              gst_amount: fee / 100,

              amount: (base + fee) / 100,

            };

          }
        );

// =====================================================
// DIRECTLY CONVERT TO SALES ORDER
// SKIP QUOTATION CREATION
// =====================================================

if (directlyConvertToSO) {

  const salesOrder = await createDirectSalesOrder({

    branch_id,

    client_id,

    client,

    items,

    total,

    tax,

    body,

    user_id: req.user.id,

    transaction,

  });


  return salesOrder;

}
// =====================================================
// GENERATE QUOTATION NUMBER
// =====================================================

const [sequence] = await docQuery(
  `
  SELECT nextval(
    'public.v3_qt_seq'
  ) AS number
  `,
  {},
  transaction
);

        const quotation_no =
          `V3-QT-${branch_id}-` +
          String(sequence.number).padStart(4, "0");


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

// =====================================================
// DIRECT SALES ORDER RESPONSE
// =====================================================

if (directlyConvertToSO) {

  return res.status(201).json({

    success: true,

    message: "Sales order created successfully",

    document_type: "SALES_ORDER",

    directly_convert_to_so: true,

    quotation: null,

    sales_order: quotation,

  });

}


// =====================================================
// NORMAL QUOTATION RESPONSE
// =====================================================

return res.status(201).json({

  success: true,

  message: "Quotation created successfully",

  document_type: "QUOTATION",

  directly_convert_to_so: false,

  quotation,

});

  }
);

// =====================================================
// DIRECT SALES ORDER CREATION
// WITHOUT QUOTATION
// =====================================================
// =====================================================
// AUTO GENERATE AND SAVE SALES ORDER PDF
// =====================================================

async function createAndSaveSOPDF(
  sales_order_id,
  branch_id,
  transaction
) {

  // GET SALES ORDER DETAILS

  const [order] = await docQuery(
    `
    SELECT

      so.*,

      q.quotation_no,

      to_jsonb(b) AS branch_data,

      to_jsonb(comp) AS company_data,

      to_jsonb(c) AS client_data

    FROM public.v3_sales_orders so

    INNER JOIN public.branches b
      ON b.id = so.branch_id

    INNER JOIN public.companies comp
      ON comp.id = b.company_id

    INNER JOIN public.clients c
      ON c.id = so.client_id
      AND c.branch_id = so.branch_id

    LEFT JOIN public.quotations q
      ON q.id = so.quotation_id
      AND q.branch_id = so.branch_id

    WHERE so.id = :sales_order_id

    AND so.branch_id = :branch_id
    `,
    {
      sales_order_id,
      branch_id,
    },
    transaction
  );

  check(
    order,
    "Sales order details unavailable",
    404
  );


  // GET SALES ORDER ITEMS

  const items = await docQuery(
    `
    SELECT *

    FROM public.v3_sales_order_items

    WHERE sales_order_id = :sales_order_id

    ORDER BY id ASC
    `,
    {
      sales_order_id,
    },
    transaction
  );

  check(
    items.length > 0,
    "Sales order items not found",
    409
  );


  const company = order.company_data;
  const branch = order.branch_data;
  const client = order.client_data;


  // ADDRESS FORMAT

  const formatAddress = (data) => {

    return [
      data.address,
      data.city,
      data.state,
      data.pincode,
    ]
      .filter(Boolean)
      .join(", ");

  };


  // COMPANY LOGO

  let logo = "";

  if (company.logo) {

    try {

      const url = new URL(company.logo);

      if (
        url.origin === "https://res.cloudinary.com" &&
        !url.username &&
        !url.password &&
        url.pathname.includes("/image/upload/")
      ) {

        url.pathname = url.pathname.replace(
          "/image/upload/",
          "/image/upload/w_300,h_240,c_limit,f_png/"
        );

        const response = await fetch(url, {
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        });

        if (
          response.ok &&
          response.headers
            .get("content-type")
            ?.startsWith("image/png")
        ) {

          const chunks = [];

          let size = 0;

          for await (const chunk of response.body) {

            size += chunk.length;

            if (size > 2000000) {
              throw new Error("Logo too large");
            }

            chunks.push(chunk);
          }

          logo =
            "data:image/png;base64," +
            Buffer.concat(chunks).toString("base64");
        }
      }

    } catch (error) {

      console.warn("SO company logo unavailable");

    }

  }


  // GENERATE SALES ORDER PDF

  const pdfBuffer = await generateSOPDF({

    logo,

    branch: {

      company_name:
        company.company_name,

      address:
        formatAddress(branch) ||
        formatAddress(company),

      registered_office:
        formatAddress(company),

      gst_number:
        branch.gst_number ||
        company.gst_number,

      email:
        company.email ||
        branch.email,

      cin:
        company.cin ||
        company.cin_number ||
        "",

    },

    salesOrder: order,

    client: {

      name: client.name,

      client_code: client.client_code,

      gst_number: client.gst_number,

      address: client.address,

    },

    items,

    details: {

      billToStateCode:
        client.gst_number?.slice(0, 2) || "",

      shipToStateCode:
        order.ship_to_state_code || "",

      reverseCharge:
        order.reverse_charge || "",

      otherTerm:
        order.other_term || "",

      taxLabel: "GST",

    },

  });


  check(
    Buffer.isBuffer(pdfBuffer) &&
    pdfBuffer.length > 0,
    "Sales order PDF generation failed",
    500
  );


  // SAVE PDF

  const [saved] = await sequelize.query(
    `
    UPDATE public.v3_sales_orders

    SET

      so_pdf = $1,

      so_pdf_generated_at = NOW()

    WHERE id = $2

    AND branch_id = $3

    RETURNING id, so_pdf_generated_at
    `,
    {
      bind: [
        pdfBuffer,
        sales_order_id,
        branch_id,
      ],

      type: QueryTypes.SELECT,

      transaction,
    }
  );

  check(
    saved,
    "Sales order PDF save failed",
    500
  );


  return {

    pdf_generated: true,

    so_pdf_generated_at:
      saved.so_pdf_generated_at,

    pdf_url:
      `/sql/v3/sales/sales-orders/${sales_order_id}/pdf`,

  };

}
async function createDirectSalesOrder({

  branch_id,

  client_id,

  client,

  items,

  total,

  tax,

  body,

  user_id,

  transaction,

}) {


  // =====================================================
  // GENERATE SALES ORDER NUMBER
  // =====================================================

  const [sequence] = await docQuery(
    `
    SELECT nextval(
      'public.v3_so_seq'
    ) AS number
    `,
    {},
    transaction
  );


  const so_number =

    `SO-${branch_id}-` +

    String(sequence.number).padStart(4, "0");


  // =====================================================
  // CREATE SALES ORDER
  // =====================================================

  const [salesOrder] = await docQuery(
    `
    INSERT INTO public.v3_sales_orders (

      so_number,

      quotation_id,

      client_id,

      branch_id,

      customer_po_number,

      billing_address,

      shipping_address,

      payment_terms,

      place_of_supply,

      expected_delivery_date,

      remarks,

      subtotal,

      gst_amount,

      total_amount,

      status,

      created_by

    )

    VALUES (

      :so_number,

      NULL,

      :client_id,

      :branch_id,

      :customer_po_number,

      :billing_address,

      :shipping_address,

      :payment_terms,

      :place_of_supply,

      :expected_delivery_date,

      :remarks,

      :subtotal,

      :gst_amount,

      :total_amount,

      'pending',

      :created_by

    )

    RETURNING *
    `,
    {

      so_number,

      client_id,

      branch_id,

      customer_po_number:

        body.customer_po_number ||

        client.po_number ||

        null,

      billing_address:

        body.billing_address ||

        client.address ||

        null,

      shipping_address:

        body.shipping_address ||

        client.address ||

        null,

      payment_terms:

        body.payment_terms || null,

      place_of_supply:

        body.place_of_supply || null,

      expected_delivery_date:

        body.expected_delivery_date || null,

      remarks:

        body.remarks || null,

      subtotal: (total - tax) / 100,

      gst_amount: tax / 100,

      total_amount: total / 100,

      created_by: user_id,

    },
    transaction
  );


  check(

    salesOrder,

    "Sales order creation failed",

    409

  );


  // =====================================================
  // SALES ORDER PRODUCT FIELDS
  // =====================================================

  const productFields = [

    "category",

    "sub_category",

    "product_name",

    "item_code",

    "sku",

    "model_no",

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

    "brand",

    "hsn",

    "item_description",

    "serial_no",

    "batch_no",

  ];


  // =====================================================
  // CREATE SALES ORDER ITEMS
  // =====================================================

  const salesOrderItems = [];


  for (const item of items) {

    const product = Object.fromEntries(

      productFields.map((key) => [

        key,

        item[key] ?? null,

      ])

    );


    const [createdItem] = await docQuery(
      `
      INSERT INTO public.v3_sales_order_items (

        sales_order_id,

        stock_id,

        ${productFields.join(", ")},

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

        ${productFields.map(
          (key) => ":" + key
        ).join(", ")},

        CAST(:specification AS JSONB),

        :ordered_quantity,

        :unit_price,

        :gst_percent,

        :gst_amount,

        :subtotal,

        :total_amount

      )

      RETURNING *
      `,
      {

        ...product,

        sales_order_id: salesOrder.id,

        stock_id: item.stock_id,

        specification: JSON.stringify(

          item.specification ?? {}

        ),

        ordered_quantity: item.quantity,

        unit_price: item.unit_price,

        gst_percent: item.gst_percent,

        gst_amount: item.gst_amount,

        subtotal: item.subtotal,

        total_amount: item.amount,

      },
      transaction
    );


    check(

      createdItem,

      "Sales order item creation failed",

      409

    );


    salesOrderItems.push(createdItem);

  }


  // =====================================================
  // RETURN SALES ORDER
  // =====================================================

// =====================================================
// AUTO GENERATE DIRECT SALES ORDER PDF
// =====================================================

const pdfDetails = await createAndSaveSOPDF(
  salesOrder.id,
  branch_id,
  transaction
);

return {

  ...cleanSalesOrder(salesOrder),

  items: salesOrderItems,

  ...pdfDetails,

};

}

// =====================================================
// COMMON BRANCH DOCUMENT FINDER
// =====================================================

async function getDoc(Model, req, transaction) {

  const doc = await Model.findOne({

    where: {

      id: id(req.params.id),

      branch_id: id(req.user.branch_id),

      v3_data: {
        [Op.ne]: null,
      },

    },

    transaction,

    lock: Boolean(transaction),

  });


  check(
    doc?.v3_data,
    "Document not found in your store",
    404
  );


  return doc;

}


// =====================================================
// 5. APPROVE QUOTATION + AUTO CREATE SALES ORDER
// =====================================================
exports.approveQuotation = api(
  async (req, res, branch_id) => {

    branch_id = id(branch_id);

    const result = await sequelize.transaction(
      async (transaction) => {

        // =====================================================
        // 1. GET AND LOCK QUOTATION
        // =====================================================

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


        // =====================================================
        // 2. CHECK EXISTING SALES ORDER
        // =====================================================

        const [existingSO] = await docQuery(
          `
          SELECT *

          FROM public.v3_sales_orders

          WHERE quotation_id = :quotation_id

          AND branch_id = :branch_id

          LIMIT 1
          `,
          {
            quotation_id: qt.id,
            branch_id,
          },
          transaction
        );


        if (existingSO) {

          check(
            qt.status === "approved",
            "Quotation status conflict",
            409
          );

          return {
            quotation: qt,

            sales_order: cleanSalesOrder(existingSO),

            created: false,
          };

        }


        // =====================================================
        // 3. VALIDATE QUOTATION ITEMS
        // =====================================================

        const data = qt.v3_data;

        check(
          data &&
          Array.isArray(data.items) &&
          data.items.length > 0,

          "Quotation items unavailable",
          409
        );


        // =====================================================
        // 4. CHECK CUSTOMER
        // =====================================================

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


        // =====================================================
        // 5. APPROVE QUOTATION
        // =====================================================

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


        // =====================================================
        // 6. AUTO GENERATE SALES ORDER NUMBER
        // =====================================================

        const [sequence] = await docQuery(
          `
          SELECT nextval(
            'public.v3_so_seq'
          ) AS number
          `,
          {},
          transaction
        );

        const so_number =
          `SO-${branch_id}-` +
          String(sequence.number).padStart(4, "0");


        // =====================================================
        // 7. CREATE SALES ORDER
        // =====================================================

        const [salesOrder] = await docQuery(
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
          transaction
        );


        check(
          salesOrder,
          "Sales order creation failed",
          409
        );


        // =====================================================
        // 8. SALES ORDER PRODUCT FIELDS
        // =====================================================

        const productFields = [

          "category",
          "sub_category",
          "product_name",
          "item_code",
          "sku",
          "model_no",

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

          "brand",
          "hsn",
          "item_description",

          "serial_no",
          "batch_no",

        ];


        // =====================================================
        // 9. CREATE SALES ORDER ITEMS
        // =====================================================

        const salesOrderItems = [];

        for (const item of data.items) {

          const product = Object.fromEntries(

            productFields.map((key) => [
              key,
              item[key] ?? null,
            ])

          );


          const [createdItem] = await docQuery(
            `
            INSERT INTO public.v3_sales_order_items (

              sales_order_id,
              stock_id,

              ${productFields.join(", ")},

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

              ${productFields.map(
                (key) => ":" + key
              ).join(", ")},

              CAST(:specification AS JSONB),

              :ordered_quantity,

              :unit_price,

              :gst_percent,
              :gst_amount,

              :subtotal,
              :total_amount

            )

            RETURNING *
            `,
            {
              ...product,

              sales_order_id: salesOrder.id,

              stock_id: item.stock_id,

              specification: JSON.stringify(
                item.specification ?? {}
              ),

              ordered_quantity: item.quantity,

              unit_price: item.unit_price,

              gst_percent: item.gst_percent,

              gst_amount: item.gst_amount,

              subtotal: item.subtotal,

              total_amount: item.amount,

            },
            transaction
          );


          check(
            createdItem,
            "Sales order item creation failed",
            409
          );

          salesOrderItems.push(createdItem);

        }


        // =====================================================
        // 10. AUTO GENERATE AND SAVE SALES ORDER PDF
        // =====================================================

        const pdfDetails = await createAndSaveSOPDF(
          salesOrder.id,
          branch_id,
          transaction
        );


        // =====================================================
        // 11. RETURN NEW SALES ORDER
        // =====================================================

        return {

          quotation: qt,

          sales_order: {

            ...cleanSalesOrder(salesOrder),

            items: salesOrderItems,

            ...pdfDetails,

          },

          created: true,

        };

      }
    );


    // =====================================================
    // 12. FINAL RESPONSE
    // =====================================================

    return res.status(200).json({

      success: true,

      message: result.created
        ? "Quotation approved, sales order created and PDF generated successfully"
        : "Sales order already exists",

      ...result,

    });

  }
);
// =====================================================
// GET SALES ORDER PDF
// =====================================================

exports.salesOrderPdf = api(
  async (req, res, branch_id) => {

    const sales_order_id = id(req.params.id);

    const [order] = await docQuery(
      `
      SELECT

        id,
        so_number,
        so_pdf,
        so_pdf_generated_at

      FROM public.v3_sales_orders

      WHERE id = :sales_order_id

      AND branch_id = :branch_id
      `,
      {
        sales_order_id,
        branch_id: id(branch_id),
      }
    );


    check(
      order,
      "Sales order not found",
      404
    );


    check(
      order.so_pdf?.length,
      "Sales order PDF not generated",
      404
    );


    res.set(
      "Content-Disposition",
      `inline; filename="SO-${order.id}.pdf"`
    );

    res.set(
      "Cache-Control",
      "private, no-store"
    );


    return res
      .type("application/pdf")
      .send(order.so_pdf);

  }
);



exports.getSalesDashboard = api(
  async (req, res) => {

    // =========================================
    // 1. IDENTIFY USER
    // =========================================

    const user = req.user;

    const requestedBranchId = req.query.branch_id
      ? Number(req.query.branch_id)
      : null;

    const requestedCompanyId = req.query.company_id
      ? Number(req.query.company_id)
      : null;

    // =========================================
    // 2. VALIDATE INPUT
    // =========================================

    if (
      requestedBranchId !== null &&
      (!Number.isInteger(requestedBranchId) ||
        requestedBranchId <= 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid branch_id"
      });
    }

    if (
      requestedCompanyId !== null &&
      (!Number.isInteger(requestedCompanyId) ||
        requestedCompanyId <= 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid company_id"
      });
    }

    if (requestedBranchId && requestedCompanyId) {
      return res.status(400).json({
        success: false,
        message: "Provide either branch_id or company_id, not both"
      });
    }

    // =========================================
    // 3. ACCESS CONTROL
    // =========================================

    const isSuperAdmin = user.role === "super_admin";
    const isEmployee = user.role === "employee";

    if (!isSuperAdmin && !isEmployee) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    if (isEmployee) {

      if (
        !user.is_active ||
        user.permissions?.sales !== true
      ) {
        return res.status(403).json({
          success: false,
          message: "Sales permission required"
        });
      }

      if (!user.branch_id || !user.company_id) {
        return res.status(403).json({
          success: false,
          message: "Company or branch not assigned"
        });
      }

      // Employee can only access their own branch.
      if (
        requestedBranchId &&
        requestedBranchId !== Number(user.branch_id)
      ) {
        return res.status(403).json({
          success: false,
          message: "You cannot access another branch"
        });
      }

      // Employee cannot request company-wide data.
      if (requestedCompanyId) {
        return res.status(403).json({
          success: false,
          message: "Company-wide dashboard access denied"
        });
      }

    }

    // =========================================
    // 4. DETERMINE SCOPE
    // =========================================

    let branchId = null;
    let companyId = null;

    if (isEmployee) {

      branchId = Number(user.branch_id);
      companyId = Number(user.company_id);

    } else {

      branchId = requestedBranchId;
      companyId = requestedCompanyId;

      if (!branchId && !companyId) {
        return res.status(400).json({
          success: false,
          message: "branch_id or company_id is required"
        });
      }

    }

    // =========================================
    // 5. PAGINATION & SEARCH
    // =========================================

    const page = Math.max(
      1,
      Number.parseInt(req.query.page, 10) || 1
    );

    const limit = Math.min(
      100,
      Math.max(
        1,
        Number.parseInt(req.query.limit, 10) || 20
      )
    );

    const offset = (page - 1) * limit;

    const search = String(
      req.query.search || ""
    ).trim();

    // =========================================
    // 6. FETCH COMPLETE DASHBOARD
    // =========================================

    const result = await docQuery(
      `
      WITH scoped_branches AS (

        SELECT
          b.id,
          b.company_id,
          b.name AS branch_name,
          b.code AS branch_code,
          comp.company_name,
          comp.company_code

        FROM public.branches b

        INNER JOIN public.companies comp
          ON comp.id = b.company_id

        WHERE
          (
            :branch_id IS NULL
            OR b.id = :branch_id
          )

          AND
          (
            :company_id IS NULL
            OR b.company_id = :company_id
          )

      ),

      dashboard_summary AS (

        SELECT

          (
            SELECT COUNT(*)
            FROM public.clients c

            INNER JOIN scoped_branches sb
              ON sb.id = c.branch_id

          ) AS total_customers,

          (
            SELECT COUNT(*)
            FROM public.quotations q

            INNER JOIN scoped_branches sb
              ON sb.id = q.branch_id

            WHERE q.status = 'pending'

          ) AS pending_quotations,

          (
            SELECT COUNT(*)
            FROM public.v3_sales_orders so

            INNER JOIN scoped_branches sb
              ON sb.id = so.branch_id

            WHERE so.status NOT IN (
              'dispatched',
              'completed',
              'invoiced',
              'cancelled'
            )

          ) AS active_sales_orders

      ),

      customer_summary AS (

        SELECT

          c.id AS client_id,
          c.name AS customer_name,
          c.client_code,
          c.gst_number,

          sb.id AS branch_id,
          sb.branch_name,
          sb.branch_code,
          sb.company_id,
          sb.company_name,
          sb.company_code,

          COUNT(so.id) AS total_sales_orders,

          COALESCE(
            SUM(so.total_amount),
            0
          ) AS total_order_value,

          COUNT(so.id) FILTER (
            WHERE so.status = 'invoiced'
          ) AS total_invoiced,

          COALESCE(
            SUM(so.total_amount) FILTER (
              WHERE so.status NOT IN (
                'invoiced',
                'cancelled'
              )
            ),
            0
          ) AS pending_value,

          COUNT(*) FILTER (
            WHERE EXISTS (
              SELECT 1
              FROM public.v3_sales_order_items i
              WHERE i.sales_order_id = so.id
              AND i.pending_packing_quantity > 0
            )
          ) AS action_required_count

        FROM public.clients c

        INNER JOIN scoped_branches sb
          ON sb.id = c.branch_id

        INNER JOIN public.v3_sales_orders so
          ON so.client_id = c.id
          AND so.branch_id = c.branch_id

        WHERE

          (
            :search = ''

            OR c.name ILIKE :search_pattern
            OR c.client_code ILIKE :search_pattern
            OR c.gst_number ILIKE :search_pattern

            OR so.so_number ILIKE :search_pattern

            OR sb.branch_name ILIKE :search_pattern
            OR sb.branch_code ILIKE :search_pattern

          )

        GROUP BY

          c.id,
          c.name,
          c.client_code,
          c.gst_number,

          sb.id,
          sb.branch_name,
          sb.branch_code,
          sb.company_id,
          sb.company_name,
          sb.company_code

      ),

      paginated_customers AS (

        SELECT
          *,
          COUNT(*) OVER() AS total_records

        FROM customer_summary

        ORDER BY client_id DESC, branch_id DESC

        LIMIT :limit
        OFFSET :offset

      )

      SELECT

        ds.total_customers,
        ds.pending_quotations,
        ds.active_sales_orders,

        pc.*,

        COALESCE(

          (

            SELECT jsonb_agg(

              jsonb_build_object(

                'id', so.id,
                'so_number', so.so_number,
                'date', so.created_at,
                'value', so.total_amount,
                'status', so.status,

                'quotation_id', so.quotation_id,

                'pending_packing_items',

                (
                  SELECT COUNT(*)
                  FROM public.v3_sales_order_items i

                  WHERE i.sales_order_id = so.id
                  AND i.pending_packing_quantity > 0
                ),

                'pending_dispatch_items',

                (
                  SELECT COUNT(*)
                  FROM public.v3_sales_order_items i

                  WHERE i.sales_order_id = so.id
                  AND i.pending_dispatch_quantity > 0
                ),

                'action_required',

                EXISTS (
                  SELECT 1
                  FROM public.v3_sales_order_items i

                  WHERE i.sales_order_id = so.id
                  AND i.pending_packing_quantity > 0
                )

              )

              ORDER BY so.id DESC

            )

            FROM public.v3_sales_orders so

            WHERE so.client_id = pc.client_id
            AND so.branch_id = pc.branch_id

          ),

          '[]'::jsonb

        ) AS sales_orders

      FROM dashboard_summary ds

      LEFT JOIN paginated_customers pc
        ON TRUE

      ORDER BY pc.client_id DESC

      `,
      {
        branch_id: branchId,
        company_id: companyId,
        search,
        search_pattern: `%${search}%`,
        limit,
        offset
      }
    );

    // =========================================
    // 7. FORMAT RESPONSE
    // =========================================

    const summary = result[0] || {};

    const total = Number(
      summary.total_records || 0
    );

    const customers = result

      .filter(row => row.client_id !== null)

      .map(row => ({

        client_id: row.client_id,
        customer_name: row.customer_name,
        client_code: row.client_code,
        gst_number: row.gst_number,

        company_id: row.company_id,
        company_name: row.company_name,
        company_code: row.company_code,

        branch_id: row.branch_id,
        branch_name: row.branch_name,
        branch_code: row.branch_code,

        total_sales_orders: Number(
          row.total_sales_orders || 0
        ),

        total_order_value: Number(
          row.total_order_value || 0
        ),

        total_invoiced: Number(
          row.total_invoiced || 0
        ),

        pending_value: Number(
          row.pending_value || 0
        ),

        action_required_count: Number(
          row.action_required_count || 0
        ),

        sales_orders: row.sales_orders || []

      }));

    return res.status(200).json({

      success: true,

      message: "Sales dashboard fetched successfully",

      scope: {
        type: branchId ? "branch" : "company",
        branch_id: branchId,
        company_id: companyId
      },

      summary: {

        total_customers: Number(
          summary.total_customers || 0
        ),

        pending_quotations: Number(
          summary.pending_quotations || 0
        ),

        active_sales_orders: Number(
          summary.active_sales_orders || 0
        ),

        sales_returns: null

      },

      pagination: {

        total,
        page,
        limit,

        totalPages: Math.ceil(
          total / limit
        )

      },

      customers

    });

  }
);



// =====================================================
// 6. GET ALL SALES ORDERS
// =====================================================

exports.getSalesOrders = api(
  async (req, res, branch_id) => {

    branch_id = id(branch_id);

    const page = id(req.query.page || 1);

    const limit = Math.min(
      id(req.query.limit || 20),
      100
    );

    const offset = (page - 1) * limit;

    const status = req.query.status || null;

    const search = String(
      req.query.search || ""
    ).trim();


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


    const orders = await docQuery(
      `
      SELECT

        so.*,

        c.name AS customer_name,

        c.phone AS customer_phone,

        c.email AS customer_email,

        c.client_code,

        c.gst_number,

        q.quotation_no,

        (
          so.status IN (
            'dispatched',
            'completed',
            'invoiced'
          )
        ) AS completed,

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

          AND p.status <> 'cancelled'

        ) AS total_packing_lists,

        (

          SELECT COUNT(*)

          FROM public.v3_packing_lists p

          WHERE p.sales_order_id = so.id

          AND p.approval_state = 'pending_approval'

        ) AS pending_approval_count,

        (

          SELECT COUNT(*)

          FROM public.v3_delivery_challans d

          WHERE d.sales_order_id = so.id

        ) AS total_delivery_challans,

        (

          SELECT COUNT(*)

          FROM public.v3_packing_lists p

          WHERE p.sales_order_id = so.id

          AND p.approval_state = 'approved'

        ) AS approved_dc_documents_count,

        COUNT(*) OVER() AS total_records

      FROM public.v3_sales_orders so

      JOIN public.clients c

        ON c.id = so.client_id

        AND c.branch_id = so.branch_id
LEFT JOIN public.quotations q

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
            'completed',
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

        branch_id,

        status,

        search: `%${search}%`,

        limit,

        offset,

      }
    );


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


// =====================================================
// 7. SINGLE SALES ORDER DETAILS
// =====================================================

exports.getSingleSalesOrder = api(
  async (req, res, branch_id) => {

    const params = {

      sales_order_id: id(req.params.id),

      branch_id: id(branch_id),

    };


    const [order] = await docQuery(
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

  LEFT JOIN public.quotations q

  ON q.id = so.quotation_id

  AND q.branch_id = so.branch_id

      WHERE so.id = :sales_order_id

      AND so.branch_id = :branch_id
      `,
      params
    );


    check(
      order,
      "Sales order not found",
      404
    );


    const [
      items,
      packing_lists,
      delivery_challans,
    ] = await Promise.all([

      docQuery(
        `
        SELECT *

        FROM public.v3_sales_order_items

        WHERE sales_order_id = :sales_order_id

        ORDER BY id ASC
        `,
        params
      ),

      docQuery(
        `
        SELECT *

        FROM public.v3_packing_lists

        WHERE sales_order_id = :sales_order_id

        AND branch_id = :branch_id

        ORDER BY id DESC
        `,
        params
      ),

      docQuery(
        `
        SELECT *

        FROM public.v3_delivery_challans

        WHERE sales_order_id = :sales_order_id

        AND branch_id = :branch_id

        ORDER BY id DESC
        `,
        params
      ),

    ]);


    return res.status(200).json({

      success: true,

      sales_order: {

        ...order,

        completed: [

          "dispatched",

          "completed",

          "invoiced",

        ].includes(order.status),

        items,

        packing_lists,

        delivery_challans,

        approved_dc_documents: packing_lists

          .filter(
            (pl) => pl.approval_state === "approved"
          )

          .map((pl) => ({

            packing_list_id: pl.id,

            number: pl.print_dc_number,

            date: pl.print_dc_date,

          })),

      },

    });

  }
);


// =====================================================
// 8. SALES ORDER STATUS UPDATE
// CONFIRM / HOLD / RESUME / CANCEL
// =====================================================

exports.updateSalesOrderStatus = api(
  async (req, res, branch_id) => {

    const action = String(
      req.params.action
    ).toLowerCase();

    const body = req.body || {};

    check(

      [
        "confirm",
        "hold",
        "resume",
        "cancel",
      ].includes(action),

      "Invalid sales order action"

    );


    const result = await sequelize.transaction(
      async (transaction) => {

        const params = {

          sales_order_id: id(req.params.id),

          branch_id: id(branch_id),

          user_id: req.user.id,

        };


        const [order] = await docQuery(
          `
          SELECT *

          FROM public.v3_sales_orders

          WHERE id = :sales_order_id

          AND branch_id = :branch_id

          FOR UPDATE
          `,
          params,
          transaction
        );


        check(
          order,
          "Sales order not found",
          404
        );


        let update;


        // CONFIRM SALES ORDER

        if (action === "confirm") {

          check(
            order.status === "pending",
            "Only pending orders can be confirmed",
            409
          );


          const keys = [

            "customer_po_number",

            "shipping_address",

            "billing_address",

            "payment_terms",

            "place_of_supply",

            "expected_delivery_date",

            "remarks",

          ];


          for (const key of keys) {

            params[key] = body[key] || null;

          }


          update = `

            status = 'confirmed',

            confirmed_by = :user_id,

            confirmed_at = NOW(),

            ${keys.map(
              (key) =>
                key + " = COALESCE(:" +
                key + ", " + key + ")"
            ).join(", ")}

          `;

        }


        // HOLD SALES ORDER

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

            "Hold reason required"
          );


          params.hold_reason =
            body.hold_reason.trim();


          update = `

            previous_status = status,

            status = 'on_hold',

            hold_reason = :hold_reason

          `;

        }


        // RESUME SALES ORDER

        if (action === "resume") {

          check(
            order.status === "on_hold" &&
            order.previous_status,

            "Sales order is not on hold",

            409
          );


          update = `

            status = previous_status,

            previous_status = NULL,

            hold_reason = NULL

          `;

        }


        // CANCEL SALES ORDER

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

            typeof body.cancellation_reason ===
              "string" &&

            body.cancellation_reason.trim(),

            "Cancellation reason required"

          );


          const [issued] = await docQuery(
            `
            SELECT id

            FROM public.v3_packing_lists

            WHERE sales_order_id = :sales_order_id

            AND approval_state = 'approved'

            LIMIT 1
            `,
            params,
            transaction
          );


          check(
            !issued,
            "Order has an issued DC",
            409
          );


          const [dispatched] = await docQuery(
            `
            SELECT id

            FROM public.v3_sales_order_items

            WHERE sales_order_id = :sales_order_id

            AND dispatched_quantity > 0

            LIMIT 1
            `,
            params,
            transaction
          );


          check(
            !dispatched,
            "Cannot cancel after dispatch",
            409
          );


          await docQuery(
            `
            UPDATE public.v3_packing_lists

            SET

              status = 'cancelled',

              approval_state = 'cancelled',

              updated_at = NOW()

            WHERE sales_order_id = :sales_order_id

            AND branch_id = :branch_id

            AND status = 'packed'

            AND approval_state = 'pending_approval'

            RETURNING id
            `,
            params,
            transaction
          );


          await docQuery(
            `
            UPDATE public.v3_sales_order_items

            SET

              packed_quantity = 0,

              cancelled_quantity = ordered_quantity,

              updated_at = NOW()

            WHERE sales_order_id = :sales_order_id

            RETURNING id
            `,
            params,
            transaction
          );


          params.cancellation_reason =
            body.cancellation_reason.trim();


          update = `

            status = 'cancelled',

            cancellation_reason =
              :cancellation_reason,

            previous_status = NULL,

            hold_reason = NULL

          `;

        }


        const [updatedOrder] = await docQuery(
          `
          UPDATE public.v3_sales_orders

          SET

            ${update},

            updated_at = NOW()

          WHERE id = :sales_order_id

          AND branch_id = :branch_id

          RETURNING *
          `,
          params,
          transaction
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


// =====================================================
// DOCUMENT DEFAULT DECLARATIONS
// =====================================================

const declarations = [

  "This is Computer Generated Document, No need to signature.",

  "Any dispute among the parties shall be settled subject to the New Delhi Jurisdiction only.",

  "The ownership of the consignment shall not be transferred to consignee till the receipt of the full payment.",

  "No warranty on burnt & physical damage.",

  "This is challan only. Final Invoice will be raised at the time of dispatch of goods.",

];


// =====================================================
// COMMON DOCUMENT SNAPSHOT
// =====================================================

async function v3Snapshot(
  order,
  items,
  options = {},
  transaction
) {

  const [party] = await docQuery(
    `
    SELECT

      to_jsonb(b) AS b,

      to_jsonb(c) AS c,

      to_jsonb(u) AS u

    FROM public.branches b

    JOIN public.companies c

      ON c.id = b.company_id

    JOIN public.clients u

      ON u.id = :client

      AND u.branch_id = b.id

    WHERE b.id = :branch
    `,
    {

      client: order.client_id,

      branch: order.branch_id,

    },
    transaction
  );


  check(
    party,
    "Company, branch or customer unavailable",
    409
  );


  const { b, c, u } = party;


  check(
    options &&
    typeof options === "object" &&
    !Array.isArray(options),

    "Invalid print fields"
  );


  const opt = (key, fallback = "") => {

    const value = options[key] ?? fallback ?? "";

    check(

      ["string", "number"].includes(typeof value) &&
      String(value).length <= 500,

      "Invalid " + key

    );

    return String(value).trim();

  };


  const address = (data) => [

    data.address,

    data.city,

    data.state,

    data.pincode,

  ].filter(Boolean).join(", ");


  const documentDeclarations =
    options.declarations ?? declarations;


  check(

    Array.isArray(documentDeclarations) &&

    documentDeclarations.length <= 8 &&

    documentDeclarations.every(
      (text) =>
        typeof text === "string" &&
        text.length <= 250
    ),

    "Invalid declarations"

  );


  return {

    company: c.company_name,

    office: address(c),

    from: address(b) || address(c),

    cin: opt("cin", c.cin || c.cin_number),

    email: c.email || b.email,

    gstin: b.gst_number || c.gst_number,

    logo: c.logo,

    client_code: u.client_code,

    customer: u.name,

    customer_gst: u.gst_number,

    billing: order.billing_address || u.address,

    shipping: order.shipping_address || u.address,

    place: order.place_of_supply,

    so_number: order.so_number,

    so_date: order.so_date || order.created_at,

    reference: opt(
      "reference",
      order.customer_po_number
    ),

    bill_state: opt(
      "bill_state",
      u.gst_number?.slice(0, 2)
    ),

    ship_state: opt("ship_state"),

    payment: order.payment_terms,

    reverse: opt("reverse"),

    other: opt("other"),

    tax_label: opt("tax_label", "GST"),

    remarks: opt("remarks", order.remarks),

    declarations: documentDeclarations,

    items: items.map((item) => ({

      ...item,

      quantity:
        item.quantity ?? item.ordered_quantity,

      balance: item.balance ?? 0,

    })),

  };

}


exports.createPackingList = api(
  async (req, res, branch_id) => {

    // =====================================================
    // HELPER FUNCTIONS
    // =====================================================

    function field(value, name, max = 500) {

      if (value == null) return null;

      check(
        typeof value === "string" &&
        value.length <= max,
        "Invalid " + name
      );

      return value.trim() || null;

    }


    function validDate(value) {

      if (value == null) return null;

      check(
        typeof value === "string" &&
        /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value)
          .toISOString()
          .slice(0, 10) === value,

        "Invalid packing_date. Use YYYY-MM-DD"
      );

      return value;

    }


    // =====================================================
    // STORE VALIDATION
    // =====================================================

    check(
      branch_id,
      "Store account required",
      403
    );

    branch_id = id(branch_id);

    const sales_order_id = id(req.params.id);

    const body = req.body || {};

    const print_fields = body.print_fields ?? {};


    check(
      typeof print_fields === "object" &&
      !Array.isArray(print_fields),
      "Invalid print_fields"
    );


    // =====================================================
    // REQUEST ID
    // =====================================================

    const request_id = field(
      body.request_id,
      "request_id",
      100
    );

    check(
      request_id,
      "Valid request_id required"
    );


    // =====================================================
    // TOTAL PACKAGES
    // =====================================================

    const total_packages = id(
      body.total_packages ?? 1
    );


    // =====================================================
    // COMMON REMARKS
    // =====================================================

    const remarks = field(
      body.remarks,
      "remarks"
    );


    // =====================================================
    // PACKING DATE
    // =====================================================

    const packing_date = validDate(
      body.packing_date ??
      print_fields.packing_date
    );


    // =====================================================
    // PAYMENT TERMS
    // =====================================================

    const payment_terms = field(
      body.payment_terms ??
      print_fields.payment_terms,
      "payment_terms"
    );


    // =====================================================
    // DISPATCH TYPE
    // =====================================================

    const mode = field(
      body.dispatch_type ??
      print_fields.dispatch_type,
      "dispatch_type",
      40
    )
      ?.toLowerCase()
      .replace(/[_ ]+dispatch$/, "");


    const dispatch_type =
      mode === "partial"
        ? "Partial Dispatch"
        : mode === "full"
          ? "Full Dispatch"
          : mode ?? null;


    check(
      dispatch_type === null ||
      [
        "Partial Dispatch",
        "Full Dispatch"
      ].includes(dispatch_type),

      "Invalid dispatch_type"
    );


    // =====================================================
    // REVERSE CHARGE
    // =====================================================

    const rawReverse =
      body.reverse_charge ??
      print_fields.reverse_charge ??
      print_fields.reverse ??
      null;


    const reverse =
      rawReverse === ""
        ? null
        : rawReverse;


    check(
      reverse === null ||
      [
        "Yes",
        "No",
        true,
        false
      ].includes(reverse),

      "Invalid reverse_charge"
    );


    const reverse_charge =
      typeof reverse === "boolean"
        ? (reverse ? "Yes" : "No")
        : reverse;


    // =====================================================
    // VALIDATE PACKING ITEMS
    // =====================================================

    check(
      Array.isArray(body.items) &&
      body.items.length > 0 &&
      body.items.length <= 500,

      "Packing items required"
    );


    check(
      body.items.every(
        (item) =>
          item &&
          typeof item === "object" &&
          !Array.isArray(item)
      ),

      "Invalid packing item"
    );


    const items = body.items.map(
      (item) => ({

        stock_id: id(item.stock_id),

        line_id:
          item.sales_order_item_id == null
            ? null
            : id(item.sales_order_item_id),

        quantity: id(item.quantity),

        remarks: field(
          item.remarks,
          "item remarks"
        ),

        package_number: field(
          typeof item.package_number === "number"
            ? String(item.package_number)
            : item.package_number,
          "package_number"
        ),

        batch_no: field(
          item.batch_no,
          "batch_no"
        ),

      })
    );


    // =====================================================
    // PREVENT DUPLICATE STOCK
    // =====================================================

    check(
      new Set(
        items.map((item) => item.stock_id)
      ).size === items.length,

      "Combine repeated stock entries"
    );


    // =====================================================
    // START TRANSACTION
    // =====================================================

    const result = await sequelize.transaction(
      async (transaction) => {

        const params = {

          branch_id,

          sales_order_id,

          request_id,

        };


        const query = (sql, values = {}) =>
          docQuery(
            sql,
            {
              ...params,
              ...values,
            },
            transaction
          );


        // =====================================================
        // LOCK SALES ORDER
        // =====================================================

        const [order] = await query(
          `
          SELECT

            *,

            TO_CHAR(
              NOW() AT TIME ZONE 'Asia/Kolkata',
              'YYYY-MM-DD'
            ) AS packing_today

          FROM public.v3_sales_orders

          WHERE id = :sales_order_id

          AND branch_id = :branch_id

          FOR UPDATE
          `
        );


        check(
          order,
          "Sales order not found",
          404
        );


        // =====================================================
        // CHECK DUPLICATE REQUEST
        // =====================================================

        const [existing] = await query(
          `
          SELECT id

          FROM public.v3_packing_lists

          WHERE sales_order_id = :sales_order_id

          AND request_id = :request_id
          `
        );


        check(
          !existing,
          "Packing request already exists",
          409
        );


        // =====================================================
        // VALIDATE SALES ORDER STATUS
        // =====================================================

        check(
          [
            "confirmed",
            "partially_packed",
            "partially_dispatched"
          ].includes(order.status),

          "Sales order unavailable for packing",

          409
        );


        // =====================================================
        // GENERATE PACKING LIST NUMBER
        // =====================================================

        const [sequence] = await query(
          `
          SELECT nextval(
            'public.v3_packing_seq'
          ) AS number
          `
        );


        const packing_number =
          `PL-${branch_id}-` +
          String(sequence.number).padStart(4, "0");


        // =====================================================
        // CREATE PACKING LIST
        // =====================================================

        const [packing] = await query(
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

            status,

            approval_state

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

            'packed',

            'pending_approval'

          )

          RETURNING id
          `,
          {

            packing_number,

            client_id: order.client_id,

            total_packages,

            packed_by: id(req.user.id),

            remarks,

          }
        );


        const packedItems = [];

        const lines = [];


        // =====================================================
        // PROCESS PACKING ITEMS
        // =====================================================

        for (const item of items) {

          const products = await query(
            `
            SELECT *

            FROM public.v3_sales_order_items

            WHERE sales_order_id = :sales_order_id

            AND stock_id = :stock_id

            FOR UPDATE
            `,
            {

              stock_id: item.stock_id,

            }
          );


          check(
            products.length > 0,
            "Product not found in sales order",
            404
          );


          const product =
            item.line_id == null
              ? products[0]
              : products.find(
                  (p) =>
                    String(p.id) ===
                    String(item.line_id)
                );


          check(
            product,
            "Item does not belong to this sales order and stock",
            409
          );


          check(
            products.length === 1 ||
            item.line_id != null,

            "Specify sales_order_item_id",

            409
          );


          const values = {

            ...item,

            line_id: product.id,

            packing_list_id: packing.id,

            product_name: product.product_name,

            unit: product.unit ?? null,

            serial_no: product.serial_no ?? null,

            batch_no:
              item.batch_no ||
              product.batch_no ||
              null,

          };


          // =====================================================
          // UPDATE PACKED QUANTITY
          // =====================================================

          const [updated] = await query(
            `
            UPDATE public.v3_sales_order_items

            SET

              packed_quantity =
                packed_quantity +
                CAST(:quantity AS NUMERIC),

              updated_at = NOW()

            WHERE id = :line_id

            AND sales_order_id = :sales_order_id

            AND stock_id = :stock_id

            AND pending_packing_quantity >=
                CAST(:quantity AS NUMERIC)

            RETURNING

              pending_packing_quantity AS balance,

              packed_quantity
            `,
            values
          );


          check(
            updated,

            "Only " +
              product.pending_packing_quantity +
              " quantity remaining for " +
              product.product_name,

            409
          );


          // =====================================================
          // INSERT PACKING LIST ITEM
          // =====================================================

          const [packedItem] = await query(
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

              :line_id,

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
            values
          );


          // =====================================================
          // ADD PRODUCT DETAILS AND ITEM REMARKS
          // =====================================================

          const extra = {

            remarks: item.remarks,

            item_code:
              product.item_code ??
              product.product_code ??
              product.sku ??
              null,

            ordered_quantity:
              product.ordered_quantity ??
              product.quantity,

            pending_packing_quantity:
              updated.balance,

          };


          packedItems.push({

            ...packedItem,

            ...extra,

          });


          lines.push({

            ...product,

            ...extra,

            quantity: packedItem.quantity,

            packed_quantity:
              updated.packed_quantity,

            sales_order_item_id:
              product.id,

            packing_list_item_id:
              packedItem.id,

            package_number:
              packedItem.package_number,

            batch_no:
              packedItem.batch_no,

            balance:
              updated.balance,

          });

        }


        // =====================================================
        // CHECK REMAINING PACKING QUANTITY
        // =====================================================

        const [summary] = await query(
          `
          SELECT

            BOOL_OR(
              pending_packing_quantity > 0
            ) AS pending,

            BOOL_OR(
              dispatched_quantity > 0
            ) AS dispatched

          FROM public.v3_sales_order_items

          WHERE sales_order_id = :sales_order_id
          `
        );


        // =====================================================
        // FULL DISPATCH VALIDATION
        // =====================================================

        check(
          dispatch_type !== "Full Dispatch" ||
          !summary.pending,

          "Full Dispatch requires packing all remaining items",

          409
        );


        // =====================================================
        // PACKING FORM DETAILS
        // =====================================================

        const meta = {

          packing_date:
            packing_date ||
            order.packing_today,

          dispatch_type:
            dispatch_type ??
            (
              summary.pending
                ? "Partial Dispatch"
                : "Full Dispatch"
            ),

          payment_terms:
            payment_terms ||
            order.payment_terms ||
            "",

          reverse_charge,

        };


        // =====================================================
        // GENERATE PRINT SNAPSHOT
        // =====================================================

        const snapshot = await v3Snapshot(

          order,

          lines,

          {

            ...print_fields,

            reverse:
              reverse_charge || "",

            remarks:
              remarks || "",

          },

          transaction

        );


        // =====================================================
        // SAVE INDIVIDUAL PRODUCT REMARKS
        // =====================================================

        const savedLines = lines.map(
          (line, index) => ({

            ...line,

            ...(snapshot.items?.[index] || {}),

            remarks:
              line.remarks,

            sales_order_item_id:
              line.sales_order_item_id,

            packing_list_item_id:
              line.packing_list_item_id,

            balance:
              line.balance,

          })
        );


        // =====================================================
        // SAVE SCREEN FIELDS INTO JSONB
        // =====================================================

        Object.assign(
          snapshot,

          meta,

          {

            payment:
              meta.payment_terms,

            reverse:
              reverse_charge || "",

            items:
              savedLines,

          }
        );


        const [updatedPacking] = await query(
          `
          UPDATE public.v3_packing_lists

          SET

            print_snapshot =
              CAST(:snapshot AS JSONB),

            updated_at = NOW()

          WHERE id = :packing_list_id

          AND sales_order_id = :sales_order_id

          AND branch_id = :branch_id

          RETURNING *
          `,
          {

            snapshot:
              JSON.stringify(snapshot),

            packing_list_id:
              packing.id,

          }
        );


        // =====================================================
        // AUTOMATIC SALES ORDER STATUS
        // =====================================================

        let status;


        if (summary.dispatched) {

          status = "partially_dispatched";

        } else if (summary.pending) {

          status = "partially_packed";

        } else {

          status = "packed";

        }


        // =====================================================
        // UPDATE SALES ORDER
        // =====================================================

        const [updatedOrder] = await query(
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

            status,

          }
        );


        check(
          updatedPacking && updatedOrder,
          "Unable to save packing list",
          409
        );


        return {

          packing_list: {

            ...updatedPacking,

            ...meta,

          },

          items: packedItems,

          sales_order: updatedOrder,

        };

      }
    );


    // =====================================================
    // SUCCESS RESPONSE
    // =====================================================

// =====================================================
// PACKING LIST SUCCESS RESPONSE
// =====================================================

const packingListId = result.packing_list.id;

const baseUrl = "/sql/v3/sales";


return res.status(201).json({

  success: true,

  message:
    "Packing list created and sent to Super Admin for approval",

  approval_required: true,

  approval_state: "pending_approval",

  status_label: "Pending Approval",

  packing_list_id: packingListId,

  packing_number:
    result.packing_list.packing_number,

  sales_order_id:
    result.packing_list.sales_order_id,


  documents: {

    view_pl_url:
      `${baseUrl}/pl/${packingListId}/json`,

    preview_pl_url:
      `${baseUrl}/pl/${packingListId}/html`,

    download_pl_url:
      `${baseUrl}/pl/${packingListId}/pdf`,

  },


  actions: {

    can_view_pl: true,

    can_download_pl: true,

    can_preview_pl: true,

    can_create_dc: false,

    can_create_invoice: false,

  },


  ...result,

});

  }
);


// =====================================================
// 10. GET SALES ORDER WISE PACKING LISTS
// =====================================================

exports.getPackingLists = api(
  async (req, res, branch_id) => {

    const packingLists = await docQuery(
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

        sales_order_id: id(req.params.id),

        branch_id: id(branch_id),

      }
    );


    return res.status(200).json({

      success: true,

      total: packingLists.length,

      packing_lists: packingLists,

    });

  }
);


// =====================================================
// 11. SUPER ADMIN PENDING PACKING LISTS
// =====================================================

exports.getPendingPackingLists = api(
  async (req, res) => {

    check(

      req.user.role === "super_admin",

      "Only Super Admin can access pending approvals",

      403

    );


    const page = id(req.query.page || 1);

    const limit = Math.min(
      id(req.query.limit || 20),
      100
    );

    const offset = (page - 1) * limit;

    const branch_id = req.query.branch_id
      ? id(req.query.branch_id)
      : null;


    const packingLists = await docQuery(
      `
      SELECT

        pl.id,

        pl.packing_number,

        pl.sales_order_id,

        pl.branch_id,

        pl.client_id,

        pl.total_packages,

        pl.packed_by,

        pl.remarks,

        pl.status,

        pl.approval_state,

        pl.created_at,

        so.so_number,

        so.status AS sales_order_status,

        so.customer_po_number,

        so.total_amount AS sales_order_amount,

        b.name AS branch_name,

        co.company_name,

        c.name AS customer_name,

        c.phone AS customer_phone,

        c.email AS customer_email,

        c.gst_number AS customer_gst,

        (

          so.status IN (

            'packed',

            'partially_packed',

            'partially_dispatched'

          )

          AND pl.print_snapshot IS NOT NULL

        ) AS can_approve,

        (

          SELECT COUNT(*)

          FROM public.v3_packing_list_items pi

          WHERE pi.packing_list_id = pl.id

        ) AS total_products,

        (

          SELECT COALESCE(
            SUM(pi.quantity),
            0
          )

          FROM public.v3_packing_list_items pi

          WHERE pi.packing_list_id = pl.id

        ) AS total_quantity,

        (

          SELECT COALESCE(

            jsonb_agg(

              to_jsonb(pi)

              ORDER BY pi.id

            ),

            '[]'::jsonb

          )

          FROM public.v3_packing_list_items pi

          WHERE pi.packing_list_id = pl.id

        ) AS items,

        COUNT(*) OVER() AS total_records

      FROM public.v3_packing_lists pl

      JOIN public.v3_sales_orders so

        ON so.id = pl.sales_order_id

        AND so.branch_id = pl.branch_id

      JOIN public.branches b

        ON b.id = pl.branch_id

      JOIN public.companies co

        ON co.id = b.company_id

      JOIN public.clients c

        ON c.id = pl.client_id

        AND c.branch_id = pl.branch_id

      WHERE pl.approval_state = 'pending_approval'

      AND pl.status = 'packed'

      AND (

        :branch_id IS NULL

        OR pl.branch_id = :branch_id

      )

      ORDER BY pl.id DESC

      LIMIT :limit

      OFFSET :offset
      `,
      {

        branch_id,

        limit,

        offset,

      }
    );


    const total = Number(
      packingLists[0]?.total_records || 0
    );


    return res.status(200).json({

      success: true,

      message:
        "Pending packing lists fetched successfully",

      pagination: {

        total,

        page,

        limit,

        totalPages: Math.ceil(total / limit),

      },

      packing_lists: packingLists,

    });

  }
);


// =====================================================
// COMMON PACKING LIST APPROVAL / REJECTION
// =====================================================

async function v3Decision(req, res, approve) {

  check(

    req.user.role === "super_admin",

    "Only Super Admin can approve or reject packing lists",

    403

  );


  const packing_list_id = id(req.params.id);

  const user_id = req.user.id;

  const reason = req.body?.reason;


  if (!approve) {

    check(

      typeof reason === "string" &&

      reason.trim().length > 0 &&

      reason.length <= 500,

      "Rejection reason required"

    );

  }


  const result = await sequelize.transaction(
    async (transaction) => {

      const params = {

        pl: packing_list_id,

        uid: user_id,

        reason: approve
          ? null
          : reason.trim(),

      };


      // LOCK SALES ORDER

      const [order] = await docQuery(
        `
        SELECT so.*

        FROM public.v3_sales_orders so

        JOIN public.v3_packing_lists pl

          ON pl.sales_order_id = so.id

          AND pl.branch_id = so.branch_id

          AND pl.client_id = so.client_id

        WHERE pl.id = :pl

        FOR UPDATE OF so
        `,
        params,
        transaction
      );


      check(
        order,
        "Sales order not found",
        404
      );


      params.so = order.id;


      // LOCK PACKING LIST

      const [packing] = await docQuery(
        `
        SELECT *

        FROM public.v3_packing_lists

        WHERE id = :pl

        AND sales_order_id = :so

        FOR UPDATE
        `,
        params,
        transaction
      );


      check(
        packing,
        "Packing list not found",
        404
      );


      check(

        packing.print_snapshot &&

        Array.isArray(
          packing.print_snapshot.items
        ) &&

        packing.print_snapshot.items.length > 0,

        "Packing list snapshot unavailable",

        409

      );


      const alreadyApproved =
        packing.approval_state === "approved";


      if (!alreadyApproved || !approve) {

        check(

          packing.approval_state ===
            "pending_approval" &&

          packing.status === "packed",

          "Packing list already processed",

          409

        );


        check(

          [

            "packed",

            "partially_packed",

            "partially_dispatched",

          ].includes(order.status),

          "Sales order unavailable for approval",

          409

        );

      }


      // =================================================
      // APPROVE PACKING LIST
      // =================================================

      if (approve) {

        let approvedPacking = packing;


        if (!alreadyApproved) {

          const [updated] = await docQuery(
            `
            UPDATE public.v3_packing_lists

            SET

              approval_state = 'approved',

              decision_user_id = :uid,

              decision_at = NOW(),

              decision_reason = NULL,

              print_dc_number =

                'V3DC-' ||

                branch_id ||

                '-' ||

                nextval(
                  'public.v3_print_dc_seq'
                ),

              print_dc_date = (

                NOW() AT TIME ZONE 'Asia/Kolkata'

              )::date,

              updated_at = NOW()

            WHERE id = :pl

            AND sales_order_id = :so

            AND approval_state = 'pending_approval'

            RETURNING *
            `,
            params,
            transaction
          );


          check(
            updated,
            "Packing list approval failed",
            409
          );


          approvedPacking = updated;

        }


        // EXISTING POSTGRESQL TRIGGER CREATES DC

        const [deliveryChallan] = await docQuery(
          `
          SELECT

            dc.*,

            (

              SELECT COUNT(*)

              FROM public.v3_delivery_challan_items di

              WHERE di.delivery_challan_id = dc.id

            ) AS item_count

          FROM public.v3_delivery_challans dc

          WHERE dc.packing_list_id = :pl

          AND dc.sales_order_id = :so

          AND dc.status <> 'cancelled'
          `,
          params,
          transaction
        );


        check(

          deliveryChallan &&

          deliveryChallan.challan_number ===
            approvedPacking.print_dc_number,

          "DC creation failed. Check database trigger",

          409

        );


        // GET DC ITEMS

        const dcItems = await docQuery(
          `
          SELECT di.*

          FROM public.v3_delivery_challan_items di

          JOIN public.v3_packing_list_items pi

            ON pi.id = di.packing_list_item_id

            AND pi.sales_order_item_id =
                di.sales_order_item_id

            AND pi.stock_id = di.stock_id

            AND pi.quantity = di.quantity

          WHERE di.delivery_challan_id = :dc_id

          AND pi.packing_list_id = :pl

          ORDER BY di.id ASC
          `,
          {

            dc_id: deliveryChallan.id,

            pl: packing_list_id,

          },
          transaction
        );


        check(

          dcItems.length ===
            packing.print_snapshot.items.length &&

          Number(deliveryChallan.item_count) ===
            dcItems.length,

          "DC item quantity mismatch",

          409

        );


        return {

          success: true,

          message: alreadyApproved

            ? "Packing list already approved"

            : "Packing list approved and delivery challan created",

          created: !alreadyApproved,

          approval_state: "approved",

          packing_list: {

            id: approvedPacking.id,

            packing_number:
              approvedPacking.packing_number,

            approved_by:
              approvedPacking.decision_user_id,

            approved_at:
              approvedPacking.decision_at,

          },

          sales_order: {

            id: order.id,

            so_number: order.so_number,

          },

          delivery_challan: {

            ...deliveryChallan,

            items: dcItems,

          },

          pdf_url:
            `${req.baseUrl}/dc/${packing_list_id}/pdf`,

          preview_url:
            `${req.baseUrl}/dc/${packing_list_id}/html`,

        };

      }


      // =================================================
      // REJECT PACKING LIST
      // RELEASE PACKED QUANTITY
      // =================================================

      const released = await docQuery(
        `
        WITH amounts AS (

          SELECT

            sales_order_item_id,

            SUM(quantity) AS quantity

          FROM public.v3_packing_list_items

          WHERE packing_list_id = :pl

          GROUP BY sales_order_item_id

        )

        UPDATE public.v3_sales_order_items i

        SET

          packed_quantity =
            i.packed_quantity - a.quantity,

          updated_at = NOW()

        FROM amounts a

        WHERE i.id = a.sales_order_item_id

        AND i.sales_order_id = :so

        AND (

          i.packed_quantity - a.quantity

        ) >= i.dispatched_quantity

        RETURNING i.id
        `,
        params,
        transaction
      );


      check(

        released.length ===
          packing.print_snapshot.items.length,

        "Packed quantity release failed",

        409

      );


      const [rejected] = await docQuery(
        `
        UPDATE public.v3_packing_lists

        SET

          status = 'cancelled',

          approval_state = 'rejected',

          decision_user_id = :uid,

          decision_reason = :reason,

          decision_at = NOW(),

          updated_at = NOW()

        WHERE id = :pl

        AND approval_state = 'pending_approval'

        RETURNING *
        `,
        params,
        transaction
      );


      check(
        rejected,
        "Packing list rejection failed",
        409
      );


      // UPDATE SALES ORDER AFTER REJECTION

      const [updatedOrder] = await docQuery(
        `
        UPDATE public.v3_sales_orders

        SET

          status = CASE

            WHEN EXISTS (

              SELECT 1

              FROM public.v3_sales_order_items

              WHERE sales_order_id = :so

              AND dispatched_quantity > 0

            )

            THEN 'partially_dispatched'

            WHEN EXISTS (

              SELECT 1

              FROM public.v3_sales_order_items

              WHERE sales_order_id = :so

              AND packed_quantity > 0

            )

            THEN 'partially_packed'

            ELSE 'confirmed'

          END,

          updated_at = NOW()

        WHERE id = :so

        RETURNING *
        `,
        params,
        transaction
      );


      return {

        success: true,

        message:
          "Packing list rejected and quantity released",

        approval_state: "rejected",

        packing_list: rejected,

        sales_order: updatedOrder,

      };

    }
  );


  return res.status(200).json(result);

}


// =====================================================
// 12. APPROVE PACKING LIST
// =====================================================

exports.approvePackingList = api(
  async (req, res) => {

    return v3Decision(req, res, true);

  }
);


// =====================================================
// 13. REJECT PACKING LIST
// =====================================================

exports.rejectPackingList = api(
  async (req, res) => {

    return v3Decision(req, res, false);

  }
);


// =====================================================
// 14. GET ALL DELIVERY CHALLANS
// =====================================================

exports.getDeliveryChallans = api(
  async (req, res, branch_id) => {

    const isAdmin =
      req.user.role === "super_admin";


    const branch = isAdmin

      ? (
          req.query.branch_id
            ? id(req.query.branch_id)
            : null
        )

      : id(branch_id);


    const page = id(req.query.page || 1);

    const limit = Math.min(
      id(req.query.limit || 20),
      100
    );

    const offset = (page - 1) * limit;


    const status = req.query.status || null;


    if (status) {

      check(

        [

          "ready_to_dispatch",

          "dispatched",

          "delivered",

          "cancelled",

        ].includes(status),

        "Invalid delivery challan status"

      );

    }


    const deliveryChallans = await docQuery(
      `
      SELECT

        dc.*,

        so.so_number,

        pl.packing_number,

        pl.approval_state,

        c.name AS customer_name,

        c.client_code,

        c.phone AS customer_phone,

        b.name AS branch_name,

        co.company_name,

        (

          SELECT COALESCE(

            jsonb_agg(
              to_jsonb(di)
              ORDER BY di.id
            ),

            '[]'::jsonb

          )

          FROM public.v3_delivery_challan_items di

          WHERE di.delivery_challan_id = dc.id

        ) AS items,

        COUNT(*) OVER() AS total_records

      FROM public.v3_delivery_challans dc

      JOIN public.v3_sales_orders so

        ON so.id = dc.sales_order_id

        AND so.branch_id = dc.branch_id

      JOIN public.v3_packing_lists pl

        ON pl.id = dc.packing_list_id

        AND pl.branch_id = dc.branch_id

      JOIN public.clients c

        ON c.id = dc.client_id

        AND c.branch_id = dc.branch_id

      JOIN public.branches b

        ON b.id = dc.branch_id

      JOIN public.companies co

        ON co.id = b.company_id

      WHERE (

        :branch IS NULL

        OR dc.branch_id = :branch

      )

      AND (

        :status IS NULL

        OR dc.status = :status

      )

      ORDER BY dc.id DESC

      LIMIT :limit

      OFFSET :offset
      `,
      {

        branch,

        status,

        limit,

        offset,

      }
    );


    const total = Number(
      deliveryChallans[0]?.total_records || 0
    );


    return res.status(200).json({

      success: true,

      pagination: {

        total,

        page,

        limit,

        totalPages: Math.ceil(total / limit),

      },

      delivery_challans: deliveryChallans.map(
        (dc) => ({

          ...dc,

          pdf_url:
            `${req.baseUrl}/dc/${dc.packing_list_id}/pdf`,

        })
      ),

    });

  }
);


// =====================================================
// HTML ESCAPE
// =====================================================

function htmlSafe(value) {

  return String(value ?? "").replace(

    /[&<>"']/g,

    (character) => ({

      "&": "&amp;",

      "<": "&lt;",

      ">": "&gt;",

      '"': "&quot;",

      "'": "&#39;",

    })[character]

  );

}


// =====================================================
// DATE FORMAT
// =====================================================

function dateIN(value) {

  if (!value) return "";

  return new Date(value)

    .toLocaleDateString("en-GB", {

      timeZone: "Asia/Kolkata",

      day: "2-digit",

      month: "short",

      year: "2-digit",

    })

    .replaceAll(" ", "-");

}


// =====================================================
// AMOUNT IN WORDS
// =====================================================

function inWords(number) {

  const ones = [

    "Zero",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",

  ];

  const tens = [

    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",

  ];


  if (number < 20) {

    return ones[number];

  }


  if (number < 100) {

    return (

      tens[Math.floor(number / 10)] +

      (
        number % 10
          ? " " + ones[number % 10]
          : ""
      )

    );

  }


  const units = [

    [10000000, "Crore"],

    [100000, "Lakh"],

    [1000, "Thousand"],

    [100, "Hundred"],

  ];


  for (const [value, label] of units) {

    if (number >= value) {

      return (

        inWords(Math.floor(number / value)) +

        " " +

        label +

        (
          number % value

            ? " " + inWords(number % value)

            : ""

        )

      );

    }

  }

}


// =====================================================
// SAFE COMPANY LOGO FETCH
// =====================================================

async function v3Logo(url) {

  if (!url) return "";

  try {

    const u = new URL(url);


    if (

      u.origin !== "https://res.cloudinary.com" ||

      u.username ||

      u.password ||

      !u.pathname.includes("/image/upload/")

    ) {

      return "";

    }


    u.pathname = u.pathname.replace(

      "/image/upload/",

      "/image/upload/w_300,h_240,c_limit,f_png/"

    );


    const response = await fetch(u, {

      redirect: "error",

      signal: AbortSignal.timeout(4500),

    });


    if (

      !response.ok ||

      !response.headers
        .get("content-type")
        ?.startsWith("image/png")

    ) {

      return "";

    }


    let bytes = 0;

    const parts = [];


    for await (const part of response.body) {

      bytes += part.length;

      if (bytes > 2000000) return "";

      parts.push(part);

    }


    return (

      "data:image/png;base64," +

      Buffer.concat(parts).toString("base64")

    );

  } catch {

    return "";

  }

}


// =====================================================
// SO / PL / DC DOCUMENT HTML TEMPLATE
// =====================================================

function printV3(data, kind, logo = "") {

  const e = htmlSafe;

  const isPL = kind === "pl";

  const isSO = kind === "so";

  const title = isPL

    ? "Packing List"

    : isSO

    ? "Sales Order"

    : "Delivery Challan";


  const money = (paise) => {

    return (paise / 100).toLocaleString(

      "en-IN",

      {

        minimumFractionDigits: 2,

        maximumFractionDigits: 2,

      }

    );

  };


  let subtotal = 0;

  let totalTax = 0;

  let balanceValue = 0;

  const taxGroups = new Map();

  const units = new Map();


  const rows = data.items.map((item, index) => {

    const quantity = Number(item.quantity);

    const rate = Math.round(
      Number(item.unit_price) * 100
    );

    const gst = Math.round(
      Number(item.gst_percent) * 100
    );

    const balance = Number(item.balance || 0);

    const base = Math.round(quantity * rate);

    const remainingValue = Math.round(balance * rate);


    check(

      quantity > 0 &&

      gst >= 0 &&

      gst <= 10000 &&

      [rate, base, remainingValue, base * gst]
        .every(
          (value) =>
            Number.isSafeInteger(value) &&
            value >= 0
        ),

      "Invalid document amount",

      409

    );


    const tax = Math.round(
      (base * gst) / 10000
    );


    subtotal += base;

    totalTax += tax;

    balanceValue += remainingValue;


    const taxKey =
      `${data.tax_label || "GST"} ${gst / 100}%`;


    taxGroups.set(

      taxKey,

      (taxGroups.get(taxKey) || 0) + tax

    );


    const unit = item.unit || "";


    units.set(

      unit,

      (units.get(unit) || 0) + quantity

    );


    const cells = [

      index + 1,

      item.brand,

      item.family ||
      item.sub_category ||
      item.category,

      item.hsn,

      item.item_code || item.sku,

      item.item_description ||
      item.product_name,

      ...(isPL

        ? [

            item.ordered_quantity,

            unit,

            quantity,

            unit,

            balance,

            unit,

            money(remainingValue),

          ]

        : [

            quantity,

            unit,

            money(rate),

            "0%",

            money(base),

          ]

      ),

    ];


    return `

      <tr>

        ${cells.map(
          (value) => `<td>${e(value)}</td>`
        ).join("")}

      </tr>

    `;

  });


  const grandTotal =
    Math.round((subtotal + totalTax) / 100) * 100;


  const roundOff =
    grandTotal - subtotal - totalTax;


  const totalQuantity = [...units.entries()]

    .map(([unit, quantity]) =>
      `${quantity} ${e(unit)}`
    )

    .join(" / ");


  const headers = [

    "S.No",

    "Brand",

    "Family",

    "HSN No",

    "Code",

    "Material Description",

    ...(isPL

      ? [

          "SO Qty",

          "UOM",

          "DC Qty",

          "UOM",

          "Balance Qty",

          "UOM",

          "Value of Balance Qty",

        ]

      : [

          "Qty",

          "UOM",

          "Rate",

          "Disc.",

          "Base Value",

        ]

    ),

  ];


  const taxRows = [...taxGroups.entries()]

    .map(([label, amount]) => `

      <tr>

        <th>${e(label)}</th>

        <td>${money(amount)}</td>

      </tr>

    `)

    .join("");


  const emptyRows = (

    "<tr>" +

    "<td>&nbsp;</td>".repeat(headers.length) +

    "</tr>"

  ).repeat(Math.max(0, 6 - rows.length));


  return `

  <!DOCTYPE html>

  <html>

  <head>

    <meta charset="UTF-8">

    <style>

      @page {
        size: A4 ${isPL ? "landscape" : "portrait"};
        margin: 8mm;
      }

      * {
        box-sizing: border-box;
      }

      body {
        margin: 0;
        font-family: Arial, sans-serif;
        font-size: ${isPL ? "10px" : "11px"};
        color: #111;
      }

      table {
        border-collapse: collapse;
        width: 100%;
        margin-top: -1px;
      }

      td, th {
        border: 1px solid #111;
        padding: 4px;
        vertical-align: top;
        overflow-wrap: anywhere;
        white-space: pre-line;
      }

      th {
        text-align: left;
      }

      .header {
        position: relative;
        text-align: center;
        padding: 12px;
        border: 1px solid #111;
        min-height: 105px;
      }

      .header img {
        position: absolute;
        left: 8px;
        top: 8px;
        width: 95px;
        height: 85px;
        object-fit: contain;
      }

      .header h2 {
        margin: 0 0 16px;
        font-size: 15px;
      }

      .products {
        table-layout: fixed;
      }

      .products td,
      .products th {
        text-align: center;
        padding: 4px 2px;
      }

      .products td:nth-child(6) {
        text-align: left;
      }

      .products td:last-child {
        text-align: right;
      }

      .products td {
        min-height: 22px;
      }

      .total {
        text-align: right;
      }

      .signature {
        height: 90px;
        text-align: right;
        font-weight: bold;
        padding: 10px;
      }

      .center {
        text-align: center;
      }

      tr, .header, .footer {
        break-inside: avoid;
      }

      thead {
        display: table-header-group;
      }

    </style>

  </head>

  <body>

    <div class="header">

      ${logo ? `<img src="${e(logo)}">` : ""}

      <h2>${title}</h2>

      <strong>${e(data.company)}</strong>

      <br>

      Registered Office:
      ${e(data.office)}

      <br><br>

      ${e(
        isSO
          ? data.so_number
          : data.packing_number
      )}

      ${
        isPL
          ? " | " + e(
              data.approval_state
                ?.replaceAll("_", " ")
                .toUpperCase()
            )
          : ""
      }

    </div>


    <table>

      <tr>

        <th width="17%">Billing From</th>

        <td width="43%">

          <b>${e(data.company)}</b>

          <br>

          ${e(data.from)}

        </td>

        <th width="17%">CIN No.</th>

        <td width="23%">${e(data.cin)}</td>

      </tr>

      <tr>

        <th>Email</th>

        <td>${e(data.email)}</td>

        <th>GSTIN</th>

        <td>${e(data.gstin)}</td>

      </tr>

      <tr>

        <th>Customer Code</th>

        <td>${e(data.client_code)}</td>

        <th>Challan No.</th>

        <td>${e(data.dc_number)}</td>

      </tr>

      <tr>

        <th>Customer Name</th>

        <td>${e(data.customer)}</td>

        <th>Challan Date</th>

        <td>${e(dateIN(data.dc_date))}</td>

      </tr>

      <tr>

        <th rowspan="3">Billing To</th>

        <td rowspan="3">

          ${e(data.customer)}

          <br>

          ${e(data.billing)}

        </td>

        <th>SO No.</th>

        <td>${e(data.so_number)}</td>

      </tr>

      <tr>

        <th>SO Date</th>

        <td>${e(dateIN(data.so_date))}</td>

      </tr>

      <tr>

        <th>Reference No.</th>

        <td>${e(data.reference)}</td>

      </tr>

      <tr>

        <th>Place of Supply</th>

        <td>${e(data.place)}</td>

        <th>Bill To State Code</th>

        <td>${e(data.bill_state)}</td>

      </tr>

      <tr>

        <th rowspan="3">

          Delivery / Shipping To

        </th>

        <td rowspan="3">

          ${e(data.customer)}

          <br>

          ${e(data.shipping)}

        </td>

        <th>Ship To State Code</th>

        <td>${e(data.ship_state)}</td>

      </tr>

      <tr>

        <th>Payment Term</th>

        <td>${e(data.payment)}</td>

      </tr>

      <tr>

        <th>Reverse Charge</th>

        <td>${e(data.reverse)}</td>

      </tr>

      <tr>

        <th>Customer GSTIN</th>

        <td>${e(data.customer_gst)}</td>

        <th>Other Term</th>

        <td>${e(data.other)}</td>

      </tr>

    </table>


    <table class="products">

      <thead>

        <tr>

          ${headers.map(
            (heading) => `<th>${heading}</th>`
          ).join("")}

        </tr>

      </thead>

      <tbody>

        ${rows.join("")}

        ${emptyRows}

        <tr>

          <th colspan="6">Total</th>

          <th colspan="${headers.length - 7}">

            ${totalQuantity}

          </th>

          <th>

            ${money(
              isPL ? balanceValue : subtotal
            )}

          </th>

        </tr>

      </tbody>

    </table>


    <div class="footer">

      <table>

        <tr>

          <td width="70%">

            <b>Remarks</b>

            ${e(data.remarks)}

          </td>

          <th width="18%">Total Taxable Value</th>

          <td width="12%">${money(subtotal)}</td>

        </tr>

        ${isPL ? "" : `

        <tr>

          <td>

            <b>Total Value in words</b>

            Rupees

            ${inWords(grandTotal / 100)}

            Only

            <br><br>

            <div class="center">

              <b>Declaration</b>

            </div>

            ${(data.declarations || []).map(

              (text, index) => `

                <p>

                  ${index + 1}.

                  ${e(text)}

                </p>

              `

            ).join("")}

          </td>

          <td colspan="2" style="padding:0">

            <table>

              ${taxRows}

              <tr>

                <th>Round Off</th>

                <td>${money(roundOff)}</td>

              </tr>

              <tr>

                <th>Total Invoice Value</th>

                <th>${money(grandTotal)}</th>

              </tr>

            </table>

          </td>

        </tr>

        `}

        <tr>

          <td colspan="3" class="signature">

            For ${e(data.company)}

            <br><br><br><br>

            Authorised Signatory

          </td>

        </tr>

      </table>

    </div>

  </body>

  </html>

  `;

}


// =====================================================
// PUPPETEER PDF GENERATION
// =====================================================

async function v3Pdf(html) {

  const puppeteer = require("puppeteer");

  const browser = await puppeteer.launch({

    headless: true,

    timeout: 30000,

  });


  try {

    const page = await browser.newPage();

    await page.setJavaScriptEnabled(false);

    await page.setContent(html, {

      waitUntil: "load",

    });


    const file = await page.pdf({

      printBackground: true,

      preferCSSPageSize: true,

    });


    return Buffer.from(file);

  } finally {

    await browser.close();

  }

}


// =====================================================
// GET SALES DOCUMENT
// SALES ORDER / PACKING LIST / DELIVERY CHALLAN
// =====================================================

exports.getSalesDocument = api(
  async (req, res, branch_id) => {

    const { kind, format } = req.params;


    // =================================================
    // VALIDATE DOCUMENT TYPE
    // =================================================

    check(

      ["pl", "dc", "so"].includes(kind) &&

      ["pdf", "html", "json"].includes(format),

      "Invalid document",

      404

    );


    // =================================================
    // BRANCH ACCESS
    // =================================================

    const isAdmin =
      req.user.role === "super_admin";


    const where = isAdmin

      ? ""

      : " AND branch_id = :branch";


    const params = {

      key: id(req.params.id),

      branch: isAdmin

        ? null

        : id(branch_id),

    };


    let data;


    // =================================================
    // 1. SALES ORDER DOCUMENT
    // EXISTING FUNCTIONALITY
    // =================================================

    if (kind === "so") {

      const [order] = await docQuery(
        `
        SELECT *

        FROM public.v3_sales_orders

        WHERE id = :key

        ${where}
        `,
        params
      );


      check(

        order,

        "Sales order not found",

        404

      );


      const items = await docQuery(
        `
        SELECT *

        FROM public.v3_sales_order_items

        WHERE sales_order_id = :key

        ORDER BY id ASC
        `,
        params
      );


      data = await v3Snapshot(

        order,

        items

      );


      data.declarations =
        data.declarations.slice(0, 4);


    } else {


      // =================================================
      // 2. FETCH PACKING LIST
      // =================================================

      const [packing] = await docQuery(
        `
        SELECT *

        FROM public.v3_packing_lists

        WHERE id = :key

        ${where}
        `,
        params
      );


      check(

        packing,

        "Packing list not found",

        404

      );


      check(

        packing.print_snapshot,

        "Packing list snapshot unavailable",

        409

      );


      const snapshot = packing.print_snapshot;


      // =================================================
      // 3. DELIVERY CHALLAN
      // EXISTING MERXENTA DC TEMPLATE
      // =================================================

      if (kind === "dc") {


        // =================================================
        // CHECK SUPER ADMIN APPROVAL
        // =================================================

        check(

          packing.status !== "cancelled" &&

          packing.approval_state === "approved" &&

          packing.print_dc_number,

          "Super Admin approval required",

          409

        );


        // =================================================
        // FETCH DELIVERY CHALLAN
        // =================================================

        const [deliveryChallan] = await docQuery(
          `
          SELECT *

          FROM public.v3_delivery_challans

          WHERE packing_list_id = :packing_list_id

          AND branch_id = :branch_id

          AND sales_order_id = :sales_order_id

          AND challan_number = :challan_number

          AND status <> 'cancelled'

          LIMIT 1
          `,
          {

            packing_list_id:
              packing.id,

            branch_id:
              packing.branch_id,

            sales_order_id:
              packing.sales_order_id,

            challan_number:
              packing.print_dc_number,

          }
        );


        check(

          deliveryChallan,

          "Active delivery challan not found",

          409

        );


        // =================================================
        // VALIDATE DELIVERY CHALLAN ITEMS
        // =================================================

        check(

          Array.isArray(snapshot.items) &&

          snapshot.items.length > 0,

          "Delivery challan items unavailable",

          409

        );


        // =================================================
        // DC JSON RESPONSE
        // =================================================

        if (format === "json") {

          return res.status(200).json({

            success: true,

            ...snapshot,

            packing_number:
              packing.packing_number,

            approval_state:
              packing.approval_state,

            dc_number:
              deliveryChallan.challan_number,

            dc_date:
              deliveryChallan.challan_date,

            delivery_challan:
              deliveryChallan,

          });

        }


        // =================================================
        // CALL MERXENTA DC PDF UTILITY
        // =================================================

        const pdfBuffer = await generateDCPDF({

          // COMPANY DETAILS

          branch: {

            company_name:
              snapshot.company,

            address:
              snapshot.from,

            registered_office:
              snapshot.office,

            gst_number:
              snapshot.gstin,

            email:
              snapshot.email,

            cin:
              snapshot.cin,

          },


          // DELIVERY CHALLAN DETAILS

          challan: deliveryChallan,


          // CUSTOMER DETAILS

          client: {

            name:
              snapshot.customer,

            client_code:
              snapshot.client_code,

            gst_number:
              snapshot.customer_gst,

            address:
              snapshot.billing,

            shipping_address:
              snapshot.shipping,

          },


          // SALES ORDER DETAILS

          salesOrder: {

            so_number:
              snapshot.so_number,

            so_date:
              snapshot.so_date,

            customer_po_number:
              snapshot.reference,

            payment_terms:
              snapshot.payment,

            place_of_supply:
              snapshot.place,

          },


          // PRODUCT DETAILS

          items: snapshot.items,


          // OTHER DETAILS

          details: {

            billingAddress:
              snapshot.billing,

            shippingAddress:
              snapshot.shipping,

            billToStateCode:
              snapshot.bill_state,

            shipToStateCode:
              snapshot.ship_state,

            reverseCharge:
              snapshot.reverse,

            otherTerm:
              snapshot.other,

            remarks:
              snapshot.remarks,

            taxLabel:
              snapshot.tax_label || "GST",

            declarations:
              snapshot.declarations,

          },

        });


        // =================================================
        // DC HTML PREVIEW
        // =================================================

        if (format === "html") {

          const base64 =
            pdfBuffer.toString("base64");


          return res.type("html").send(`

            <!DOCTYPE html>

            <html>

            <head>

              <title>Delivery Challan</title>

              <style>

                body {

                  margin: 0;

                  padding: 0;

                  background: #f5f5f5;

                }

                iframe {

                  width: 100%;

                  height: 100vh;

                  border: none;

                  display: block;

                }

              </style>

            </head>

            <body>

              <iframe
                src="data:application/pdf;base64,${base64}">
              </iframe>

            </body>

            </html>

          `);

        }


        // =================================================
        // DC PDF RESPONSE
        // =================================================

        res.setHeader(

          "Content-Type",

          "application/pdf"

        );


        res.setHeader(

          "Content-Disposition",

          `inline; filename="DC-${deliveryChallan.id}.pdf"`

        );


        return res.send(pdfBuffer);

      }


      // =================================================
      // 4. PACKING LIST DOCUMENT
      // NEW MERXENTA PDFKIT TEMPLATE
      // APPROVAL NOT REQUIRED TO VIEW PL
      // =================================================

      if (kind === "pl") {


        // =================================================
        // PACKING LIST STATUS LABEL
        // =================================================

        const statusLabel =

          packing.approval_state === "rejected"

            ? "Rejected"

            : packing.status === "cancelled"

              ? "Cancelled"

              : packing.approval_state === "approved"

                ? "Approved"

                : packing.approval_state === "pending_approval"

                  ? "Pending Approval"

                  : packing.approval_state;


        // =================================================
        // SINGLE PACKING LIST JSON RESPONSE
        // =================================================

        if (format === "json") {

          return res.status(200).json({

            ...snapshot,

            success: true,

            message:
              "Packing list fetched successfully",


            // PACKING LIST DETAILS

            id:
              packing.id,

            packing_list_id:
              packing.id,

            packing_number:
              packing.packing_number,

            sales_order_id:
              packing.sales_order_id,

            so_number:
              snapshot.so_number,

            branch_id:
              packing.branch_id,

            client_id:
              packing.client_id,

            total_packages:
              packing.total_packages,

            packed_by:
              packing.packed_by,


            // COMPANY DETAILS

            company_name:
              snapshot.company,

            company_address:
              snapshot.office,

            company_gst:
              snapshot.gstin,

            company_email:
              snapshot.email,


            // CUSTOMER DETAILS

            customer_name:
              snapshot.customer,

            client_code:
              snapshot.client_code,

            customer_gst:
              snapshot.customer_gst,

            billing_address:
              snapshot.billing,

            shipping_address:
              snapshot.shipping,


            // PACKING FORM DETAILS

            packing_date:

              snapshot.packing_date ||

              packing.created_at,

            dispatch_type:

              snapshot.dispatch_type ||

              null,

            payment_terms:

              snapshot.payment_terms ??

              snapshot.payment ??

              null,

            reverse_charge:

              snapshot.reverse_charge ??

              snapshot.reverse ??

              null,


            // APPROVAL DETAILS

            status:
              packing.status,

            approval_state:
              packing.approval_state,

            status_label:
              statusLabel,

            decision_user_id:
              packing.decision_user_id,

            decision_at:
              packing.decision_at,

            decision_reason:
              packing.decision_reason,


            // DELIVERY CHALLAN DETAILS

            dc_number:
              packing.print_dc_number,

            dc_date:
              packing.print_dc_date,


            // ADDITIONAL DETAILS

            remarks:

              packing.remarks ??

              snapshot.remarks ??

              null,

            created_at:
              packing.created_at,

            updated_at:
              packing.updated_at,


            // PRODUCT DETAILS

            total_products:

              Array.isArray(snapshot.items)

                ? snapshot.items.length

                : 0,

            items:

              Array.isArray(snapshot.items)

                ? snapshot.items

                : [],


            // DOCUMENT URLS

            documents: {

              view_pl_url:

                `/sql/v3/sales/pl/${packing.id}/json`,

              preview_pl_url:

                `/sql/v3/sales/pl/${packing.id}/html`,

              download_pl_url:

                `/sql/v3/sales/pl/${packing.id}/pdf`,

            },

          });

        }


        // =================================================
        // VALIDATE PACKING LIST ITEMS
        // =================================================

        check(

          Array.isArray(snapshot.items) &&

          snapshot.items.length > 0,

          "Packing list items unavailable",

          409

        );


        // =================================================
        // FETCH COMPANY LOGO
        // =================================================

        const plLogo = await v3Logo(

          snapshot.logo

        );


        // =================================================
        // GENERATE PACKING LIST USING PDFKIT
        // =================================================

        const plDocument = await generatePLPDF({

          packing,

          snapshot,

          logo: plLogo,

          format,

        });


        // =================================================
        // PACKING LIST HTML PREVIEW
        // =================================================

        if (format === "html") {

          return res

            .status(200)

            .type("html")

            .send(plDocument);

        }


        // =================================================
        // VALIDATE PDF BUFFER
        // =================================================

        check(

          Buffer.isBuffer(plDocument) &&

          plDocument.length > 0,

          "Packing list PDF generation failed",

          500

        );


        // =================================================
        // PACKING LIST PDF RESPONSE
        // =================================================

        res.setHeader(

          "Content-Type",

          "application/pdf"

        );


        res.setHeader(

          "Content-Disposition",

          `inline; filename="PL-${packing.id}.pdf"`

        );


        res.setHeader(

          "Content-Length",

          plDocument.length

        );


        return res.status(200).send(plDocument);

      }

    }


    // =================================================
    // 5. SALES ORDER JSON RESPONSE
    // EXISTING FUNCTIONALITY
    // =================================================

    if (format === "json") {

      return res.status(200).json(data);

    }


    // =================================================
    // 6. EXISTING SALES ORDER TEMPLATE
    // =================================================

    const logo = await v3Logo(data.logo);


    const html = printV3(

      data,

      kind,

      logo

    );


    // =================================================
    // 7. SALES ORDER HTML PREVIEW
    // =================================================

    if (format === "html") {

      return res.type("html").send(html);

    }


    // =================================================
    // 8. SALES ORDER PDF RESPONSE
    // =================================================

    const pdf = await v3Pdf(html);


    res.set(

      "Content-Disposition",

      `inline; filename="${kind}-${params.key}.pdf"`

    );


    return res.type(

      "application/pdf"

    ).send(pdf);

  }
);

// =====================================================
// 16. CONVERT QUOTATION TO INVOICE
// EXISTING INVOICE FLOW
// =====================================================

exports.convertInvoice = api(
  async (req, res, branch_id) => {

    branch_id = id(branch_id);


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

            Number(existing.branch_id) === branch_id &&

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

          "Customer unavailable",

          409

        );


        const stocks = await Stock.findAll({

          where: {

            branch_id,

            status: "GOOD",

            id: items.map(
              (item) => item.stock_id
            ),

          },

          order: [["id", "ASC"]],

          transaction,

          lock: true,

        });


        const byId = new Map(

          stocks.map((stock) => [

            Number(stock.id),

            stock,

          ])

        );


        const inv = await Invoice.create(

          {

            branch_id,

            client_id,

            quotation_id: qt.id,

            quotation_no: qt.quotation_no,

            invoice_no:
              `INV-${qt.quotation_no}`,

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

          const stock = byId.get(
            Number(item.stock_id)
          );


          check(

            stock &&

            Number(stock.quantity) >=
              Number(item.quantity),

            "Stock unavailable for " +
              item.product_name,

            409

          );


          const quantity =
            Number(stock.quantity) -
            Number(item.quantity);


          await stock.update(

            {

              quantity,

              value: stock.rate == null

                ? null

                : quantity * Number(stock.rate),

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


    return res.status(200).json({

      success: true,

      invoice,

    });

  }
);


// =====================================================
// QUOTATION AND INVOICE PDF
// =====================================================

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


  const ready = new Promise(
    (resolve, reject) => {

      pdf.on(
        "data",
        (chunk) => parts.push(chunk)
      );

      pdf.on("end", () => {

        resolve(Buffer.concat(parts));

      });

      pdf.on("error", reject);

    }
  );


  const heading = () => {

    pdf

      .fillColor("#14365a")

      .font("Helvetica-Bold")

      .fontSize(16)

      .text(

        (
          invoice
            ? "INVOICE  "
            : "QUOTATION  "
        ) + number

      );


    pdf

      .font("Helvetica")

      .fontSize(10)

      .text(

        [

          data.branch.name,

          data.branch.address,

          data.branch.gst_number,

          data.branch.contact_number,

        ].filter(Boolean).join(" | ")

      );


    pdf.text(

      "Date " +

      dateIN(
        doc.created_at || doc.createdAt
      ) +

      (

        invoice

          ? "    QT " + doc.quotation_no

          : doc.valid_till

          ? "    Valid till " +
            dateIN(doc.valid_till)

          : ""

      )

    );


    pdf

      .moveDown()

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

      ![

        "item",

        "hsn",

        "unit",

        "gst_percent",

      ].includes(key)

  );


  data.items.forEach((item, index) => {

    if (pdf.y > 670) {

      pdf.addPage();

      heading();

    }


    pdf

      .font("Helvetica-Bold")

      .fontSize(11)

      .fillColor("#14365a")

      .text(

        `${index + 1}. ${item.product_name}` +

        `    HSN ${item.hsn || "-"}`

      );


    const description = properties

      .filter(

        (key) =>

          item[key] != null &&

          item[key] !== ""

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


    pdf

      .font("Helvetica")

      .fontSize(9)

      .fillColor("#475569")

      .text(description);


    pdf

      .fontSize(10)

      .fillColor("#111827")

      .text(

        `${item.quantity} ${item.unit || ""}` +

        ` x ${Number(item.unit_price).toFixed(2)}` +

        `    Base ${Number(item.subtotal).toFixed(2)}` +

        `    GST ${item.gst_percent}%` +

        `    ${Number(item.gst_amount).toFixed(2)}` +

        `    INR ${Number(item.amount).toFixed(2)}`

      )

      .moveDown();

  });


  if (pdf.y > 720) {

    pdf.addPage();

  }


  pdf

    .font("Helvetica-Bold")

    .fontSize(12)

    .fillColor("#14365a")

    .text(

      `Subtotal ${Number(data.subtotal).toFixed(2)}` +

      `    GST ${Number(data.gst_amount).toFixed(2)}` +

      `    Total INR ${Number(data.total).toFixed(2)}`,

      {

        align: "right",

      }

    );


  pdf.end();


  return ready;

}


// =====================================================
// 17-22. QUOTATION AND INVOICE LIST / DETAILS / PDF
// =====================================================

for (const [name, Model] of [

  ["Quotation", Quotation],

  ["Invoice", Invoice],

]) {


  // GET ALL QUOTATIONS / INVOICES

  exports["list" + name + "s"] = api(

    async (req, res, branch_id) => {

      const data = await Model.findAll({

        where: {

          branch_id: id(branch_id),

          v3_data: {

            [Op.ne]: null,

          },

        },

        attributes: {

          exclude: ["v3_data"],

        },

        order: [["id", "DESC"]],

        limit: 50,

        offset:
          (id(req.query.page ?? 1) - 1) * 50,

      });


      return res.status(200).json({

        success: true,

        data,

      });

    }

  );


  // GET SINGLE QUOTATION / INVOICE

  exports["get" + name] = api(

    async (req, res) => {

      const data = await getDoc(
        Model,
        req
      );


      return res.status(200).json({

        success: true,

        data,

      });

    }

  );


  // GET QUOTATION / INVOICE PDF

  exports[name.toLowerCase() + "Pdf"] = api(

    async (req, res) => {

      const doc = await getDoc(
        Model,
        req
      );


      const file = await printDoc(

        doc,

        Model === Invoice

      );


      return res

        .type("application/pdf")

        .send(file);

    }

  );

}



// =====================================================
// GET ALL PACKING LISTS
// SALES / INVENTORY / SUPER ADMIN
// =====================================================

exports.getAllPackingLists = api(
  async (req, res, branch_id) => {

    const user = req.user;

    const isSuperAdmin =
      user.role === "super_admin";


    // =====================================================
    // ACCESS CONTROL
    // =====================================================

    check(

      isSuperAdmin ||

      (

        user.role === "employee" &&

        user.branch_id &&

        (

          user.permissions?.sales === true ||

          user.permissions?.inventory === true

        )

      ),

      "Sales or Inventory permission required",

      403

    );


    // =====================================================
    // PAGINATION
    // =====================================================

    const page = id(
      req.query.page || 1
    );

    const limit = Math.min(

      id(req.query.limit || 20),

      100

    );

    const offset = (page - 1) * limit;


    // =====================================================
    // BRANCH FILTER
    // =====================================================

    const selectedBranchId = isSuperAdmin

      ? (

          req.query.branch_id

            ? id(req.query.branch_id)

            : null

        )

      : id(user.branch_id);


    if (

      !isSuperAdmin &&

      req.query.branch_id

    ) {

      check(

        id(req.query.branch_id) === selectedBranchId,

        "Other store access denied",

        403

      );

    }


    // =====================================================
    // SEARCH
    // =====================================================

    const search = String(

      req.query.search || ""

    ).trim();


    check(

      search.length <= 150,

      "Search must not exceed 150 characters"

    );


    // =====================================================
    // APPROVAL STATUS FILTER
    // =====================================================

    const status =

      !req.query.status ||

      req.query.status === "all"

        ? null

        : req.query.status;


    const allowedStatuses = [

      "pending_approval",

      "approved",

      "rejected",

      "cancelled",

    ];


    if (status) {

      check(

        allowedStatuses.includes(status),

        "Invalid packing list status"

      );

    }


    // =====================================================
    // SALES ORDER FILTER
    // =====================================================

    const sales_order_id =

      req.query.sales_order_id

        ? id(req.query.sales_order_id)

        : null;


    // =====================================================
    // CUSTOMER FILTER
    // =====================================================

    const client_id =

      req.query.client_id

        ? id(req.query.client_id)

        : null;


    // =====================================================
    // DATE FILTER
    // =====================================================

    const from_date =

      req.query.from_date || null;


    const to_date =

      req.query.to_date || null;


    function validatePLDate(value) {

      if (!value) return;

      check(

        typeof value === "string" &&

        /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&

        Number.isFinite(Date.parse(value)) &&

        new Date(value)
          .toISOString()
          .slice(0, 10) === value,

        "Invalid date. Use YYYY-MM-DD"

      );

    }


    validatePLDate(from_date);

    validatePLDate(to_date);


    if (from_date && to_date) {

      check(

        from_date <= to_date,

        "From date cannot be greater than to date"

      );

    }


    // =====================================================
    // COMMON SQL PARAMETERS
    // =====================================================

    const params = {

      branch_id: selectedBranchId,

      sales_order_id,

      client_id,

      status,

      search: `%${search}%`,

      from_date,

      to_date,

      limit,

      offset,

    };


    // =====================================================
    // COMMON FILTERS
    // =====================================================

    const filters = `

      FROM public.v3_packing_lists pl

      JOIN public.v3_sales_orders so

        ON so.id = pl.sales_order_id

        AND so.branch_id = pl.branch_id

        AND so.client_id = pl.client_id

      JOIN public.clients c

        ON c.id = pl.client_id

        AND c.branch_id = pl.branch_id

      JOIN public.branches b

        ON b.id = pl.branch_id

      JOIN public.companies co

        ON co.id = b.company_id

      WHERE (

        :branch_id IS NULL

        OR pl.branch_id = :branch_id

      )

      AND (

        :sales_order_id IS NULL

        OR pl.sales_order_id = :sales_order_id

      )

      AND (

        :client_id IS NULL

        OR pl.client_id = :client_id

      )

      AND (

        :status IS NULL

        OR pl.approval_state = :status

        OR (

          :status = 'cancelled'

          AND pl.status = 'cancelled'

        )

      )

      AND (

        :from_date IS NULL

        OR pl.created_at >= (

          CAST(:from_date AS date)::timestamp

          AT TIME ZONE 'Asia/Kolkata'

        )

      )

      AND (

        :to_date IS NULL

        OR pl.created_at < (

          (

            CAST(:to_date AS date) + 1

          )::timestamp

          AT TIME ZONE 'Asia/Kolkata'

        )

      )

      AND (

        pl.packing_number ILIKE :search

        OR so.so_number ILIKE :search

        OR c.name ILIKE :search

        OR c.client_code ILIKE :search

        OR CAST(c.phone AS TEXT) ILIKE :search

        OR b.name ILIKE :search

        OR b.code ILIKE :search

        OR co.company_name ILIKE :search

        OR so.customer_po_number ILIKE :search

        OR pl.print_dc_number ILIKE :search

      )

    `;


    // =====================================================
    // TOTAL RECORDS
    // =====================================================

    const [countResult] = await docQuery(

      `
      SELECT

        COUNT(*) AS total_records

      ${filters}
      `,

      params

    );


    const total = Number(

      countResult?.total_records || 0

    );


    // =====================================================
    // FETCH ALL PACKING LISTS
    // =====================================================

    const packingLists = await docQuery(

      `
      SELECT

        pl.id,

        pl.packing_number,

        pl.sales_order_id,

        pl.branch_id,

        pl.client_id,

        pl.total_packages,

        pl.packed_by,

        pl.remarks,

        pl.status,

        pl.approval_state,

        pl.decision_user_id,

        pl.decision_at,

        pl.decision_reason,

        pl.print_dc_number,

        pl.print_dc_date,

        pl.created_at,

        pl.updated_at,


        -- SALES ORDER DETAILS

        so.so_number,

        so.status AS sales_order_status,

        so.customer_po_number,

        so.total_amount AS sales_order_amount,

        so.quotation_id,


        -- CUSTOMER DETAILS

        c.name AS customer_name,

        c.client_code,

        c.phone AS customer_phone,

        c.email AS customer_email,

        c.gst_number AS customer_gst,


        -- BRANCH DETAILS

        b.name AS branch_name,

        b.code AS branch_code,


        -- COMPANY DETAILS

        co.id AS company_id,

        co.company_name,


        -- PACKING FORM DETAILS

        COALESCE(

          pl.print_snapshot ->> 'packing_date',

          TO_CHAR(

            pl.created_at AT TIME ZONE 'Asia/Kolkata',

            'YYYY-MM-DD'

          )

        ) AS packing_date,


        pl.print_snapshot
          ->> 'dispatch_type'

          AS dispatch_type,


        COALESCE(

          pl.print_snapshot ->> 'payment_terms',

          pl.print_snapshot ->> 'payment',

          so.payment_terms

        ) AS payment_terms,


        COALESCE(

          pl.print_snapshot ->> 'reverse_charge',

          pl.print_snapshot ->> 'reverse'

        ) AS reverse_charge,


        -- TOTAL PRODUCTS

        (

          SELECT COUNT(*)

          FROM public.v3_packing_list_items pi

          WHERE pi.packing_list_id = pl.id

        ) AS total_products,


        -- TOTAL PACKED QUANTITY

        (

          SELECT COALESCE(

            SUM(pi.quantity),

            0

          )

          FROM public.v3_packing_list_items pi

          WHERE pi.packing_list_id = pl.id

        ) AS total_quantity,


        -- QUANTITY GROUPED BY UNIT

        (

          SELECT COALESCE(

            jsonb_agg(

              jsonb_build_object(

                'unit', unit_summary.unit,

                'quantity', unit_summary.quantity

              )

              ORDER BY unit_summary.unit

            ),

            '[]'::jsonb

          )

          FROM (

            SELECT

              COALESCE(

                NULLIF(TRIM(pi.unit), ''),

                'Units'

              ) AS unit,

              SUM(pi.quantity)::text AS quantity

            FROM public.v3_packing_list_items pi

            WHERE pi.packing_list_id = pl.id

            GROUP BY

              COALESCE(

                NULLIF(TRIM(pi.unit), ''),

                'Units'

              )

          ) unit_summary

        ) AS quantity_by_unit,


        -- APPROVAL STATUS LABEL

        CASE

          WHEN pl.approval_state = 'rejected'

            THEN 'Rejected'

          WHEN pl.status = 'cancelled'

            THEN 'Cancelled'

          WHEN pl.approval_state = 'pending_approval'

            THEN 'Pending Approval'

          WHEN pl.approval_state = 'approved'

            THEN 'Approved'

          ELSE pl.approval_state

        END AS status_label,


        -- VIEW PACKING LIST

        (

          pl.print_snapshot IS NOT NULL

        ) AS can_view_pl,


        -- DOWNLOAD PACKING LIST

        (

          pl.print_snapshot IS NOT NULL

        ) AS can_download_pl,


        -- APPROVAL AVAILABILITY

        (

          pl.approval_state = 'pending_approval'

          AND pl.status = 'packed'

          AND pl.print_snapshot IS NOT NULL

          AND so.status IN (

            'packed',

            'partially_packed',

            'partially_dispatched'

          )

        ) AS approval_available


      ${filters}


      ORDER BY pl.id DESC

      LIMIT :limit

      OFFSET :offset

      `,

      params

    );


    // =====================================================
    // FRONTEND ACTIONS
    // =====================================================

    const data = packingLists.map((pl) => ({

      ...pl,

      total_products: Number(
        pl.total_products
      ),

      can_approve:

        isSuperAdmin &&

        pl.approval_available,


      can_reject:

        isSuperAdmin &&

        pl.approval_available,


      view_pl_url:

        pl.can_view_pl

          ? `/sql/v3/sales/pl/${pl.id}/json`

          : null,


      download_pl_url:

        pl.can_download_pl

          ? `/sql/v3/sales/pl/${pl.id}/pdf`

          : null,


      view_so_url:

        `/sql/v3/sales/sales-orders/${pl.sales_order_id}`,

    }));


    // =====================================================
    // SUCCESS RESPONSE
    // =====================================================

    return res.status(200).json({

      success: true,

      message:
        "Packing lists fetched successfully",

      pagination: {

        total,

        page,

        limit,

        totalPages: Math.ceil(total / limit),

        hasNextPage:

          page * limit < total,

        hasPreviousPage:

          page > 1,

      },

      packing_lists: data,

    });

  }
);


// =====================================================
// SALES ORDER - RELATED DOCUMENTS ACCESS
// =====================================================

async function soTabsOrder(req) {

  const user = req.user;

  const isAdmin = user.role === "super_admin";

  check(
    isAdmin ||
    (
      user.role === "employee" &&
      user.permissions?.sales === true &&
      user.branch_id
    ),
    "Sales permission required",
    403
  );

  const [order] = await docQuery(
    `
    SELECT

      so.id,
      so.so_number,
      so.status,
      so.quotation_id,
      so.client_id,
      so.branch_id,

      b.name AS branch_name,
      b.code AS branch_code,
      b.company_id,

      c.name AS customer_name

    FROM public.v3_sales_orders so

    JOIN public.branches b
      ON b.id = so.branch_id

    JOIN public.clients c
      ON c.id = so.client_id
      AND c.branch_id = so.branch_id

    WHERE so.id = :sales_order_id

    ${isAdmin ? "" : "AND so.branch_id = :branch_id"}

    `,
    {
      sales_order_id: id(req.params.id),

      branch_id: isAdmin
        ? null
        : id(user.branch_id),
    }
  );

  check(
    order,
    "Sales order not found",
    404
  );

  return order;

}


// =====================================================
// FETCH LINKED INVOICES
// =====================================================

async function soTabsInvoices(order, invoiceId) {

  const where = {

    branch_id: order.branch_id,

    client_id: order.client_id,

    v3_data: {
      [Op.ne]: null,
    },

  };

  if (invoiceId) {

    where.id = invoiceId;

  }

  const hasSalesOrderId = Boolean(
    Invoice.rawAttributes.sales_order_id
  );

  const links = [];

  if (hasSalesOrderId) {

    links.push({
      sales_order_id: order.id,
    });

  }

  if (order.quotation_id != null) {

    links.push({

      quotation_id: order.quotation_id,

      ...(hasSalesOrderId
        ? { sales_order_id: null }
        : {}),

    });

  }

  if (!links.length) {

    return [];

  }

  where[Op.or] = links;

  const invoices = await Invoice.findAll({

    where,

    order: [
      ["id", "DESC"],
    ],

    raw: true,

  });

  return invoices.filter((invoice) =>

    invoice.v3_data &&

    (
      invoice.v3_data.sales_order_id == null ||

      String(invoice.v3_data.sales_order_id) ===
      String(order.id)
    )

  );

}


// =====================================================
// GET ALL DOCUMENTS AGAINST SINGLE SALES ORDER
// PACKING LIST + DELIVERY CHALLAN + INVOICE
// =====================================================

exports.getSalesOrderDocuments = api(

  async (req, res) => {

    const order = await soTabsOrder(req);

    const query = req.query || {};

    const tab = query.tab || "all";

    check(

      [
        "all",
        "pl",
        "dc",
        "invoice",
      ].includes(tab),

      "Invalid tab"

    );


    // =====================================================
    // FILTER VALIDATION
    // =====================================================

    for (const key of [

      "search",
      "status",
      "from_date",
      "to_date",

    ]) {

      check(

        query[key] == null ||
        typeof query[key] === "string",

        "Invalid " + key

      );

    }


    for (const key of [

      "from_date",
      "to_date",

    ]) {

      const value = query[key];

      if (!value) continue;

      check(

        /^\d{4}-\d{2}-\d{2}$/.test(value) &&

        Number.isFinite(Date.parse(value)) &&

        new Date(value)
          .toISOString()
          .slice(0, 10) === value,

        "Invalid " + key

      );

    }


    check(

      !query.from_date ||

      !query.to_date ||

      query.from_date <= query.to_date,

      "Invalid date range"

    );


    const search = (
      query.search || ""
    ).trim().toLowerCase();


    const params = {

      sales_order_id: order.id,

      branch_id: order.branch_id,

      client_id: order.client_id,

    };


    // =====================================================
    // FETCH ALL THREE DOCUMENT TYPES
    // =====================================================

    const [

      packingRows,

      challanRows,

      invoiceRows,

    ] = await Promise.all([


      // =====================================================
      // 1. PACKING LISTS
      // =====================================================

      docQuery(

        `
        SELECT

          pl.id,

          pl.packing_number,

          pl.created_at,

          pl.status,

          pl.approval_state,

          (
            pl.print_snapshot IS NOT NULL
          ) AS available,

          (
            SELECT COALESCE(
              SUM(pi.quantity),
              0
            )

            FROM public.v3_packing_list_items pi

            WHERE pi.packing_list_id = pl.id

          ) AS quantity

        FROM public.v3_packing_lists pl

        WHERE pl.sales_order_id = :sales_order_id

        AND pl.branch_id = :branch_id

        AND pl.client_id = :client_id

        ORDER BY pl.id DESC

        `,

        params

      ),


      // =====================================================
      // 2. DELIVERY CHALLANS
      // =====================================================

      docQuery(

        `
        SELECT

          dc.id,

          dc.challan_number,

          dc.challan_date,

          dc.created_at,

          dc.dispatch_date,

          dc.status,

          dc.packing_list_id,

          pl.packing_number,

          (

            pl.approval_state = 'approved'

            AND pl.status <> 'cancelled'

            AND dc.status <> 'cancelled'

            AND pl.print_dc_number = dc.challan_number

            AND pl.print_snapshot IS NOT NULL

          ) AS available,

          (

            SELECT COALESCE(

              SUM(di.quantity),

              0

            )

            FROM public.v3_delivery_challan_items di

            WHERE di.delivery_challan_id = dc.id

          ) AS quantity

        FROM public.v3_delivery_challans dc

        JOIN public.v3_packing_lists pl

          ON pl.id = dc.packing_list_id

          AND pl.sales_order_id = dc.sales_order_id

          AND pl.branch_id = dc.branch_id

          AND pl.client_id = dc.client_id

        WHERE dc.sales_order_id = :sales_order_id

        AND dc.branch_id = :branch_id

        AND dc.client_id = :client_id

        ORDER BY dc.id DESC

        `,

        params

      ),


      // =====================================================
      // 3. INVOICES
      // =====================================================

      soTabsInvoices(order),

    ]);


    // =====================================================
    // PREPARE DOCUMENT URLS
    // =====================================================

    const baseUrl = req.baseUrl;

    const documentLinks = (path) => ({

      view_url: path
        ? `${path}/json`
        : null,

      pdf_url: path
        ? `${path}/pdf`
        : null,

    });


    // =====================================================
    // DATE FORMAT - IST
    // =====================================================

    const dateFormatter = new Intl.DateTimeFormat(

      "sv-SE",

      {
        timeZone: "Asia/Kolkata",
      }

    );


    const formatDate = (value) => {

      if (!value) return null;

      if (
        /^\d{4}-\d{2}-\d{2}$/.test(
          String(value)
        )
      ) {

        return String(value);

      }

      return dateFormatter.format(
        new Date(value)
      );

    };


    // =====================================================
    // SEARCH + STATUS + DATE FILTER
    // =====================================================

    function filterDocuments(kind, rows) {

      if (

        tab !== "all" &&

        tab !== kind

      ) {

        return [];

      }


      return rows.filter((row) => {

        if (

          query.status &&

          query.status !== row.status &&

          query.status !== row.approval_state

        ) {

          return false;

        }


        if (search) {

          const searchableFields = [

            row.number,

            row.packing_number,

            order.branch_name,

            order.branch_code,

            order.customer_name,

            order.so_number,

          ];


          const matched = searchableFields.some(

            (value) =>

              String(value || "")
                .toLowerCase()
                .includes(search)

          );


          if (!matched) {

            return false;

          }

        }


        const documentDate = formatDate(

          kind === "invoice"

            ? row.dispatch_date || row.created_at

            : row.created_at

        );


        if (

          query.from_date &&

          (
            !documentDate ||
            documentDate < query.from_date
          )

        ) {

          return false;

        }


        if (

          query.to_date &&

          (
            !documentDate ||
            documentDate > query.to_date
          )

        ) {

          return false;

        }


        return true;

      });

    }


    // =====================================================
    // PACKING LIST RESPONSE
    // =====================================================

    const packing_lists = filterDocuments(

      "pl",

      packingRows.map(
        ({ available, ...pl }) => ({

          ...pl,

          number: pl.packing_number,

          quantity: Number(pl.quantity),

          ...documentLinks(

            available

              ? `${baseUrl}/pl/${pl.id}`

              : null

          ),

        })
      )

    );


    // =====================================================
    // DELIVERY CHALLAN RESPONSE
    // =====================================================

    const delivery_challans = filterDocuments(

      "dc",

      challanRows.map(
        ({ available, ...dc }) => ({

          ...dc,

          number: dc.challan_number,

          dc_number: dc.challan_number,

          quantity: Number(dc.quantity),

          ...documentLinks(

            available

              ? `${baseUrl}/dc/${dc.packing_list_id}`

              : null

          ),

        })
      )

    );


    // =====================================================
    // INVOICE RESPONSE
    // =====================================================

    const invoices = filterDocuments(

      "invoice",

      invoiceRows.map((invoice) => {

        const data = invoice.v3_data;

        const deliveryChallanId =

          invoice.delivery_challan_id ??

          data.delivery_challan_id;


        const linkedChallan = challanRows.find(

          (dc) =>

            String(dc.id) ===
            String(deliveryChallanId)

        );


        const quantity = Array.isArray(data.items)

          ? data.items.reduce(

              (sum, item) =>

                sum + Number(item.quantity),

              0

            )

          : null;


        return {

          id: invoice.id,

          invoice_no: invoice.invoice_no,

          number: invoice.invoice_no,

          status: invoice.status,

          created_at:

            invoice.created_at ??

            invoice.createdAt ??

            invoice.invoice_date ??

            null,

          dispatch_date:

            invoice.dispatch_date ??

            data.dispatch_date ??

            linkedChallan?.dispatch_date ??

            null,

          quantity,

          total_amount: invoice.total_amount,

          ...documentLinks(

            `${baseUrl}/sales-orders/${order.id}/documents/invoices/${invoice.id}`

          ),

        };

      })

    );


    // =====================================================
    // FINAL RESPONSE
    // =====================================================

    return res.status(200).json({

      success: true,

      sales_order: order,

      counts: {

        packing_lists: packing_lists.length,

        delivery_challans: delivery_challans.length,

        invoices: invoices.length,

      },

      packing_lists,

      delivery_challans,

      invoices,

    });

  }

);


// =====================================================
// SALES ORDER INVOICE VIEW + PDF DOWNLOAD
// =====================================================

exports.getSalesOrderInvoiceDocument = api(

  async (req, res) => {

    const order = await soTabsOrder(req);

    const format = req.params.format;


    check(

      ["json", "pdf"].includes(format),

      "Invalid document",

      404

    );


    const [invoice] = await soTabsInvoices(

      order,

      id(req.params.invoiceId)

    );


    check(

      invoice,

      "Invoice not found",

      404

    );


    if (format === "pdf") {

      const file = await printDoc(

        invoice,

        true

      );

      return res

        .type("application/pdf")

        .send(file);

    }


    return res.status(200).json({

      success: true,

      data: invoice,

    });

  }

);
