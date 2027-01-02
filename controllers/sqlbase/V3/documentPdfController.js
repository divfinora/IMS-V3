const PDFDocument = require("pdfkit");
const Decimal = require("decimal.js");
const fs = require("fs");
const path = require("path");

const {
  Company,
  Branch,
  RFQ,
  GRN,
  Invoice,
} = require("../../../model/SQL_Model");

// =====================================================
// COMMON VALIDATION
// =====================================================

const UUID =
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function check(ok, message, status = 400) {
  if (!ok) {
    throw Object.assign(
      new Error(message),
      { status }
    );
  }
}

function positiveId(value) {
  check(
    /^[1-9]\d*$/.test(String(value)) &&
      Number(value) <= 2147483647,
    "Invalid ID"
  );

  return Number(value);
}

// =====================================================
// COMMON HELPERS
// =====================================================

const plain = (row) =>
  row?.get
    ? row.get({ plain: true })
    : row;

const clean = (v) =>
  typeof v === "boolean"
    ? v ? "Yes" : "No"
    : typeof v === "string" ||
        typeof v === "number"
      ? String(v)
          .replace(
            /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,
            ""
          )
          .trim()
      : "";

const join = (...values) =>
  values
    .map(clean)
    .filter(Boolean)
    .join("\n");

const address = (o) =>
  join(
    o.address || o.location,

    [
      o.city,
      o.state,
      o.pincode,
    ]
      .map(clean)
      .filter(Boolean)
      .join(", "),

    o.country
  );

const day = (v) =>
  v instanceof Date
    ? v.toISOString().slice(0, 10)
    : clean(v).slice(0, 10);

// =====================================================
// DECIMAL VALIDATION
// =====================================================

function number(v) {
  if (v == null || v === "") {
    return null;
  }

  try {
    const d = new Decimal(v);

    return d.isFinite()
      ? d
      : null;
  } catch {
    return null;
  }
}

// =====================================================
// INDIAN CURRENCY FORMAT
// =====================================================

function money(v) {
  const n = number(v);

  if (n === null) {
    return "-";
  }

  const [integer, cents] =
    n.abs().toFixed(2).split(".");

  const last = integer.slice(-3);

  const lead = integer
    .slice(0, -3)
    .replace(
      /\B(?=(\d{2})+(?!\d))/g,
      ","
    );

  return (
    (n.isNegative() ? "-" : "") +
    (lead ? lead + "," : "") +
    last +
    "." +
    cents
  );
}

function qty(v) {
  return number(v)?.toFixed() ?? "-";
}

// =====================================================
// AMOUNT IN WORDS
// =====================================================

const small = [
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

function words(n) {
  if (n < 20n) {
    return small[Number(n)];
  }

  if (n < 100n) {
    return (
      tens[Number(n / 10n)] +
      (
        n % 10n
          ? " " + words(n % 10n)
          : ""
      )
    );
  }

  for (const [size, label] of [
    [10000000n, "Crore"],
    [100000n, "Lakh"],
    [1000n, "Thousand"],
    [100n, "Hundred"],
  ]) {
    if (n >= size) {
      return (
        words(n / size) +
        " " +
        label +
        (
          n % size
            ? " " + words(n % size)
            : ""
        )
      );
    }
  }

  return "";
}

function amountWords(value) {
  const d = number(value);

  if (!d) {
    return "Not available";
  }

  const [whole, fraction] =
    d.abs().toFixed(2).split(".");

  return (
    (d.isNegative() ? "Minus " : "") +

    "Rupees " +

    words(BigInt(whole)) +

    (
      Number(fraction)
        ? " and " +
          words(BigInt(fraction)) +
          " Paise"
        : ""
    ) +

    " Only"
  );
}

// =====================================================
// DOCUMENT ACCESS VALIDATION
// =====================================================

function authorize(
  req,
  kind,
  companyId,
  branchId
) {
  const user = req.user;

  check(
    user,
    "Authentication required",
    401
  );

  check(
    user.is_active !== false,
    "Inactive account",
    403
  );

  // SUPER ADMIN ACCESS

  if (user.role === "super_admin") {
    return;
  }

  // EMPLOYEE PERMISSION

  const permitted =
    kind === "invoice"

      ? ["sales"]

      : kind === "rfq"

        ? ["purchase", "sales"]

        : ["purchase", "sales", "inventory"];

  check(
    user.role === "employee" &&

      user.is_active === true &&

      user.id != null &&

      permitted.some(
        (p) =>
          user.permissions?.[p] === true
      ) &&

      String(user.company_id) ===
        String(companyId) &&

      String(user.branch_id) ===
        String(branchId),

    "Document access denied",

    403
  );
}

// =====================================================
// COMPANY LOGO
// =====================================================

function logoFor(companyId) {
  for (const ext of [
    ".png",
    ".jpg",
    ".jpeg",
  ]) {
    const file = path.join(
      __dirname,

      "../../../assets/company-logos",

      String(companyId) + ext
    );

    try {
      const stat = fs.statSync(file);

      if (
        stat.isFile() &&
        stat.size <= 2 * 1024 * 1024
      ) {
        return fs.readFileSync(file);
      }
    } catch {
      // Optional logo.
    }
  }

  return null;
}

// =====================================================
// NORMALIZE RFQ / GRN / INVOICE DATA
// =====================================================

function normalize(
  kind,
  row,
  company,
  branch
) {
  const isInvoice =
    kind === "invoice";

  const isGRN =
    kind === "grn";

  const snapshot =
    isInvoice
      ? row.v3_data || {}
      : {};

  const print =
    snapshot.print || {};

  const seller =
    snapshot.branch || {};

  const customer =
    snapshot.client || {};

  const details =
    isGRN
      ? row.rfqDetails || {}
      : row;

  const companyName = clean(
    seller.company_name ||
    print.company ||
    company.company_name ||
    company.name
  );

  const storeName = clean(
    seller.name ||
    branch.name ||
    branch.branch_name
  );

  // ===================================================
  // GET ACTUAL DOCUMENT ITEMS
  // ===================================================

  const items =
    isInvoice
      ? snapshot.items
      : row.items;

  check(
    Array.isArray(items) &&
      items.length > 0,

    "Document has no items",

    409
  );

  check(
    items.length <= 2000,
    "Document contains too many items to print",
    413
  );

  // ===================================================
  // SALES INVOICE FINAL APPROVAL VALIDATION
  // ===================================================

  if (isInvoice) {
    const workflow =
      row.workflow_state ||

      (
        ["final", "paid"].includes(
          row.status
        )

          ? "completed"

          : "legacy_draft"
      );

    check(
      ["final", "paid"].includes(
        row.status
      ) &&

      workflow === "completed",

      "Invoice PDF available only after final approval",

      409
    );
  }

  // ===================================================
  // COMMON ITEMS FORMAT
  // ===================================================

  const normalizedItems =
    items.map((i) => ({
      brand: i.brand,

      family:
        i.family || i.category,

      hsn:
        isInvoice
          ? i.hsn
          : i.hsnCode,

      code:
        isInvoice
          ? i.item_code || i.sku
          : i.itemCode,

      description:
        isInvoice
          ? i.item_description ||
            i.product_name

          : i.materialDescription ||
            i.productName,

      quantity: i.quantity,

      unit:
        isInvoice
          ? i.unit
          : i.uom,

      rate:
        isInvoice
          ? i.unit_price

          : isGRN
            ? i.unitPrice

            : null,

      discount:
        isInvoice
          ? i.discount_percent
          : null,

      base:
        isInvoice
          ? i.subtotal

          : isGRN
            ? i.taxableAmount

            : null,
    }));

  // ===================================================
  // ACTUAL FINANCIAL TOTALS
  // ===================================================

  const total =
    isInvoice
      ? row.total_amount

      : isGRN
        ? row.grandTotal

        : null;

  const gst =
    isInvoice
      ? row.gst_amount

      : isGRN
        ? row.totalGstAmount

        : null;

  const taxable =
    isInvoice

      ? snapshot.subtotal ??

        (
          number(total) &&
          number(gst)

            ? number(total)
                .minus(number(gst))
                .toFixed(2)

            : null
        )

      : isGRN
        ? row.totalTaxableAmount

        : null;

  const t = number(total);

  const tax = number(taxable);

  const g = number(gst);

  const adjustment =
    t && tax && g

      ? t.minus(tax).minus(g)

      : null;

  const round =
    adjustment?.toFixed(2) ?? null;

  const adjustmentLabel =
    adjustment &&
    adjustment.abs().gt(1)

      ? "Other Adjustment"

      : "Round Off";

  // ===================================================
  // DOCUMENT TITLE AND NUMBER
  // ===================================================

  const docLabel =
    isInvoice
      ? "Invoice"

      : isGRN
        ? "GRN"

        : "RFQ";

  const docNo =
    isInvoice
      ? row.invoice_no

      : isGRN
        ? row.grnNumber

        : row.rfqNumber;

  check(
    clean(docNo),

    "Document number not available",

    409
  );

  // ===================================================
  // FINAL COMMON PDF DATA
  // ===================================================

  return {
    title:
      isInvoice

        ? "TAX INVOICE"

        : isGRN

          ? "GOODS RECEIPT NOTE (GRN)"

          : "REQUEST FOR QUOTATION (RFQ)",

    docLabel,

    docNo,

    companyName,

    office:
      print.office ||
      seller.registered_office ||
      address(company),

    items: normalizedItems,

    taxable,

    gst,

    round,

    adjustmentLabel,

    total,

    remarks:
      isInvoice

        ? join(
            print.remarks,

            snapshot.packing_number,

            row.eway_bill_no &&
              "E-Way Bill: " +
              row.eway_bill_no,

            row.transporter_name,

            row.vehicle_number
          )

        : join(
            details.remarks,

            details.department,

            isGRN && row.invoiceNumber

              ? "Supplier invoice: " +
                row.invoiceNumber

              : ""
          ),

    // =================================================
    // DOCUMENT HEADER INFORMATION
    // =================================================

    meta: [
      [
        isInvoice
          ? "Billing From"

          : isGRN
            ? "Receiving Store"

            : "Requesting Store",

        join(
          storeName,

          print.from ||
          seller.address ||
          address(branch)
        ),

        "CIN / Email",

        join(
          print.cin ||
          seller.cin ||
          company.cin,

          print.email ||
          seller.email ||
          company.email ||
          branch.email
        ),
      ],

      [
        isInvoice
          ? "Customer Code"
          : "Supplier Code",

        isInvoice
          ? customer.client_code ||
            print.client_code
          : row.supplierCode,

        "GSTIN",

        print.gstin ||
          seller.gst_number ||
          branch.gst_number ||
          company.gst_number,
      ],

      [
        isInvoice
          ? "Customer Name"
          : "Supplier Name",

        isInvoice
          ? customer.name ||
            print.customer
          : details.supplierName,

        docLabel + " No.",

        docNo,
      ],

      [
        "Billing To",

        isInvoice

          ? join(
              customer.name ||
                print.customer,

              print.billing ||
                customer.address
            )

          : join(
              companyName,

              details.billingAddress
            ),

        docLabel + " Date",

        day(
          isInvoice
            ? row.reviewed_at ||
              row.created_at ||
              row.createdAt

            : isGRN
              ? row.receivingDate

              : row.rfqDate
        ),
      ],

      [
        "Place of Supply",

        isInvoice
          ? print.place ||
            print.place_of_supply
          : "",

        isInvoice
          ? "SO No."

          : isGRN
            ? "RFQ No."

            : "Required By",

        isInvoice
          ? snapshot.so_number

          : isGRN
            ? row.rfqNumber

            : day(row.requiredBy),
      ],

      [
        "Delivery / Shipping To",

        isInvoice

          ? join(
              print.shipping_name ||
              customer.shipping_name ||
              customer.name,

              print.shipping ||
              customer.shipping_address
            )

          : join(
              storeName,

              details.deliveryAddress
            ),

        isInvoice
          ? "SO Date"

          : isGRN
            ? "RFQ Date"

            : "Reference No.",

        isInvoice
          ? day(
              snapshot.so_date ||
              print.so_date
            )

          : isGRN
            ? day(details.rfqDate)

            : row.referenceNumber,
      ],

      [
        isInvoice
          ? "Customer GSTIN"
          : "Supplier GSTIN",

        isInvoice
          ? print.customer_gst ||
            customer.gst_number
          : details.supplierGstin,

        isInvoice
          ? "Reference No."

          : isGRN
            ? "Invoice No."

            : "Department",

        isInvoice
          ? snapshot.challan_number ||
            row.quotation_no

          : isGRN
            ? row.invoiceNumber

            : details.department,
      ],

      [
        "Bill To State Code",

        isInvoice
          ? print.bill_state
          : "",

        "Ship To State Code",

        isInvoice
          ? print.ship_state
          : "",
      ],

      [
        "Payment Term",

        isInvoice
          ? print.payment ||
            print.payment_terms
          : details.paymentTerms,

        "Reverse Charge",

        isInvoice
          ? print.reverse
          : "",
      ],

      [
        "Other Term",

        isInvoice
          ? print.other
          : "",

        "Status",

        isInvoice
          ? row.status
          : row.approvalStatus,
      ],
    ],

    declaration:
      isInvoice

        ? "Computer-generated copy of the approved sales invoice."

        : isGRN

          ? "Goods receipt record only. Not a tax invoice."

          : "Request for quotation only. Not a purchase order or tax invoice.",
  };
}

// =====================================================
// COMMON DYNAMIC PDF RENDERER
// =====================================================

function renderPDF(data, logo) {
  return new Promise(
    (resolve, reject) => {
      const doc = new PDFDocument({
        size: "A4",

        margin: 18,

        autoFirstPage: false,

        bufferPages: true,
      });

      const chunks = [];

      doc.on(
        "data",
        (chunk) => chunks.push(chunk)
      );

      doc.on(
        "end",
        () => resolve(
          Buffer.concat(chunks)
        )
      );

      doc.on("error", reject);

      try {
        const X = 18;

        let W;

        let y;

        let bottom;

        let table = false;

        // =============================================
        // TABLE COLUMN STRUCTURE
        // =============================================

        const widths = [
          25,
          47,
          39,
          44,
          46,
          120,
          27,
          31,
          57,
          37,
          86,
        ];

        const titles = [
          "S. No",
          "Brand",
          "Family",
          "HSN No",
          "Code",
          "Material Description",
          "Qty",
          "UOM",
          "Rate",
          "Disc.%",
          "Base Value",
        ];

        const itemAlign = [
          "center",
          "left",
          "left",
          "left",
          "left",
          "left",
          "right",
          "center",
          "right",
          "right",
          "right",
        ];

        function fitWidths(values) {
          const sum = values.reduce(
            (a, b) => a + b,
            0
          );

          return values.map(
            (n) => n * W / sum
          );
        }

        function font(bold, size) {
          return doc
            .font(
              bold
                ? "Helvetica-Bold"
                : "Helvetica"
            )
            .fontSize(size)
            .fillColor("#111111");
        }

        // =============================================
        // DYNAMIC TEXT HEIGHT
        // =============================================

        function height(
          value,
          width,
          bold,
          size
        ) {
          font(bold, size);

          return doc.heightOfString(
            value || " ",

            {
              width: width - 8,

              lineGap: 1,
            }
          );
        }

        // =============================================
        // BORDERED CELL
        // =============================================

        function cell(
          x,
          top,
          w,
          h,
          value,
          bold,
          size,
          align
        ) {
          doc
            .rect(x, top, w, h)

            .strokeColor("#222222")

            .lineWidth(0.5)

            .stroke();

          if (!value) {
            return;
          }

          font(bold, size);

          doc.text(
            value,

            x + 4,

            top + 4,

            {
              width: w - 8,

              height: h - 8,

              align,

              lineGap: 1,
            }
          );
        }

        // =============================================
        // SPLIT LONG TEXT ACROSS PAGE ROWS
        // =============================================

        function split(
          value,
          w,
          bold,
          size
        ) {
          let rest = clean(value);

          const out = [];

          while (rest) {
            if (
              height(
                rest,
                w,
                bold,
                size
              ) <= 110
            ) {
              out.push(rest);

              break;
            }

            let low = 1;

            let high = rest.length;

            while (low < high) {
              const mid = Math.ceil(
                (low + high) / 2
              );

              if (
                height(
                  rest.slice(0, mid),
                  w,
                  bold,
                  size
                ) <= 110
              ) {
                low = mid;
              } else {
                high = mid - 1;
              }
            }

            out.push(
              rest.slice(0, low)
            );

            rest = rest.slice(low);
          }

          return out.length
            ? out
            : [""];
        }

        // =============================================
        // PDF PAGE HEADER
        // =============================================

        function header() {
          doc.addPage();

          W =
            doc.page.width -
            2 * X;

          bottom =
            doc.page.height - 38;

          y = X;

          // DOCUMENT TITLE

          cell(
            X,
            y,
            W - 115,
            20,
            data.title,
            true,
            10,
            "center"
          );

          cell(
            X + W - 115,
            y,
            115,
            20,
            "Office Copy",
            true,
            8,
            "center"
          );

          y += 20;

          // COMPANY HEADER BORDER

          doc
            .rect(X, y, W, 64)

            .stroke();

          // COMPANY LOGOS — LEFT & RIGHT

          if (logo) {
            for (const x of [
              X + 5,

              X + W - 85,
            ]) {
              try {
                doc.image(
                  logo,

                  x,

                  y + 7,

                  {
                    fit: [80, 50],

                    align: "center",

                    valign: "center",
                  }
                );
              } catch {
                // Skip invalid logo.
              }
            }
          }

          // COMPANY NAME

          font(true, 10);

          doc.text(
            data.companyName,

            X + 91,

            y + 14,

            {
              width: W - 182,

              height: 24,

              align: "center",

              ellipsis: true,
            }
          );

          // REGISTERED OFFICE

          font(false, 7.5);

          doc.text(
            "Registered Office: " +
              clean(data.office),

            X + 91,

            y + 38,

            {
              width: W - 182,

              height: 22,

              align: "center",

              ellipsis: true,
            }
          );

          y += 64;

          // REPEAT ITEM HEADERS ON NEXT PAGE

          if (table) {
            rawRow(
              titles,

              fitWidths(widths),

              {
                bold: true,

                size: 7.4,

                min: 22,

                align: itemAlign,
              }
            );
          }
        }

        // =============================================
        // DRAW TABLE ROW
        // =============================================

        function rawRow(
          values,
          ws,
          opt = {}
        ) {
          const size =
            opt.size || 8;

          const bold =
            opt.bold || false;

          const isBold = (i) =>
            Array.isArray(bold)
              ? !!bold[i]
              : bold;

          const h = Math.max(
            opt.min || 20,

            ...values.map(
              (v, i) =>
                height(
                  v,
                  ws[i],
                  isBold(i),
                  size
                ) + 10
            )
          );

          if (y + h > bottom) {
            header();
          }

          let x = X;

          values.forEach((v, i) => {
            cell(
              x,
              y,
              ws[i],
              h,
              v,
              isBold(i),
              size,
              opt.align?.[i] || "left"
            );

            x += ws[i];
          });

          y += h;
        }

        // =============================================
        // DYNAMIC ROW WITH PAGE BREAK SUPPORT
        // =============================================

        function row(
          values,
          ws,
          opt = {}
        ) {
          const size =
            opt.size || 8;

          const bold =
            opt.bold || false;

          const parts =
            values.map((v, i) =>
              split(
                v,

                ws[i],

                Array.isArray(bold)
                  ? !!bold[i]
                  : bold,

                size
              )
            );

          const count = Math.max(
            ...parts.map(
              (p) => p.length
            )
          );

          for (let n = 0; n < count; n++) {
            rawRow(
              parts.map(
                (p) => p[n] || ""
              ),

              ws,

              opt
            );
          }
        }

        // =============================================
        // FIRST PAGE
        // =============================================

        header();

        // PARTY AND DOCUMENT INFORMATION

        for (const meta of data.meta) {
          row(
            meta,

            fitWidths([
              94,
              258,
              82,
              125,
            ]),

            {
              bold: [
                true,
                false,
                true,
                false,
              ],
            }
          );
        }

        row(
          [
            "Registered Office",

            data.office,
          ],

          fitWidths([94, 465]),

          {
            bold: [true, false],
          }
        );

        // =============================================
        // MATERIAL TABLE HEADER
        // =============================================

        const itemWidths =
          fitWidths(widths);

        const titleHeight = Math.max(
          22,

          ...titles.map(
            (v, i) =>
              height(
                v,
                itemWidths[i],
                true,
                7.4
              ) + 10
          )
        );

        if (
          y + titleHeight > bottom
        ) {
          header();
        }

        table = true;

        rawRow(
          titles,

          itemWidths,

          {
            bold: true,

            size: 7.4,

            min: 22,

            align: itemAlign,
          }
        );

        // =============================================
        // DYNAMIC ITEMS
        // =============================================

        const byUnit = new Map();

        data.items.forEach(
          (i, index) => {
            const quantity =
              number(i.quantity);

            const unit =
              clean(i.unit) ||
              "Unspecified";

            if (quantity) {
              byUnit.set(
                unit,

                (
                  byUnit.get(unit) ||
                  new Decimal(0)
                ).plus(quantity)
              );
            }

            row(
              [
                String(index + 1),

                i.brand,

                i.family,

                i.hsn,

                i.code,

                i.description,

                qty(i.quantity),

                i.unit,

                money(i.rate),

                number(
                  i.discount
                )?.toFixed() ?? "-",

                money(i.base),
              ],

              itemWidths,

              {
                size: 7.4,

                min: 25,

                align: itemAlign,
              }
            );
          }
        );

        // EMPTY TABLE ROWS — AS PER TEMPLATE

        for (
          let i = data.items.length;
          i < 5;
          i++
        ) {
          row(
            Array(11).fill(""),

            itemWidths,

            {
              size: 7.4,

              min: 25,
            }
          );
        }

        table = false;

        // =============================================
        // TOTAL QUANTITY AND VALUE
        // =============================================

        row(
          [
            "Total",

            byUnit.size === 1

              ? [...byUnit.values()][0]
                  .toFixed()

              : byUnit.size > 1

                ? "Mixed"

                : "-",

            money(data.taxable),
          ],

          fitWidths([
            400,
            65,
            94,
          ]),

          {
            bold: true,

            align: [
              "center",
              "center",
              "right",
            ],

            min: 23,
          }
        );

        const quantityText =
          [...byUnit]
            .map(
              ([u, q]) =>
                q.toFixed() +
                " " +
                u
            )
            .join(" / ");

        // =============================================
        // REMARKS AND TAXABLE AMOUNT
        // =============================================

        row(
          [
            "Remarks: " +
              clean(data.remarks),

            "Total Taxable Value",

            money(data.taxable),
          ],

          fitWidths([
            423,
            74,
            62,
          ]),

          {
            bold: [
              false,
              true,
              false,
            ],

            align: [
              "left",
              "left",
              "right",
            ],
          }
        );

        // =============================================
        // AMOUNT IN WORDS AND GST
        // =============================================

        row(
          [
            "Total Value in words: " +
              amountWords(data.total),

            "GST",

            money(data.gst),
          ],

          fitWidths([
            423,
            74,
            62,
          ]),

          {
            bold: [
              true,
              true,
              false,
            ],

            align: [
              "left",
              "left",
              "right",
            ],
          }
        );

        // =============================================
        // DECLARATION AND ROUND OFF
        // =============================================

        row(
          [
            "Declaration: " +
              data.declaration,

            data.adjustmentLabel,

            money(data.round),
          ],

          fitWidths([
            423,
            74,
            62,
          ]),

          {
            bold: [
              false,
              true,
              false,
            ],

            align: [
              "left",
              "left",
              "right",
            ],
          }
        );

        // =============================================
        // GRAND TOTAL
        // =============================================

        row(
          [
            "Quantity: " +
              quantityText,

            "Total " +
              data.docLabel +
              " Value",

            money(data.total),
          ],

          fitWidths([
            423,
            74,
            62,
          ]),

          {
            bold: [
              false,
              true,
              true,
            ],

            align: [
              "left",
              "left",
              "right",
            ],
          }
        );

        // =============================================
        // SIGNATURE SECTION
        // =============================================

        row(
          [
            "For " +
              data.companyName,
          ],

          fitWidths([559]),

          {
            bold: true,

            min: 50,

            align: ["right"],
          }
        );

        row(
          [
            "Authorised Signatory",
          ],

          fitWidths([559]),

          {
            bold: true,

            min: 21,

            align: ["right"],
          }
        );

        // =============================================
        // PAGE NUMBERS
        // =============================================

        const range =
          doc.bufferedPageRange();

        for (
          let i = 0;
          i < range.count;
          i++
        ) {
          doc.switchToPage(
            range.start + i
          );

          font(false, 7);

          doc.text(
            "Page " +
              (i + 1) +
              " of " +
              range.count,

            X,

            doc.page.height - 30,

            {
              width: W,

              height: 12,

              align: "right",
            }
          );
        }

        // =============================================
        // FINISH PDF
        // =============================================

        doc.end();
      } catch (error) {
        reject(error);
      }
    }
  );
}

// =====================================================
// COMMON DOCUMENT DOWNLOAD CONTROLLER
// =====================================================

exports.downloadDocumentPdf = async (
  req,
  res
) => {
  try {
    const kind =
      req.params.type;

    check(
      [
        "rfq",
        "grn",
        "invoice",
      ].includes(kind),

      "Invalid document type"
    );

    const companyId = positiveId(
      req.params.companyId
    );

    const branchId = positiveId(
      req.params.branchId
    );

    // AUTHORIZATION

    authorize(
      req,

      kind,

      companyId,

      branchId
    );

    // DOCUMENT ID VALIDATION

    const id =
      kind === "invoice"

        ? positiveId(req.params.id)

        : req.params.id;

    if (kind !== "invoice") {
      check(
        typeof id === "string" &&
          UUID.test(id),

        "Invalid document ID"
      );
    }

    // =================================================
    // GET COMPANY AND PARTICULAR STORE
    // =================================================

    const [
      companyRecord,
      branchRecord,
    ] = await Promise.all([
      Company.findByPk(
        companyId
      ),

      Branch.findOne({
        where: {
          id: branchId,

          company_id: companyId,
        },
      }),
    ]);

    check(
      companyRecord &&
        branchRecord,

      "Company or store not found",

      404
    );

    // =================================================
    // SELECT DATABASE MODEL DYNAMICALLY
    // =================================================

    const Model =
      kind === "rfq"

        ? RFQ

        : kind === "grn"

          ? GRN

          : Invoice;

    const where =
      kind === "invoice"

        ? {
            id,

            branch_id: branchId,
          }

        : {
            id,

            companyId:
              String(companyId),

            branchId:
              String(branchId),
          };

    const record =
      await Model.findOne({
        where,
      });

    check(
      record,

      "Document not found",

      404
    );

    // =================================================
    // GENERATE COMMON PDF DATA
    // =================================================

    const data = normalize(
      kind,

      plain(record),

      plain(companyRecord),

      plain(branchRecord)
    );

    // =================================================
    // RENDER PDF
    // =================================================

    const pdf = await renderPDF(
      data,

      logoFor(companyId)
    );

    const filename =
      String(data.docNo)
        .replace(
          /[^a-zA-Z0-9._-]/g,
          "_"
        )
        .slice(0, 200) || kind;

    // =================================================
    // DOWNLOAD / PREVIEW PDF
    // =================================================

    return res
      .set({
        "Content-Type":
          "application/pdf",

        "Content-Disposition":

          (
            req.query.preview === "1"

              ? "inline"

              : "attachment"
          ) +

          '; filename="' +

          filename +

          '.pdf"',

        "Cache-Control":
          "private, no-store",

        "X-Content-Type-Options":
          "nosniff",
      })

      .send(pdf);

  } catch (e) {
    if (res.headersSent) {
      return;
    }

    console.error(
      "DOCUMENT PDF:",

      e.message
    );

    const status =
      [
        400,
        401,
        403,
        404,
        409,
        413,
      ].includes(e.status)

        ? e.status

        : 500;

    return res.status(status).json({
      success: false,

      message:
        status === 500

          ? "Failed to generate document PDF"

          : e.message,
    });
  }
};